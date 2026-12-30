import copy
import json
import os
import unittest
from pathlib import Path
from validate import check_theme, _read_package

ROOT = Path(__file__).resolve().parents[1]


class HtmlThemeSchemaTests(unittest.TestCase):
    def theme(self):
        return {'schema': 1, 'id': 'html-example', 'name': 'HTML example', 'type': 'full',
                'compatibility': {'sdk': '^1.0.0', 'platforms': ['windows', 'linux', 'macos']},
                'permissions': ['reminders.read', 'reminders.write', 'storage'],
                'settings': [{'key': 'compact', 'type': 'boolean', 'label': 'Compact', 'default': False},
                             {'key': 'density', 'type': 'number', 'label': 'Density', 'default': 1, 'min': .7, 'max': 1.3}],
                'preview': 'ui/preview.png',
                'ui': {'layout': 'full', 'engine': 'html', 'entry': 'ui/index.html', 'script': 'ui/app.js',
                       'fallback': 'native', 'assets': ['ui/style.css', 'ui/preview.png']}}

    def check(self, theme):
        return check_theme(json.dumps(theme).encode(), 'html-example', 'fixture')

    def test_full_schema_one_assets(self):
        self.assertEqual(self.check(self.theme()), {'ui/index.html', 'ui/app.js', 'ui/style.css', 'ui/preview.png'})

    def test_accepts_separate_content_and_management_permissions(self):
        theme = self.theme()
        theme['permissions'] = ['voice.read', 'voice.write', 'moments.read', 'moments.write', 'moments.content.read', 'persona.content.read', 'persona.content.write', 'persona.presets.read', 'persona.presets.write', 'bridge.read', 'bridge.control', 'reminders.settings.read', 'reminders.settings.write']
        self.assertTrue(self.check(theme))

    def test_accepts_registered_business_permissions(self):
        theme = self.theme()
        theme['permissions'] = ['stickers.read', 'stickers.write', 'diagnostics.read', 'plugins.read']
        self.assertTrue(self.check(theme))

    def test_full_layout_requires_registered_host_version(self):
        registry = json.loads((ROOT / 'protocol.json').read_text(encoding='utf-8'))['registry']
        raw = json.dumps(self.theme()).encode()
        for version in ('4.5.0', '4.8.99'):
            with self.subTest(version=version), self.assertRaisesRegex(ValueError, '4.9.0'):
                check_theme(raw, 'html-example', 'fixture', manifest={'minAppVersion': version}, registry=registry)
        self.assertTrue(check_theme(raw, 'html-example', 'fixture',
                                    manifest={'minAppVersion': '4.9.0'}, registry=registry))
        token_theme = {'schema': 1, 'id': 'html-example', 'name': 'Partial',
                       'ui': {'surfaces': [{'page': 'status', 'engine': 'html', 'entry': 'ui/page.html'}]}}
        self.assertEqual(check_theme(json.dumps(token_theme).encode(), 'html-example', 'fixture',
                                     manifest={'minAppVersion': '4.5.0'}, registry=registry), {'ui/page.html'})

    def test_official_examples(self):
        configured = os.getenv('WHALE_CONTRACT_HOST') or os.getenv('WHALE_HOST_ROOT')
        host = Path(configured or ROOT.parent / 'whale_gril') / 'launcher_flutter' / 'examples'
        if not configured and not host.is_dir():
            self.skipTest('host examples unavailable')
        for name in ('html-full-theme', 'html-light-theme', 'html-minimal-theme',
                     'html-partial-theme', 'html-workspace-theme', 'color-theme'):
            file = host / name / 'theme.json'
            self.assertTrue(file.is_file(), name)
            theme = json.loads(file.read_text(encoding='utf-8'))
            manifest = json.loads((file.parent / 'plugin.json').read_text(encoding='utf-8'))
            assets = check_theme(file.read_bytes(), manifest['id'], name, manifest=manifest)
            self.assertTrue(all((file.parent / asset).is_file() for asset in assets))

    def test_package_reader_checks_full_layout_minimum(self):
        from tempfile import TemporaryDirectory
        from zipfile import ZipFile
        registry = json.loads((ROOT / 'protocol.json').read_text(encoding='utf-8'))['registry']
        for minimum in ('4.5.0', '4.9.0'):
            with self.subTest(minimum=minimum), TemporaryDirectory() as temporary:
                root = Path(temporary)
                manifest = {'kind': 'theme', 'id': 'html-example', 'version': '1.0.0', 'minAppVersion': minimum}
                theme = {'schema': 1, 'id': 'html-example', 'name': 'Full layout',
                         'ui': {'layout': 'full', 'engine': 'html', 'entry': 'ui/index.html', 'fallback': 'native'}}
                files = {'plugin.json': json.dumps(manifest).encode(),
                         'theme.json': json.dumps(theme).encode(),
                         'ui/index.html': b'<html><body>Full layout</body></html>'}
                source = root / 'plugins' / manifest['id']
                (source / 'ui').mkdir(parents=True)
                for name, payload in files.items():
                    (source / name).write_bytes(payload)
                (root / 'packages').mkdir()
                with ZipFile(root / 'packages/html-example-1.0.0.zip', 'w') as archive:
                    for name, payload in files.items():
                        archive.writestr(name, payload)
                if minimum == '4.5.0':
                    with self.assertRaisesRegex(ValueError, '4.9.0'):
                        _read_package(root, manifest, registry, 'fixture', None)
                else:
                    self.assertEqual(_read_package(root, manifest, registry, 'fixture', None)[2], files['theme.json'])

    def test_workspace_permissions_and_minimum(self):
        registry = json.loads((ROOT / 'protocol.json').read_text(encoding='utf-8'))['registry']
        kit = ROOT / 'scripts/skills/whale-plugin-author/assets/theme-dev'
        theme = json.loads((kit / 'templates/html-workspace-theme/theme.json').read_text(encoding='utf-8'))
        theme['id'] = 'html-example'
        grants = ['features.embed', 'features.invoke', 'settings.fields.read', 'settings.fields.write']
        theme['permissions'] = grants
        raw = json.dumps(theme).encode()
        with self.assertRaisesRegex(ValueError, '4.10.0'):
            check_theme(raw, 'html-example', 'fixture', manifest={'minAppVersion': '4.9.3'}, registry=registry)
        self.assertEqual(check_theme(raw, 'html-example', 'fixture',
                                     manifest={'minAppVersion': '4.10.0'}, registry=registry),
                         {'ui/index.html', 'ui/app.js', 'ui/style.css'})
        for grant in grants[1:]:
            with self.subTest(grant=grant), self.assertRaisesRegex(ValueError, 'features.embed'):
                self.check({**theme, 'permissions': [grant]})
        for patch in [{'compatibility': {'sdk': '1.0.0'}}, {'compatibility': {'sdk': '^1.2.0'}},
                      {'compatibility': {'platforms': ['linux']}}, {'ui': {'chrome': {}}},
                      {'permissions': grants + ['features.embed']}, {'permissions': ['features.unknown']}]:
            with self.subTest(patch=patch), self.assertRaises(ValueError):
                self.check({**theme, **patch})
        self.assertTrue(self.check({**theme, 'compatibility': {'sdk': '^1.0.2'}}))

    def test_static_palette_has_no_executable_permissions_or_assets(self):
        colors = {'text': '#142436', 'background': '#FFFFFF'}
        palette = {'schema': 1, 'name': 'Sample', 'id': 'html-example', 'colors': colors, 'type':'light'}
        self.assertEqual(self.check(palette),set())
        for patch in [{'colors': {}}, {'type': 'full'}, {'permissions': ['storage']},
                      {'colors': {'text': '#FAFAFA', 'background': '#FFFFFF'}}]:
            with self.subTest(patch=patch), self.assertRaises(ValueError):
                self.check({**palette, **patch})

    def test_rejects_invalid_contracts(self):
        theme = self.theme()
        cases = [('schema', 2), ('permissions', ['storage', 'storage']), ('permissions', ['config.read']),
                 ('preview', '../preview.png'), ('preview', 'ui/missing.png'),
                 ('compatibility', {'platforms': ['windows', 'windows']}),
                 ('settings', [{'key': 'bad', 'type': 'number', 'label': 'Bad', 'default': True, 'min': 0, 'max': 1}]),
                 ('settings', [{'key': 'bad', 'type': 'boolean', 'label': 'Bad', 'default': False, 'min': 0}])]
        for key, value in cases:
            with self.subTest(key=key, value=value), self.assertRaises(ValueError):
                self.check({**theme, key: value})
        for patch in ({'entry': '../index.html'}, {'entry': 'ui/file:stream.html'}, {'assets': ['ui/style.css', 'ui/style.css']},
                      {'assets': ['ui/secret.exe']}, {'engine': 'dart'}, {'fallback': 'none'}):
            candidate = copy.deepcopy(theme)
            candidate['ui'].update(patch)
            with self.subTest(patch=patch), self.assertRaises(ValueError):
                self.check(candidate)


if __name__ == '__main__':
    unittest.main()
