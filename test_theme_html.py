import copy
import json
import unittest
from validate import check_theme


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

    def test_official_examples(self):
        from pathlib import Path
        host = Path(__file__).resolve().parent.parent / 'whale_gril' / 'launcher_flutter' / 'examples'
        for name in ('html-full-theme', 'html-light-theme'):
            file = host / name / 'theme.json'
            if not file.exists():
                self.skipTest('host examples unavailable')
            theme = json.loads(file.read_text(encoding='utf-8'))
            assets = check_theme(file.read_bytes(), theme['id'], name)
            self.assertTrue(all((file.parent / asset).is_file() for asset in assets))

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
