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

    def test_dialog_only_package_and_version_gate(self):
        # 单独的弹窗包不应被要求声明网页、配色或权限。
        theme = {'schema': 1, 'id': 'html-example', 'name': 'Dialog', 'dialog': {
            'surface': 'F8FFFF', 'borderStyle': 'double', 'corner': 12,
            'body': {'color': '#202736', 'text': '核对 {text}'},
            'button': {'height': 42, 'weight': 600},
            'confirm': {'icon': 'check', 'text': '继续', 'color': '#ffffff', 'surface': '#183154'},
            'controls': {'checkbox': {'style': 'switch'}, 'progress': {'thickness': 3}},
            'dark': {'surface': '#F4122334', 'body': {'color': 'E9FCFF'},
                     'variants': {'prompt': {'input': {'corner': 6}}}},
            'byTitle': {'另存为': {'actions': {'提交': {'text': '保存', 'iconPosition': 'end'}}}},
        }}
        raw = json.dumps(theme).encode()
        self.assertEqual(check_theme(raw, 'html-example', 'fixture',
                                     manifest={'minAppVersion': '4.10.0'}), set())
        with self.assertRaisesRegex(ValueError, '4.10.0'):
            check_theme(raw, 'html-example', 'fixture', manifest={'minAppVersion': '4.9.3'})
        theme.update(colors={'accent': '#196283'}, dialog={'border': '#112233', 'corner': 20})
        self.assertEqual(check_theme(json.dumps(theme).encode(), 'html-example', 'fixture',
                                     manifest={'minAppVersion': '4.5.0'}), set())

    def test_dialog_rejects_unsupported_and_unreadable_overrides(self):
        for value in [None, [], {}, {'corner': 24.5}, {'duration': 601}, {'opacity': True},
                      {'unknown': {}}, {'title': {'family': 'not installed'}}, {'surface': '#FFF'},
                      {'title': {'text': '\u202eabc'}}, {'labels': {'保存': ' \n'}},
                      {'confirm': {'text': '🙂' * 21}}, {'layout': 'float'}, {'reverse': 'yes'},
                      {'dark': {'dark': {}}}, {'byTitle': {'设置': {'variants': {}}}},
                      {'variants': {'bad id': {}}}, {'variants': {f'v{i}': {} for i in range(65)}},
                      {'actions': {'': {}}}, {'actions': {'保存': {'weight': 650}}},
                      {'controls': {'checkbox': {'style': 'invalid'}}},
                      {'controls': {'slider': {'trackHeight': 24}}},
                      {'body': {'color': '#000000'}, 'dark': {'surfaceEnd': '#111111'}},
                      {'button': {'color': '#ffffff'}, 'variants': {'prompt': {'confirm': {'surface': '#ffffff'}}}},
                      {'byTitle': {'设置': {'actions': {'确认': {'surface': '#ffffff', 'color': '#fafafa'}}}}}]:
            with self.subTest(dialog=value), self.assertRaises(ValueError):
                self.check({'schema': 1, 'id': 'html-example', 'name': 'Bad', 'dialog': value})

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

    def test_desktop_410_resources_and_scoped_permissions(self):
        theme = self.theme()
        theme['permissions'].extend(['features.embed', 'stickers.read', 'stickers.preview'])
        theme['ui'].update(engine='webview2', entry='ui/index.htm',
                           chrome={'controls': {'checkbox': {'style': 'switch'}}})
        theme['ui']['assets'].extend(['ui/info.json', 'ui/readme.txt', 'ui/layout.htm',
                                       'ui/font.otf', 'ui/app.mjs', 'ui/icon.ico', 'ui/photo.avif'])
        raw = json.dumps(theme).encode()
        self.assertIn('ui/app.mjs', check_theme(raw, 'html-example', 'fixture',
                                               manifest={'minAppVersion':'4.10.0'}))
        theme['ui']['chrome']['controls']['checkbox']['style'] = 'box'
        self.check(theme)
        theme['ui']['chrome']['controls']['checkbox']['style'] = 'custom'
        with self.assertRaisesRegex(ValueError, 'style'):
            self.check(theme)
        theme['ui'].pop('chrome')
        theme['compatibility']['platforms'] = ['linux']
        with self.assertRaisesRegex(ValueError, 'Windows'):
            self.check(theme)
        theme['permissions'] = []
        theme['ui']['engine'] = 'html'
        with self.assertRaisesRegex(ValueError, '4.10.0'):
            check_theme(json.dumps(theme).encode(), 'html-example', 'fixture',
                        manifest={'minAppVersion':'4.9.0'})
        theme['ui']['assets'].append('ui/trailer.mp4')
        with self.assertRaises(ValueError):
            self.check(theme)

    def test_localized_pages_and_startup_media_have_separate_scopes(self):
        theme = {'id': 'html-example', 'schema': 1, 'name': 'Partial',
                 'ui': {'surfaces': [{'page': 'voice', 'entry': 'ui/view.htm', 'engine': 'html'}],
                        'assets': ['ui/shared.css', 'ui/info.json']}}
        self.assertIn('ui/info.json', self.check(theme))
        with self.assertRaisesRegex(ValueError, '4.10.0'):
            check_theme(json.dumps(theme).encode(), 'html-example', 'fixture',
                        manifest={'minAppVersion':'4.9.0'})
        theme['ui']['assets'].append('ui/wait.webm')
        with self.assertRaises(ValueError):
            self.check(theme)
        theme['ui']['surfaces'][0]['page'] = 'startup'
        self.assertIn('ui/wait.webm', self.check(theme))
        theme['permissions'] = ['runtime.read']
        with self.assertRaisesRegex(ValueError, 'unprivileged'):
            self.check(theme)

    def test_web_asset_bytes(self):
        from validate import _check_theme_asset
        registry = json.loads((ROOT / 'protocol.json').read_text(encoding='utf-8'))['registry']
        _check_theme_asset('ui/instructions.txt', b'a' * 262144, True, registry, 'fixture')
        for name, data in [('part.html', b'a' * 262145), ('data.json', b'{"broken":}'),
                           ('font.css', b'\xff'), ('bad.mjs', b'fetch("test")')]:
            with self.subTest(name=name), self.assertRaises(ValueError):
                _check_theme_asset('ui/' + name, data, True, registry, 'fixture')

    def test_official_examples(self):
        configured = os.getenv('WHALE_CONTRACT_HOST') or os.getenv('WHALE_HOST_ROOT')
        host = Path(configured or ROOT.parent / 'whale_gril') / 'launcher_flutter' / 'examples'
        if not configured and not host.is_dir():
            self.skipTest('host examples unavailable')
        for name in ('html-full-theme', 'html-light-theme', 'html-minimal-theme',
                     'html-partial-theme', 'html-workspace-theme', 'color-theme', 'dialog-theme',
                     'html-selfdraw-theme', 'html-startup-theme', 'whalehaus'):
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
