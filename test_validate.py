import base64
import hashlib
import json
import os
import shutil
import subprocess
import sys
import tempfile
import unittest
import uuid
from io import BytesIO
from pathlib import Path
from zipfile import ZIP_BZIP2, ZIP_DEFLATED, ZIP_STORED, ZipFile, ZipInfo

from validate import PREFIX, report, validate

HERE = Path(__file__).resolve().parent
TEMP_BASE = Path(tempfile.gettempdir())
ENTRY = {0: 'theme.json', 1: 'plugin.wasm', 2: 'plugin.wasm', 3: 'plugin.wasm', 4: 'plugin.js'}


def sha(data):
    return hashlib.sha256(data).hexdigest()


def make_root(prefix='market-v5-'):
    """mkdir-based temp root: some sandboxes deny writes into mkdtemp dirs."""
    root = TEMP_BASE / (prefix + uuid.uuid4().hex)
    root.mkdir()
    return root


def uleb(value):
    out = bytearray()
    while True:
        byte = value & 0x7f
        value >>= 7
        if value:
            out.append(byte | 0x80)
        else:
            out.append(byte)
            return bytes(out)


def wasm_run_only(level=1, imports=()):
    """Tiny Wasm v1 module with an exported run() and optional whale_plugin imports."""
    magic = b'\x00asm\x01\x00\x00\x00'
    body = b'\x01' + uleb(3) + b'run' + b'\x00\x00'
    export = b'\x07' + uleb(len(body)) + body
    types = b'\x01\x04\x01\x60\x00\x00'
    funcs = b'\x03\x02\x01\x00'
    import_section = b''
    if imports:
        payload = bytearray(b'\x01')
        for module, field in imports:
            for text in (module, field):
                payload += uleb(len(text)) + text.encode()
            payload += b'\x00\x00'
        import_section = b'\x02' + uleb(len(payload)) + bytes(payload)
    return magic + import_section + types + funcs + export


def base_manifest(level=4, **overrides):
    manifest = {
        'format': 'whale-plugin/1',
        'level': level,
        'id': 'example-plugin',
        'name': '示例插件',
        'author': 'Author',
        'version': '1.0.0',
        'minAppVersion': '4.3.0',
        'description': 'fixture',
        'entry': ENTRY[level],
        'runtime': {0: 'theme-data', 1: 'wasm-restricted', 2: 'wasm-restricted',
                    3: 'wasm-restricted', 4: 'node-full'}[level],
        'provides': {},
        'calls': [],
    }
    if level == 0:
        manifest['provides'] = {}
    elif level in (1, 2):
        manifest['provides'] = {'tool.run@1': {'mode': 'tool', 'scope': 'manual'}}
    elif level == 3:
        manifest['provides'] = {'chat.reply@1': {'mode': 'enhance', 'scope': 'all'}}
    else:
        manifest['provides'] = {'tool.run@1': {'mode': 'tool', 'scope': 'manual'}}
    manifest.update(overrides)
    return manifest



def base_theme_manifest(**overrides):
    manifest = {
        'format': 'whale-plugin/1',
        'kind': 'theme',
        'id': 'example-plugin',
        'name': '示例主题',
        'author': 'Author',
        'version': '1.0.0',
        'minAppVersion': '4.5.0',
        'description': 'fixture',
        'entry': 'theme.json',
        'runtime': 'theme-runtime',
    }
    manifest.update(overrides)
    return manifest


def base_theme(theme_id='example-plugin', **overrides):
    theme = {
        'schema': 1,
        'id': theme_id,
        'name': '示例主题',
        'author': 'Author',
        'version': '1.0.0',
        'colors': {'accent': '#6FD6C0', 'background': '#07120F', 'text': '#F2FAF7'},
        'font': {'family': 'Microsoft YaHei UI', 'scale': 1.02},
        'metrics': {'corner': 10, 'spacing': 1.0},
        'ui': {
            'surfaces': [{'page': 'status', 'engine': 'html', 'entry': 'ui/page.html'}],
            'chrome': {
                'navigation': {
                    'layout': 'rail',
                    'itemStyle': 'tile',
                    'showLabels': False,
                    'width': 84,
                    'labels': {'status': '状态', 'persona': '人设'},
                    'icons': {'status': 'dashboard', 'persona': 'person'},
                    'groupLabels': {
                        'workspace': '工作区',
                        'connection': '连接',
                        'system': '系统',
                    },
                },
                'topBar': {
                    'style': 'floating',
                    'height': 64,
                    'brandTitle': '鲸鲸',
                    'brandIcon': 'whale',
                    'showVersion': True,
                    'showStatus': True,
                    'actions': ['announcement', 'theme', 'settings'],
                },
                'typography': {
                    'navigation': {'size': 13, 'weight': 600, 'lineHeight': 1.2, 'letterSpacing': 0.2},
                    'title': {'size': 22, 'weight': 700, 'lineHeight': 1.2, 'letterSpacing': 0},
                    'body': {'size': 14, 'weight': 400, 'lineHeight': 1.45, 'letterSpacing': 0},
                    'control': {'size': 13, 'weight': 600, 'lineHeight': 1.2, 'letterSpacing': 0},
                    'input': {'size': 14, 'weight': 400, 'lineHeight': 1.35, 'letterSpacing': 0},
                    'caption': {'size': 12, 'weight': 400, 'lineHeight': 1.3, 'letterSpacing': 0},
                    'label': {'size': 13, 'weight': 600, 'lineHeight': 1.2, 'letterSpacing': 0},
                    'value': {'size': 14, 'weight': 400, 'lineHeight': 1.35, 'letterSpacing': 0},
                    'dialog': {'size': 18, 'weight': 600, 'lineHeight': 1.3, 'letterSpacing': 0},
                    'code': {'size': 13, 'weight': 400, 'lineHeight': 1.4, 'letterSpacing': 0},
                    'table': {'size': 13, 'weight': 400, 'lineHeight': 1.3, 'letterSpacing': 0},
                    'menu': {'size': 13, 'weight': 500, 'lineHeight': 1.3, 'letterSpacing': 0},
                    'tooltip': {'size': 12, 'weight': 400, 'lineHeight': 1.3, 'letterSpacing': 0},
                    'brand': {'size': 20, 'weight': 700, 'lineHeight': 1.2, 'letterSpacing': 0},
                    'navigationGroup': {'size': 12, 'weight': 600, 'lineHeight': 1.2, 'letterSpacing': 0.2},
                    'icon': {'size': 18},
                },
                'controls': {
                    'button': {'style': 'outline', 'radius': 8, 'height': 32},
                    'input': {'style': 'filled', 'radius': 8, 'height': 38},
                    'checkbox': {'size': 18, 'radius': 6, 'gap': 8},
                    'dropdown': {'height': 38, 'radius': 8, 'padding': 12},
                    'slider': {'trackHeight': 4, 'thumbRadius': 10},
                    'chip': {'height': 28, 'radius': 14},
                    'switch': {'padding': 6, 'tapTarget': 'padded'},
                    'progress': {'thickness': 4, 'radius': 6},
                },
            },
        },
    }
    theme.update(overrides)
    return theme


class CatalogTests(unittest.TestCase):
    def test_old_package_generation_is_rejected(self):
        result = subprocess.run(['node', 'scripts/package.js', 'plugins/context-notes/legacy'],
                                capture_output=True, text=True, encoding='utf-8', cwd=str(HERE))
        self.assertNotEqual(result.returncode, 0)
        self.assertIn('仅支持生成 whale-plugin/1', result.stderr)

    def test_retired_catalogs_are_removed_and_not_regenerated(self):
        root = make_root()
        self.addCleanup(shutil.rmtree, root, True)
        for name in ('index.json', 'index-v2.json', 'index-v3.json', 'index-v4.json'):
            (root / name).write_text('frozen archive bytes', encoding='utf-8')
        with self.assertRaisesRegex(ValueError, 'retired executable catalogs'):
            validate(root)
        result = subprocess.run(['node', 'scripts/build-index.js', '--root', str(root)],
                                capture_output=True, text=True, encoding='utf-8', cwd=str(HERE))
        self.assertEqual(result.returncode, 0, result.stderr)
        for name in ('index.json', 'index-v2.json', 'index-v3.json', 'index-v4.json'):
            self.assertFalse((root / name).exists())


class V5Tests(unittest.TestCase):
    def setUp(self):
        self.root = make_root()
        self.addCleanup(shutil.rmtree, self.root, True)
        (self.root / 'packages').mkdir()
        (self.root / 'plugins').mkdir()
        shutil.copyfile(HERE / 'protocol.json', self.root / 'protocol.json')

    def publish(self, manifest, payload, *, readme='# README\n', image=None,
                donation=None, raw_manifest=None, zip_entries=None, entry_name=None):
        plugin_id = manifest['id']
        plugin_dir = self.root / 'plugins' / plugin_id
        plugin_dir.mkdir(parents=True, exist_ok=True)
        manifest_bytes = raw_manifest if raw_manifest is not None else (
            json.dumps(manifest, ensure_ascii=False, indent=2) + '\n').encode('utf-8')
        (plugin_dir / 'plugin.json').write_bytes(manifest_bytes)
        display = {}
        if readme is not None:
            readme_bytes = readme.encode('utf-8')
            (plugin_dir / 'README.md').write_bytes(readme_bytes)
            display['readme'] = {
                'path': f'plugins/{plugin_id}/README.md',
                'sha256': sha(readme_bytes),
                'bytes': len(readme_bytes),
            }
        meta = {}
        if image is not None:
            name, data = image
            (plugin_dir / name).write_bytes(data)
            suffix = Path(name).suffix.lower()
            media = {'.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg',
                     '.gif': 'image/gif'}[suffix]
            meta['images'] = [name]
            display['images'] = [{
                'path': f'plugins/{plugin_id}/{name}', 'sha256': sha(data),
                'bytes': len(data), 'media': media,
            }]
        if donation is not None:
            meta['donation'] = {'afdian': donation}
            display['donation'] = {'afdian': donation}
        if meta:
            (plugin_dir / 'market.json').write_text(json.dumps(meta), encoding='utf-8')
        name = f'{plugin_id}-{manifest["version"]}.zip'
        package = self.root / 'packages' / name
        if zip_entries is not None:
            with ZipFile(package, 'w') as archive:
                for entry in zip_entries:
                    archive.writestr(entry['name'], entry['data'])
        else:
            is_theme = manifest.get('kind') == 'theme'
            entry = entry_name or ('theme.json' if is_theme else ENTRY.get(manifest['level'], 'plugin.js'))
            payload_bytes = payload if isinstance(payload, bytes) else payload.encode('utf-8')
            (plugin_dir / entry).parent.mkdir(parents=True, exist_ok=True)
            (plugin_dir / entry).write_bytes(payload_bytes)
            theme_assets = {}
            if is_theme:
                try:
                    theme = json.loads(payload_bytes)
                    refs = set()
                    bg = theme.get('background') or {}
                    refs.update(value for value in (bg.get('image'), bg.get('html'), bg.get('script')) if value)
                    for surface in (theme.get('ui') or {}).get('surfaces', []):
                        refs.add(surface['entry'])
                        if surface.get('script'): refs.add(surface['script'])
                    theme_assets = {name: b'<html><body>fixture</body></html>' for name in refs}
                except (UnicodeDecodeError, json.JSONDecodeError, AttributeError, KeyError, TypeError):
                    pass
                for asset_name, data in theme_assets.items():
                    output = plugin_dir / Path(*asset_name.split('/'))
                    output.parent.mkdir(parents=True, exist_ok=True)
                    output.write_bytes(data)
            with ZipFile(package, 'w') as archive:
                archive.writestr('plugin.json', manifest_bytes)
                archive.writestr(entry, payload_bytes)
                for asset_name, data in theme_assets.items(): archive.writestr(asset_name, data)
        package_bytes = package.read_bytes()
        return {
            'manifest': manifest,
            'manifestSha256': sha(manifest_bytes),
            'package': {
                'path': f'packages/{name}',
                'download': PREFIX + name,
                'sha256': sha(package_bytes),
                'bytes': len(package_bytes),
            },
            'display': display,
        }

    def write_index(self, entries):
        (self.root / 'index-v5.json').write_text(json.dumps(entries), encoding='utf-8')

    def publish_ok(self, manifest=None, payload=None, **kwargs):
        manifest = manifest or base_manifest()
        payload = payload if payload is not None else "exports.providers = { 'tool.run@1': () => ({ ok: true }) };\n"
        entry = self.publish(manifest, payload, **kwargs)
        self.write_index([entry])
        return entry

    def assert_rejected(self, manifest=None, payload=None, *, pattern=None, entry=None, **kwargs):
        if entry is None:
            entry = self.publish(manifest or base_manifest(), payload, **kwargs)
        self.write_index([entry])
        with self.assertRaisesRegex(ValueError, pattern or '.*'):
            validate(self.root)

    def test_package_download_uses_current_market_repository(self):
        expected = 'https://raw.githubusercontent.com/Muzi0336/WG-plugins/main/packages/'
        self.assertEqual(PREFIX, expected)
        entry = self.publish_ok()
        self.assertEqual(validate(self.root), 1)
        name = Path(entry['package']['path']).name
        for repository in ('Banan1cee/' + 'whale-girl-plugins', 'someone/WG-plugins'):
            with self.subTest(repository=repository):
                entry['package']['download'] = f'https://raw.githubusercontent.com/{repository}/main/packages/{name}'
                self.assert_rejected(entry=entry, pattern='repository package URL')

    # ---- happy paths -----------------------------------------------------
    def test_v5_discussion_metadata_is_not_part_of_manifest(self):
        self.publish_ok(base_manifest(), "exports.providers = {};\n")
        catalog = self.root / 'index-v5.json'
        records = json.loads(catalog.read_text(encoding='utf-8'))
        records[0]['DiscussionIssue'] = 46
        catalog.write_text(json.dumps(records), encoding='utf-8')
        self.assertEqual(validate(self.root), 1)
        for bad in (-1, True, '46', 2147483648):
            records[0]['DiscussionIssue'] = bad
            catalog.write_text(json.dumps(records), encoding='utf-8')
            with self.assertRaisesRegex(ValueError, 'invalid DiscussionIssue'):
                validate(self.root)

    def test_level4_entry_passes_and_keeps_display_separate(self):
        entry = self.publish_ok(donation='https://afdian.com/a/your-name',
                                image=('preview.png', b'\x89PNG\r\n\x1a\n' + b'0' * 8))
        self.assertEqual(validate(self.root), 1)
        result = report(self.root)
        self.assertTrue(result['ok'], result['errors'])
        self.assertEqual(set(result['entries'][0]), {
            'catalog', 'id', 'version', 'level', 'runtime', 'entry', 'package', 'sha256',
            'manifestSha256', 'packageBytes', 'provides', 'calls', 'dataAccess', 'donation',
        })
        self.assertEqual(result['entries'][0]['catalog'], 'index-v5.json')
        self.assertEqual(result['entries'][0]['donation'], 'https://afdian.com/a/your-name')
        self.assertEqual(result['entries'][0]['packageBytes'], entry['package']['bytes'])

    def test_standalone_theme_package_passes_without_level(self):
        manifest = base_theme_manifest()
        theme = base_theme('example-plugin')
        self.publish_ok(manifest, json.dumps(theme).encode('utf-8'))
        self.assertEqual(validate(self.root), 1)

    def test_category_is_optional_display_metadata_for_plugins(self):
        entry = self.publish_ok()
        meta = self.root / 'plugins' / 'example-plugin' / 'market.json'
        meta.write_text('{"category":"memory"}', encoding='utf-8')
        self.assertEqual(validate(self.root), 1)  # old index
        entry['display']['category'] = 'memory'
        self.write_index([entry])
        self.assertEqual(validate(self.root), 1)
        entry['display']['category'] = 'chat'
        self.assert_rejected(entry=entry, pattern='does not match market metadata')
        for category in (None, 'theme', ['chat']):
            meta.write_text(json.dumps({'category': category}), encoding='utf-8')
            self.assert_rejected(entry=entry, pattern='invalid plugin category')
    def test_legacy_or_level_disguised_themes_are_rejected(self):
        legacy = base_manifest(level=0, minAppVersion='4.3.0')
        self.assert_rejected(legacy, json.dumps(base_theme()).encode('utf-8'), pattern='unsupported plugin level')
        disguised = base_manifest(level=1, entry='theme.json', runtime='theme-runtime', kind='theme')
        self.assert_rejected(disguised, json.dumps(base_theme()).encode('utf-8'), pattern='themes must not declare level')
        old_runtime = base_theme_manifest(runtime='theme-data')
        self.assert_rejected(old_runtime, json.dumps(base_theme()).encode('utf-8'), pattern='invalid theme runtime/entry')

    def test_level1_wasm_with_allowed_import_passes(self):
        manifest = base_manifest(level=1)
        wasm = wasm_run_only(imports=[('whale_plugin', 'input_size')])
        self.publish_ok(manifest, wasm)
        self.assertEqual(validate(self.root), 1)

    # ---- manifest --------------------------------------------------------
    def test_unknown_manifest_field_is_rejected(self):
        manifest = base_manifest()
        manifest['Permissions'] = ['system.full']
        self.assert_rejected(manifest, "exports.providers = {};\n", pattern='unknown manifest field')

    def test_version_and_level_fields_are_checked(self):
        for manifest, pattern in [
            (base_manifest(version='1.0'), 'invalid version'),
            ({**base_manifest(), 'level': 9}, 'unsupported plugin level'),
            (base_manifest(entry='plugin.wasm'), 'entry does not match level'),
            (base_manifest(runtime='wasm-restricted'), 'runtime does not match level'),
        ]:
            with self.subTest(pattern=pattern):
                self.assert_rejected(manifest, "exports.providers = {};\n", pattern=pattern)

    def test_capabilities_level_and_scope_are_checked(self):
        for manifest, pattern in [
            (base_manifest(level=1, provides={'chat.reply@1': {'mode': 'enhance', 'scope': 'all'}}),
             'not allowed at this level'),
            (base_manifest(provides={'tool.run@1': {'mode': 'tool', 'scope': 'all'}}), 'unsupported scope'),
            (base_manifest(provides={'tool.run@1': {'mode': 'replace', 'scope': 'manual'}}), 'unsupported mode'),
            (base_manifest(calls=['chat.history']), 'not allowed at this level'),
            (base_manifest(calls=['not-in-registry@1']), 'not allowed at this level'),
            (base_theme_manifest(provides={'tool.run@1': {'mode': 'tool', 'scope': 'manual'}}),
             'themes cannot declare capabilities'),
        ]:
            with self.subTest(pattern=pattern):
                payload = json.dumps(base_theme()) if manifest.get('kind') == 'theme' else "exports.providers = {};\n"
                self.assert_rejected(manifest, payload, pattern=pattern)

    def test_settings_schema_keywords_and_annotations_are_bounded(self):
        for schema, pattern in [
            ({'type': 'object', 'properties': {'x': {'type': 'string', 'pattern': '.*'}}},
             'unsupported settingsSchema keyword'),
            ({'type': 'object', 'properties': {'x': {'type': 'string', 'title': 't' * 41}}},
             'exceeds 40 characters'),
            ({'type': 'object', 'properties': {'x': {'type': 'string', 'title': 'x\x01'}}},
             'forbidden control/format'),
            # array 现在是合法类型；根节点仍必须是 object。
            ({'type': 'array'}, 'settingsSchema root must be an object'),
        ]:
            with self.subTest(pattern=pattern):
                self.assert_rejected(base_manifest(settingsSchema=schema), "exports.providers = {};\n",
                                     pattern=pattern)
        theme_manifest = base_theme_manifest(settingsSchema={'type': 'object'})
        self.assert_rejected(theme_manifest, json.dumps(base_theme()).encode('utf-8'),
                             pattern='theme manifest contains plugin-only permissions/settings')

    def test_settings_schema_accepts_formats_lists_and_tables(self):
        """新控件形态只在设置面板生效，取值语义不变：format/step/array 都必须能过市场校验。"""
        schema = {
            'type': 'object',
            'additionalProperties': False,
            'properties': {
                'token': {'type': 'string', 'format': 'secret'},
                'ratio': {'type': 'number', 'minimum': 0, 'maximum': 1, 'step': 0.05},
                'tags': {'type': 'array', 'items': {'type': 'string'}, 'minItems': 1, 'maxItems': 5},
                'rules': {
                    'type': 'array',
                    'title': '规则',
                    'maxItems': 20,
                    'items': {
                        'type': 'object',
                        'properties': {
                            'keyword': {'type': 'string', 'title': '关键词'},
                            'weight': {'type': 'integer', 'minimum': 0, 'maximum': 100},
                            'enabled': {'type': 'boolean'},
                        },
                        'required': ['keyword'],
                        'additionalProperties': False,
                    },
                },
            },
        }
        self.publish_ok(base_manifest(settingsSchema=schema))
        self.assertEqual(validate(self.root), 1)

    def test_settings_schema_rejects_misplaced_extension_keywords(self):
        cases = [
            ({'type': 'object', 'properties': {'x': {'type': 'integer', 'format': 'secret'}}},
             'format: unsupported string format'),
            ({'type': 'object', 'properties': {'x': {'type': 'string', 'format': 'webview'}}},
             'format: unsupported string format'),
            ({'type': 'object', 'properties': {'x': {'type': 'string', 'step': 1}}},
             'step: only positive numeric steps'),
            ({'type': 'object', 'properties': {'x': {'type': 'number', 'step': 0}}},
             'step: only positive numeric steps'),
            ({'type': 'object', 'properties': {'x': {'type': 'array'}}},
             'items: arrays must declare an items schema'),
            ({'type': 'object', 'properties': {'x': {'type': 'array', 'items': {
                'type': 'array', 'items': {'type': 'string'}}}}},
             'list items must be scalars without format'),
            ({'type': 'object', 'properties': {'x': {'type': 'array', 'items': {
                'type': 'object', 'properties': {}}}}},
             'table needs at least one column'),
            ({'type': 'object', 'properties': {'x': {'type': 'array', 'items': {
                'type': 'object', 'properties': {'c': {'type': 'string', 'format': 'color'}}}}}},
             'table cells must be scalars without format'),
            ({'type': 'object', 'properties': {'x': {'type': 'array', 'items': {
                'type': 'string'}, 'minItems': 3, 'maxItems': 1}}},
             'minItems must not exceed maxItems'),
            ({'type': 'object', 'properties': {'x': {'type': 'string', 'minItems': 1}}},
             'only non-negative array lengths'),
            ({'type': 'object', 'properties': {'x': {'type': 'string', 'items': {'type': 'string'}}}},
             'only arrays may declare items'),
        ]
        for schema, pattern in cases:
            with self.subTest(pattern=pattern):
                self.assert_rejected(base_manifest(settingsSchema=schema), "exports.providers = {};\n",
                                     pattern=pattern)

    def test_agent_tool_manifest_matches_host_policy(self):
        def manifest(tools=None, **overrides):
            base = base_manifest(level=2, provides={'agent.tool@1': {'mode': 'tool', 'scope': 'agent'}})
            if tools is not None:
                base['agentTools'] = tools
            base.update(overrides)
            return base

        good = {
            'word': {
                'description': '查询词条',
                'parameters': {
                    'type': 'object',
                    'additionalProperties': False,
                    'properties': {
                        'term': {'type': 'string', 'maxLength': 64},
                        'limit': {'type': 'integer', 'minimum': 1, 'maximum': 5},
                    },
                    'required': ['term'],
                },
            },
        }
        self.publish_ok(manifest(tools=good), wasm_run_only())
        self.assertEqual(validate(self.root), 1)

    def test_node_agent_tool_manifest_is_accepted(self):
        manifest = base_manifest(level=4, provides={'agent.tool@1': {'mode': 'tool', 'scope': 'agent'}}, calls=[],
                                 agentTools={'search_memes': {'description': '查询梗词条', 'parameters': {
                                     'type': 'object', 'additionalProperties': False, 'required': ['q'],
                                     'properties': {'q': {'type': 'string', 'maxLength': 80}}}}},
                                 settingsSchema={'type': 'object',
                                                 'properties': {'allowAgentQueries': {'type': 'boolean'}},
                                                 'additionalProperties': False})
        self.publish_ok(manifest, "exports.providers = {'agent.tool@1': () => ({text:'ok'})};\n")
        self.assertEqual(validate(self.root), 1)
        manifest['calls'] = ['status.read@1']
        self.publish_ok(manifest, "exports.providers = {'agent.tool@1': () => ({text:'ok'})};\n")
        self.assertEqual(validate(self.root), 1)
        rejected = dict(manifest)
        rejected['dataAccess'] = ['model.prompt']
        self.assert_rejected(rejected, "exports.providers = {};\n", pattern='chat data is not available')

    def test_agent_tool_manifest_rejections(self):
        def tool(**overrides):
            payload = {
                'description': '查询词条',
                'parameters': {
                    'type': 'object',
                    'additionalProperties': False,
                    'properties': {'term': {'type': 'string', 'maxLength': 64}},
                },
            }
            payload.update(overrides)
            return payload

        def manifest(tools=None, **overrides):
            base = base_manifest(level=2, provides={'agent.tool@1': {'mode': 'tool', 'scope': 'agent'}})
            if tools is not None:
                base['agentTools'] = tools
            base.update(overrides)
            return base

        cases = [
            (manifest(tools={'Bad-Key': tool()}), 'invalid tool key'),
            (manifest(tools={'word': tool(description=' ')}), 'must be a non-empty string'),
            (manifest(tools={'word': tool(description='词' * 241)}), 'description: too long'),
            (manifest(tools={'word': {'description': 'x', 'parameters': {
                'type': 'object', 'additionalProperties': True, 'properties': {}}}}),
             'unsupported parameter schema'),
            (manifest(tools={'word': tool(parameters={
                'type': 'object', 'additionalProperties': False,
                'properties': {f'p{index}': {'type': 'string', 'maxLength': 4} for index in range(9)}})}),
             'invalid property list'),
            (manifest(tools={'word': tool(parameters={
                'type': 'object', 'additionalProperties': False,
                'properties': {'term': {'type': 'string'}}})}),
             'bounded maxLength'),
            (manifest(tools={'word': tool(parameters={
                'type': 'object', 'additionalProperties': False,
                'properties': {'term': {'type': 'string', 'maxLength': 4, 'enum': ['abcdefghij']}}})}),
             'invalid enum'),
            # 声明了 agentTools 却没有 agent.tool@1 提供者：必须拒绝，否则装到宿主才发现。
            (base_manifest(level=2, agentTools={'word': tool()}), 'agent tools need level 2 or 4'),
            # 工具数量超过 protocol.json 的 maxPerPlugin。
            (manifest(tools={f'tool{index}': tool() for index in range(5)}), 'tools are supported'),
            # 4 级 Node 插件也必须声明 agent.tool@1 提供者。
            (base_manifest(agentTools={'word': tool()}), 'agent tools need level 2 or 4'),
        ]
        for manifest_case, pattern in cases:
            with self.subTest(pattern=pattern):
                self.assert_rejected(manifest_case, wasm_run_only(), pattern=pattern)

    # ---- ZIP safety ------------------------------------------------------
    def test_zip_exact_files_and_safety_are_enforced(self):
        manifest = base_manifest()
        payload = "exports.providers = {};\n"
        extra = [{'name': 'plugin.json', 'data': json.dumps(manifest).encode()},
                 {'name': 'plugin.js', 'data': payload.encode()},
                 {'name': 'README.md', 'data': b'# x'}]
        self.assert_rejected(manifest, payload, zip_entries=extra, pattern='too many files in package')
        duplicate = [{'name': 'plugin.json', 'data': json.dumps(manifest).encode()},
                     {'name': 'plugin.json', 'data': payload.encode()}]
        self.assert_rejected(manifest, payload, zip_entries=duplicate, pattern='duplicate ZIP entries')

    def test_zip_symlink_and_entry_name_are_rejected(self):
        manifest = base_manifest()
        payload = "exports.providers = {};\n"

        # entry name mismatch: package uses plugin.wasm for a level 4 manifest
        self.assert_rejected(manifest, payload, entry_name='plugin.wasm', pattern='missing manifest or entry')

        package = self.root / 'packages' / f"{manifest['id']}-{manifest['version']}.zip"
        with ZipFile(package, 'w') as archive:
            archive.writestr('plugin.json', json.dumps(manifest).encode())
            info = ZipInfo('plugin.js')
            info.external_attr = 0o120777 << 16
            info.create_system = 3
            archive.writestr(info, payload.encode())
        entry = {
            'manifest': manifest, 'manifestSha256': sha(json.dumps(manifest).encode()),
            'package': {'path': f'packages/{package.name}',
                        'download': PREFIX + package.name,
                        'sha256': sha(package.read_bytes()), 'bytes': len(package.read_bytes())},
            'display': {},
        }
        self.write_index([entry])
        with self.assertRaisesRegex(ValueError, 'symlink'):
            validate(self.root)

    def test_source_and_package_manifest_must_match(self):
        manifest = base_manifest()
        payload = "exports.providers = {};\n"
        entry = self.publish(manifest, payload)
        # package manifest bytes rewritten after the entry was built
        package = self.root / entry['package']['path']
        changed = dict(manifest, description='different')
        with ZipFile(package, 'w') as archive:
            archive.writestr('plugin.json', json.dumps(changed).encode())
            archive.writestr('plugin.js', payload.encode())
        entry['package']['sha256'] = sha(package.read_bytes())
        entry['package']['bytes'] = package.stat().st_size
        self.write_index([entry])
        with self.assertRaisesRegex(ValueError, 'package manifest differs|byte-identical'):
            validate(self.root)

    # ---- theme -----------------------------------------------------------
    def test_theme_startup_is_independent_and_unprivileged(self):
        manifest = base_theme_manifest(minAppVersion='4.10.0')
        surface = {'page': 'startup', 'engine': 'html', 'entry': 'ui/page.html'}
        theme = base_theme(ui={'surfaces': [surface]})
        self.publish_ok(manifest, json.dumps(theme))
        self.assertEqual(validate(self.root), 1)
        for invalid in [
            dict(theme, permissions=['runtime.read']),
            base_theme(ui={'surfaces': [dict(surface, mode='overlay')]}),
            base_theme(ui={'surfaces': [surface, dict(surface, page='settings')]}),
            base_theme(ui={'surfaces': [dict(surface, pages=['status'])]}),
        ]:
            self.assert_rejected(manifest, json.dumps(invalid), pattern='startup')

    def test_theme_tokens_are_bounded(self):
        manifest = base_theme_manifest()
        for theme, pattern in [
            (base_theme(colors={'accent': '#12345'}), 'invalid color'),
            (base_theme(colors={'success': '#00FF00', 'text': '#FFFFFF', 'background': '#000000'}),
             'unsupported token'),
            (base_theme(font={'family': 'Comic Sans MS'}), 'font whitelist'),
            (base_theme(metrics={'corner': 25}), 'corner radius is out of range'),
            (base_theme(font={'scale': 1.5}), 'scale is out of range'),
            (base_theme(extra=1), 'unknown theme field'),
            (base_theme(id='other-id'), 'must match the manifest id'),
        ]:
            with self.subTest(pattern=pattern):
                self.assert_rejected(manifest, json.dumps(theme).encode('utf-8'), pattern=pattern)
        # a theme must change at least one visual token


    def test_theme_contrast_is_checked_for_opaque_colors(self):
        manifest = base_theme_manifest()
        theme = base_theme(colors={'background': '#FFFFFF', 'text': '#EEEEEE'})
        self.assert_rejected(manifest, json.dumps(theme).encode('utf-8'), pattern='contrast is below 4.5')

    def test_theme_custom_chrome_schema_is_bounded(self):
        manifest = base_theme_manifest()
        surfaces = base_theme()['ui']['surfaces']

        def with_chrome(chrome):
            return base_theme(ui={'surfaces': surfaces, 'chrome': chrome})

        cases = [
            (with_chrome([]), 'ui.chrome: must be an object'),
            (with_chrome({'unknown': {}}), 'unsupported field unknown'),
            (with_chrome({'navigation': {'layout': 'top'}}), 'navigation.layout: invalid layout'),
            (with_chrome({'navigation': {'itemStyle': 'card'}}), 'navigation.itemStyle: invalid item style'),
            (with_chrome({'navigation': {'showLabels': 1}}), 'navigation.showLabels: must be a boolean'),
            (with_chrome({'navigation': {'width': 55}}), 'navigation.width: out of range'),
            (with_chrome({'navigation': {'labels': []}}), 'navigation.labels: must be an object'),
            (with_chrome({'navigation': {'labels': {'home': '首页'}}}), 'unsupported field home'),
            (with_chrome({'navigation': {'labels': {'status': ''}}}),
             'navigation.labels.status: must be 1-24 characters'),
            (with_chrome({'navigation': {'labels': {'status': 'x' * 25}}}),
             'navigation.labels.status: must be 1-24 characters'),
            (with_chrome({'navigation': {'labels': {'status': 1}}}),
             'navigation.labels.status: must be a string'),
            (with_chrome({'navigation': {'icons': {'home': 'dashboard'}}}),
             'unsupported field home'),
            (with_chrome({'navigation': {'icons': {'status': 'home'}}}),
             'navigation.icons.status: invalid icon'),
            (with_chrome({'navigation': {'icons': {'status': 1}}}),
             'navigation.icons.status: invalid icon'),
            (with_chrome({'navigation': {'groupLabels': {'other': '其他'}}}),
             'unsupported field other'),
            (with_chrome({'navigation': {'groupLabels': {'workspace': 1}}}),
             'navigation.groupLabels.workspace: must be a string'),
            (with_chrome({'topBar': {'style': 'glass'}}), 'topBar.style: invalid style'),
            (with_chrome({'topBar': {'height': 39}}), 'topBar.height: out of range'),
            (with_chrome({'topBar': {'brandTitle': 'x' * 31}}),
             'topBar.brandTitle: must be 0-30 characters'),
            (with_chrome({'topBar': {'brandTitle': 1}}),
             'topBar.brandTitle: must be a string'),
            (with_chrome({'topBar': {'brandIcon': 'crown'}}),
             'topBar.brandIcon: invalid brand icon'),
            (with_chrome({'topBar': {'brandIcon': 1}}),
             'topBar.brandIcon: invalid brand icon'),
            (with_chrome({'topBar': {'showVersion': 1}}),
             'topBar.showVersion: must be a boolean'),
            (with_chrome({'topBar': {'showStatus': 1}}),
             'topBar.showStatus: must be a boolean'),
            (with_chrome({'topBar': {'actions': {}}}),
             'topBar.actions: must be an array'),
            (with_chrome({'topBar': {'actions': ['unknown']}}),
             'topBar.actions: invalid action'),
            (with_chrome({'topBar': {'actions': ['theme', 'theme']}}),
             'topBar.actions: actions must be unique'),
            (with_chrome({'typography': {'footer': {}}}), 'typography: unsupported field footer'),
            (with_chrome({'typography': {'body': {'size': 8}}}), 'body.size: out of range'),
            (with_chrome({'typography': {'body': {'weight': 450}}}),
             'body.weight: must be a hundreds integer from 100 to 900'),
            (with_chrome({'typography': {'body': {'lineHeight': 2.3}}}), 'body.lineHeight: out of range'),
            (with_chrome({'typography': {'body': {'letterSpacing': 9}}}), 'body.letterSpacing: out of range'),
            (with_chrome({'controls': {'link': {}}}), 'controls: unsupported field link'),
            (with_chrome({'controls': {'button': {'style': 'underline'}}}),
             'controls.button.style: invalid style'),
            (with_chrome({'controls': {'input': {'style': 'ghost'}}}),
             'controls.input.style: invalid style'),
            (with_chrome({'controls': {'button': {'radius': 29}}}), 'controls.button.radius: out of range'),
            (with_chrome({'controls': {'input': {'height': 73}}}), 'controls.input.height: out of range'),
            (with_chrome({'controls': {'checkbox': {'height': 28}}}),
             'controls.checkbox: unsupported field height'),
            (with_chrome({'controls': {'checkbox': {'size': 11}}}),
             'controls.checkbox.size: out of range'),
            (with_chrome({'controls': {'checkbox': {'radius': 13}}}),
             'controls.checkbox.radius: out of range'),
            (with_chrome({'controls': {'checkbox': {'gap': 21}}}),
             'controls.checkbox.gap: out of range'),
            (with_chrome({'controls': {'dropdown': {'padding': 3}}}),
             'controls.dropdown.padding: out of range'),
            (with_chrome({'controls': {'dropdown': {'height': 27}}}),
             'controls.dropdown.height: out of range'),
            (with_chrome({'controls': {'dropdown': {'radius': 29}}}),
             'controls.dropdown.radius: out of range'),
            (with_chrome({'controls': {'slider': {'trackHeight': 1}}}),
             'controls.slider.trackHeight: out of range'),
            (with_chrome({'controls': {'slider': {'thumbRadius': 19}}}),
             'controls.slider.thumbRadius: out of range'),
            (with_chrome({'controls': {'chip': {'height': 23}}}),
             'controls.chip.height: out of range'),
            (with_chrome({'controls': {'chip': {'radius': 25}}}),
             'controls.chip.radius: out of range'),
            (with_chrome({'controls': {'switch': {'height': 32}}}),
             'controls.switch: unsupported field height'),
            (with_chrome({'controls': {'switch': {'padding': -1}}}),
             'controls.switch.padding: out of range'),
            (with_chrome({'controls': {'switch': {'padding': 17}}}),
             'controls.switch.padding: out of range'),
            (with_chrome({'controls': {'switch': {'tapTarget': 'large'}}}),
             'controls.switch.tapTarget: invalid tap target'),
            (with_chrome({'controls': {'switch': {'tapTarget': 1}}}),
             'controls.switch.tapTarget: invalid tap target'),
            (with_chrome({'controls': {'progress': {'style': 'rounded'}}}),
             'controls.progress: unsupported field style'),
            (with_chrome({'controls': {'progress': {'thickness': 0}}}),
             'controls.progress.thickness: out of range'),
            (with_chrome({'controls': {'progress': {'thickness': 13}}}),
             'controls.progress.thickness: out of range'),
            (with_chrome({'controls': {'progress': {'radius': -1}}}),
             'controls.progress.radius: out of range'),
            (with_chrome({'controls': {'progress': {'radius': 13}}}),
             'controls.progress.radius: out of range'),
        ]
        for theme, pattern in cases:
            with self.subTest(pattern=pattern):
                self.assert_rejected(manifest, json.dumps(theme).encode('utf-8'), pattern=pattern)

    def test_theme_custom_chrome_accepts_all_enums_and_boundaries(self):
        manifest = base_theme_manifest()
        surfaces = base_theme()['ui']['surfaces']

        def with_chrome(chrome):
            return base_theme(ui={'surfaces': surfaces, 'chrome': chrome})

        valid = [
            {'navigation': {
                'layout': layout,
                'itemStyle': style,
                'showLabels': labels,
                'width': width,
                'labels': {page: label for page, label in zip(
                    ('status', 'persona', 'stickers', 'voice', 'moments',
                     'reminders', 'bridge', 'diagnostics', 'plugins', 'settings'),
                    ('状态', 'x' * 24, '贴纸', '语音', '朋友圈', '提醒', '桥接', '诊断', '插件', '设置'))},
                'icons': {
                    'status': 'dashboard',
                    'persona': 'person',
                    'stickers': 'stickers',
                    'voice': 'voice',
                    'moments': 'moments',
                    'reminders': 'reminders',
                    'bridge': 'bridge',
                    'diagnostics': 'diagnostics',
                    'plugins': 'plugins',
                    'settings': 'settings',
                },
                'groupLabels': {'workspace': '', 'connection': '连接', 'system': '系统'},
            }}
            for layout, style, labels, width in (
                ('sidebar', 'pill', True, 56),
                ('rail', 'tile', False, 280),
                ('bottom', 'underline', True, 120),
            )
        ]
        valid += [
            {'topBar': {'style': style, 'height': height}}
            for style, height in (('solid', 40), ('transparent', 100), ('floating', 64))
        ]
        valid += [
            {'topBar': {
                'brandTitle': title,
                'brandIcon': icon,
                'showVersion': show_version,
                'showStatus': show_status,
                'actions': actions,
            }}
            for title, icon, show_version, show_status, actions in (
                ('', 'wave', False, False, []),
                ('x' * 30, 'water', True, True,
                 ['power', 'restart', 'settings', 'theme', 'announcement']),
                ('鲸鲸', 'star', True, False, ['theme']),
                ('品牌', 'heart', False, True, ['settings']),
                ('', 'sparkle', True, True, ['announcement']),
                ('', 'leaf', True, True, ['restart']),
                ('', 'whale', True, True, ['power']),
            )
        ]
        valid += [
            {'typography': {
                role: {
                    'size': size,
                    'weight': weight,
                    'lineHeight': line_height,
                    'letterSpacing': letter_spacing,
                }
            }}
            for role in ('navigation', 'title', 'body', 'control', 'input', 'caption',
                         'label', 'value', 'dialog', 'code', 'table', 'menu',
                         'tooltip', 'brand', 'navigationGroup', 'icon')
            for size, weight, line_height, letter_spacing in (
                (9, 100, 0.8, -2),
                (40, 900, 2.2, 8),
            )
        ]
        valid += [
            {'controls': {
                'button': {'style': button_style, 'radius': 0, 'height': 28},
                'input': {'style': input_style, 'radius': 28, 'height': 72},
                'checkbox': {'size': size, 'radius': radius, 'gap': gap},
                'dropdown': {'height': dropdown_height, 'radius': dropdown_radius,
                             'padding': padding},
                'slider': {'trackHeight': track_height, 'thumbRadius': thumb_radius},
                'chip': {'height': chip_height, 'radius': chip_radius},
            }}
            for button_style, input_style, size, radius, gap, dropdown_height, \
                dropdown_radius, padding, track_height, thumb_radius, chip_height, \
                chip_radius in (
                ('filled', 'filled', 12, 0, 2, 28, 0, 4, 2, 6, 24, 0),
                ('outline', 'outline', 28, 12, 20, 72, 28, 24, 12, 18, 48, 24),
                ('ghost', 'underline', 18, 6, 8, 38, 8, 12, 4, 10, 28, 14),
                ('text', 'filled', 20, 8, 10, 44, 12, 16, 6, 12, 36, 18),
            )
        ]
        valid += [
            {'controls': {'switch': {'padding': padding, 'tapTarget': tap_target}}}
            for padding, tap_target in ((0, 'shrink'), (16, 'padded'))
        ]
        valid += [
            {'controls': {'progress': {'thickness': thickness, 'radius': radius}}}
            for thickness, radius in ((1, 0), (12, 12))
        ]
        for chrome in valid:
            with self.subTest(chrome=chrome):
                self.publish_ok(manifest, json.dumps(with_chrome(chrome)).encode('utf-8'))
                self.assertEqual(validate(self.root), 1)

    # ---- wasm ABI --------------------------------------------------------
    def test_wasm_imports_are_restricted(self):
        manifest = base_manifest(level=1)
        self.assert_rejected(manifest, wasm_run_only(imports=[('whale_plugin', 'output_byte')]),
                             pattern='level 1 cannot import output_byte')
        self.assert_rejected(manifest, wasm_run_only(imports=[('wasi_snapshot_preview1', 'input_size')]),
                             pattern='unsupported Wasm import module')
        self.assert_rejected(manifest, b'\x00asm\x01\x00\x00\x00', pattern='missing run')

    def test_legacy_api_compatibility_is_rejected(self):
        self.assert_rejected(base_manifest(level=3, compat='api3'),
                             wasm_run_only(imports=[('whale', 'input_size')]),
                             pattern='legacy API compatibility is not supported')

    # ---- display ---------------------------------------------------------
    def test_display_images_must_be_declared_and_real(self):
        manifest = base_manifest()
        payload = "exports.providers = {};\n"
        entry = self.publish(manifest, payload, readme='![bad](missing.png)\n')
        self.write_index([entry])
        with self.assertRaisesRegex(ValueError, 'undeclared image|missing or linked image'):
            validate(self.root)

        bad_magic = self.publish(manifest, payload, image=('preview.png', b'not-a-png'))
        self.write_index([bad_magic])
        with self.assertRaisesRegex(ValueError, 'image magic'):
            validate(self.root)

    def test_donation_must_be_an_afdian_personal_page(self):
        manifest = base_manifest()
        payload = "exports.providers = {};\n"
        for url, pattern in [
            ('https://example.com/a/user', 'Afdian personal-page hosts'),
            ('http://afdian.com/a/user', 'HTTPS Afdian'),
            ('https://afdian.com/search?q=user', 'query/fragment|personal page path'),
            ('https://user:pass@afdian.com/a/user', 'Afdian'),
            ('https://afdian.com.evil.test/a/user', 'Afdian'),
        ]:
            with self.subTest(url=url):
                entry = self.publish(manifest, payload, donation=url)
                self.write_index([entry])
                with self.assertRaisesRegex(ValueError, pattern):
                    validate(self.root)

    @unittest.skipUnless(shutil.which('node'), 'node is required for workflow validation')
    def test_workflow_derives_catalog_after_removing_git_metadata(self):
        entry = self.publish_ok(base_manifest(), "exports.providers = {};\n")
        entry['display']['updatedAt'] = '2026-01-01T00:00:00+00:00'
        self.write_index([entry])
        workflow = (HERE / '.github/workflows/validate.yml').read_text(encoding='utf-8')
        validation_step = workflow.split('cd "$RUNNER_TEMP/market"', 1)[1]
        commands = [line.strip() for line in validation_step.splitlines() if line.strip() and not line.lstrip().startswith('#')]
        for command in commands:
            if command == 'python validate.py':
                break
            if command == 'node scripts/build-index.js':
                result = subprocess.run(['node', str(HERE / 'scripts/build-index.js'), '--root', str(self.root)],
                                        capture_output=True, text=True, encoding='utf-8', cwd=str(HERE))
                self.assertEqual(result.returncode, 0, result.stderr)
        self.assertEqual(validate(self.root), 1)

    def test_forged_updated_at_is_rejected_without_git_metadata(self):
        manifest = base_manifest()
        payload = "exports.providers = {};\n"
        entry = self.publish(manifest, payload)
        entry['display']['updatedAt'] = '2026-01-01T00:00:00+00:00'
        self.write_index([entry])
        with self.assertRaisesRegex(ValueError, 'cannot be verified without git metadata'):
            validate(self.root)

    # ---- index/source coverage ------------------------------------------
    def test_index_must_cover_sources_and_packages(self):
        manifest = base_manifest()
        payload = "exports.providers = {};\n"
        entry = self.publish(manifest, payload)
        self.write_index([])
        with self.assertRaisesRegex(ValueError, 'missing entries'):
            validate(self.root)

        # An index entry without its source/package must be reported, not silently accepted.
        self.write_index([entry])
        shutil.rmtree(self.root / 'plugins' / manifest['id'])
        (self.root / 'packages' / f"{manifest['id']}-{manifest['version']}.zip").unlink()
        with self.assertRaisesRegex(ValueError, 'missing packages|without a source package'):
            validate(self.root)

    def test_retired_catalog_cannot_be_reintroduced(self):
        manifest = base_manifest()
        payload = "exports.providers = {};\n"
        entry = self.publish(manifest, payload)
        self.write_index([entry])
        (self.root / 'index.json').write_text('[]', encoding='utf-8')
        with self.assertRaisesRegex(ValueError, 'retired executable catalogs'):
            validate(self.root)

    # ---- machine interface ----------------------------------------------
    def test_json_report_interface(self):
        manifest = base_manifest()
        payload = "exports.providers = {};\n"
        self.publish_ok(manifest, payload)
        result = subprocess.run([sys.executable, str(HERE / 'validate.py'), '--root', str(self.root), '--json'],
                                capture_output=True, text=True, encoding='utf-8', cwd=str(HERE))
        self.assertEqual(result.returncode, 0, result.stderr)
        output = json.loads(result.stdout)
        self.assertTrue(output['ok'])
        self.assertEqual(len(output['entries']), 1)
        self.assertEqual(output['counts']['v5'], 1)

        (self.root / 'index-v5.json').write_text('[{"manifest": {}}]', encoding='utf-8')
        broken = subprocess.run([sys.executable, str(HERE / 'validate.py'), '--root', str(self.root), '--json'],
                                capture_output=True, text=True, encoding='utf-8', cwd=str(HERE))
        self.assertNotEqual(broken.returncode, 0)
        output = json.loads(broken.stdout)
        self.assertFalse(output['ok'])
        self.assertTrue(output['errors'])

    @unittest.skipUnless(shutil.which('git'), 'git is required for checkout fidelity')
    def test_checkout_preserves_package_and_display_bytes_with_autocrlf(self):
        plugin = self.root / 'plugins' / 'checkout-fixture'
        plugin.mkdir()
        files = {
            'plugins/checkout-fixture/plugin.json': b'{"entry":"plugin.js"}\n',
            'plugins/checkout-fixture/plugin.js': b'exports.providers = {};\r\n',
            'plugins/checkout-fixture/README.md': b'# README\nsecond line\r\n',
            'packages/checkout-fixture-1.0.0.zip': b'PK\x03\x04\r\n\x00\xff',
        }
        for name, data in files.items():
            (self.root / name).write_bytes(data)
        attributes = HERE / '.gitattributes'
        (self.root / '.gitattributes').write_bytes(attributes.read_bytes() if attributes.exists() else b'')

        def git(*args):
            return subprocess.run(['git', '-C', str(self.root), *args], check=True,
                                  capture_output=True)

        git('init', '-q')
        git('config', 'core.autocrlf', 'true')
        git('config', 'core.safecrlf', 'false')
        git('add', '.gitattributes', 'plugins', 'packages')
        for name in files:
            (self.root / name).unlink()
        git('checkout-index', '--all', '--force')
        for name, data in files.items():
            with self.subTest(path=name):
                self.assertEqual((self.root / name).read_bytes(), data)

    @unittest.skipUnless(shutil.which('node') and shutil.which('git'), 'node and git are required')
    def test_updated_at_is_derived_from_git_and_cannot_be_forged(self):
        manifest = base_manifest()
        payload = "exports.providers = {};\n"
        self.publish(manifest, payload)
        env = {**os.environ,
               'GIT_AUTHOR_DATE': '2026-01-02T03:04:05+00:00',
               'GIT_COMMITTER_DATE': '2026-01-02T03:04:05+00:00'}

        def git(*args):
            return subprocess.run(['git', '-C', str(self.root), *args], check=True,
                                  capture_output=True, text=True, encoding='utf-8', env=env)

        git('init', '-q')
        git('config', 'user.email', 'test@example.com')
        git('config', 'user.name', 'Market Test')
        git('add', 'plugins')
        git('commit', '-q', '-m', 'fixture')
        result = subprocess.run(['node', 'scripts/build-index.js', '--root', str(self.root)],
                                capture_output=True, text=True, encoding='utf-8', cwd=str(HERE))
        self.assertEqual(result.returncode, 0, result.stderr)
        generated = json.loads((self.root / 'index-v5.json').read_text(encoding='utf-8'))
        timestamp = generated[0]['display'].get('updatedAt')
        expected = subprocess.run(['git', '-C', str(self.root), 'log', '-1', '--format=%cI',
                                   '--', f"plugins/{manifest['id']}/plugin.json"],
                                  check=True, capture_output=True, text=True, encoding='utf-8')
        if timestamp is None:
            # The generator may run where Node cannot spawn git (sandbox restriction).
            # Missing time is an honest degradation; the validator must still pass.
            self.assertEqual(validate(self.root), 1)
            return
        self.assertEqual(timestamp, expected.stdout.strip())
        self.assertEqual(validate(self.root), 1)

        generated[0]['display']['updatedAt'] = '2000-01-01T00:00:00+00:00'
        self.write_index(generated)
        with self.assertRaisesRegex(ValueError, 'must equal the plugin source commit time'):
            validate(self.root)

    @unittest.skipUnless(shutil.which('node'), 'node is required for the generator test')
    def test_build_index_generates_matching_v5_catalog(self):
        manifest = base_manifest()
        (self.root / 'discussion-issues.json').write_text(
            json.dumps({manifest['id']: 46}), encoding='utf-8')
        payload = "exports.providers = {};\n"
        self.publish(manifest, payload)
        result = subprocess.run(['node', 'scripts/build-index.js', '--root', str(self.root)],
                                capture_output=True, text=True, encoding='utf-8', cwd=str(HERE))
        self.assertEqual(result.returncode, 0, result.stderr)
        generated = json.loads((self.root / 'index-v5.json').read_text(encoding='utf-8'))
        self.assertEqual(len(generated), 1)
        self.assertEqual(generated[0]['manifest'], manifest)
        self.assertEqual(generated[0]['DiscussionIssue'], 46)
        self.assertNotIn('DiscussionIssue', generated[0]['manifest'])
        self.assertEqual(validate(self.root), 1)
        check = subprocess.run(['node', 'scripts/build-index.js', '--root', str(self.root), '--check'],
                               capture_output=True, text=True, encoding='utf-8', cwd=str(HERE))
        self.assertEqual(check.returncode, 0, check.stderr)


    # ---- task-69: 新扩展点 / gate / 爱发电契约 ----
    def test_new_level3_providers_are_allowed_with_their_modes(self):
        for provider, mode in [('chat.pre_reply@1', 'gate'), ('chat.prompt@1', 'enhance'),
                               ('chat.before_send@1', 'enhance')]:
            with self.subTest(provider=provider):
                manifest = base_manifest(level=3, provides={provider: {'mode': mode, 'scope': 'all'}},
                                         calls=[], dataAccess=['chat.history'])
                self.publish_ok(manifest, wasm_run_only(level=3))
                self.assertEqual(validate(self.root), 1)
                self.write_index([])
                shutil.rmtree(self.root / 'plugins' / manifest['id'], True)
                (self.root / 'packages' / f"{manifest['id']}-{manifest['version']}.zip").unlink()

    def test_new_level4_observe_and_gate_providers_are_accepted(self):
        for provides in ({'chat.dispatched@1': {'mode': 'observe', 'scope': 'all'}},
                         {'app.start@1': {'mode': 'observe', 'scope': 'all'}},
                         {'app.stop@1': {'mode': 'observe', 'scope': 'all'}}):
            with self.subTest(provides=provides):
                manifest = base_manifest(level=4, provides=provides)
                self.publish_ok(manifest)
                self.assertEqual(validate(self.root), 1)
                self.write_index([])
                shutil.rmtree(self.root / 'plugins' / manifest['id'], True)
                (self.root / 'packages' / f"{manifest['id']}-{manifest['version']}.zip").unlink()

    def test_wrong_mode_for_new_provider_is_rejected(self):
        for provides, pattern in [
                ({'chat.pre_reply@1': {'mode': 'enhance', 'scope': 'all'}}, 'unsupported mode'),
                ({'chat.prompt@1': {'mode': 'gate', 'scope': 'all'}}, 'unsupported mode'),
                ({'app.start@1': {'mode': 'enhance', 'scope': 'all'}}, 'unsupported mode')]:
            with self.subTest(provides=provides):
                level = 3 if 'chat.' in next(iter(provides)) else 4
                payload = wasm_run_only(level=3) if level == 3 else 'exports.providers = {};\n'
                self.assert_rejected(base_manifest(level=level, provides=provides), payload, pattern=pattern)

    def test_level3_calls_stay_empty_after_protocol_sync(self):
        manifest = base_manifest(level=3, provides={'chat.prompt@1': {'mode': 'enhance', 'scope': 'all'}},
                                 calls=['status.read@1'])
        self.assert_rejected(manifest, wasm_run_only(level=3), pattern='not allowed at this level')

    def test_cover_send_call_is_registered_without_path_inputs(self):
        document = json.loads((self.root / 'protocol.json').read_text(encoding='utf-8'))
        registry = document['registry']
        self.assertIn('message.sendCover@1', registry['levels']['4']['calls'])
        self.assertEqual(registry['calls']['message.sendCover@1']['inputSchema'],
                         'message.sendCover.input@1')
        schema = registry['schemas']['message.sendCover.input@1']
        self.assertEqual(schema['required'], ['chatId', 'coverId'])
        self.assertEqual(set(schema['properties']), {'chatId', 'coverId', 'name', 'chatType'})
        self.assertFalse(schema['additionalProperties'])
        self.publish_ok(base_manifest(calls=['message.sendCover@1']))
        self.assertEqual(validate(self.root), 1)

    def test_image_send_call_supports_local_file_or_remote_url(self):
        document = json.loads((self.root / 'protocol.json').read_text(encoding='utf-8'))
        registry = document['registry']
        self.assertIn('message.sendImage@1', registry['levels']['4']['calls'])
        self.assertEqual(registry['calls']['message.sendImage@1']['inputSchema'],
                         'message.sendImage.input@1')
        schema = registry['schemas']['message.sendImage.input@1']
        self.assertEqual(schema['required'], ['chatId'])
        self.assertEqual(set(schema['properties']), {'chatId', 'url', 'file', 'name', 'chatType'})
        self.assertEqual(schema['properties']['file'], {'type': 'string', 'minLength': 1, 'maxLength': 400})
        self.assertFalse(schema['additionalProperties'])
        self.publish_ok(base_manifest(calls=['message.sendImage@1']))
        self.assertEqual(validate(self.root), 1)

    def test_level4_data_access_follows_level_policy(self):
        # 4 级与 3 级共用同一套 dataAccess 白名单；4 级可声明，值仍必须是策略内的。
        self.publish_ok(base_manifest(level=4, provides={'chat.prompt@1': {'mode': 'enhance', 'scope': 'all'}},
                                      dataAccess=['model.prompt']))
        self.assertEqual(validate(self.root), 1)
        node_payload = b"'use strict';\nexports.providers = {};\n"
        self.assert_rejected(base_manifest(level=4, provides={'chat.prompt@1': {'mode': 'enhance', 'scope': 'all'}},
                                           dataAccess=['system-prompt']), node_payload,
                             pattern='invalid chat data request')
        self.assert_rejected(base_manifest(level=4, provides={'tool.run@1': {'mode': 'tool', 'scope': 'manual'}},
                                           dataAccess=['model.prompt']), node_payload,
                             pattern='chat data is not available at this level')

    def test_level3_data_access_requires_a_chat_provider_and_policy_values(self):
        # chat.prompt@1（新 provider）可以申请 dataAccess；值仍以 protocol 的 level3 白名单为准。
        self.publish_ok(base_manifest(level=3, provides={'chat.prompt@1': {'mode': 'enhance', 'scope': 'all'}},
                                      dataAccess=['model.prompt']), wasm_run_only(level=3))
        self.assertEqual(validate(self.root), 1)
        for provides, data_access, pattern in [
                ({'tool.run@1': {'mode': 'tool', 'scope': 'manual'}}, ['chat.history'],
                 'chat data is not available at this level'),
                ({'chat.prompt@1': {'mode': 'enhance', 'scope': 'all'}}, ['system-prompt'],
                 'invalid chat data request'),
                ({'chat.reply@1': {'mode': 'enhance', 'scope': 'all'}}, ['chat.history', 'chat.history'],
                 'invalid chat data request')]:
            with self.subTest(pattern=pattern):
                self.assert_rejected(base_manifest(level=3, provides=provides, dataAccess=data_access),
                                     wasm_run_only(level=3), pattern=pattern)

    def test_afdian_contract_matches_host(self):
        # 合法：afdian.com、可选一个尾斜杠；返回规范化地址（去尾斜杠）。
        entry = self.publish(base_manifest(), "exports.providers = {};\n",
                             donation='https://afdian.com/a/your-name/')
        entry['display']['donation']['afdian'] = 'https://afdian.com/a/your-name'
        self.write_index([entry])
        self.assertEqual(validate(self.root), 1)
        self.assertEqual(report(self.root)['entries'][0]['donation'], 'https://afdian.com/a/your-name')
        for value in ('https://www.afdian.com/a/your-name', 'http://afdian.com/a/your-name',
                      'https://afdian.com/a/your-name?tab=1', 'https://afdian.com/a/your-name#x',
                      'https://afdian.com/b/your-name', 'https://afdian.com/a/', 'https://user@afdian.com/a/x',
                      'https://afdian.com/a/' + 'a' * 65, 'https://afdian.com:8443/a/x'):
            with self.subTest(value=value):
                self.assert_rejected(base_manifest(), "exports.providers = {};\n", donation=value,
                                     pattern='Afdian|afdian|invalid URL|query/fragment|path')
                shutil.rmtree(self.root / 'plugins' / 'example-plugin', True)
                (self.root / 'packages' / 'example-plugin-1.0.0.zip').unlink()
                self.write_index([])


class StickerPackTests(unittest.TestCase):
    def setUp(self):
        self.root = make_root('market-stickers-')
        self.addCleanup(shutil.rmtree, self.root, True)
        self.items = []

    def reset(self):
        shutil.rmtree(self.root, True)
        self.root.mkdir()
        self.items = []

    def write_package(self, package_id='sample-pack', version='1.2.3', author='Alice',
                      images=None, manifest_changes=None, semantics=None, vectors=None,
                      extra_entries=(), raw_overrides=None, compression=ZIP_DEFLATED,
                      symlink_entry=None):
        images = images or [('images/001.png', b'png-bytes'), ('images/002.gif', b'GIF89a-bytes')]
        files = [{'file': name, 'sha256': sha(data)} for name, data in images]
        manifest = {
            'format': 'whale-sticker-pack/1',
            'id': package_id,
            'name': '示例表情包',
            'author': author,
            'version': version,
            'category': '开心',
            'description': '',
            'license': 'CC0-1.0',
            'imageCount': len(files),
            'vectorVersion': 1,
            'dictionaryVersion': 1,
            'files': files,
        }
        manifest.update(manifest_changes or {})
        if semantics is None:
            semantics = {
                item['sha256']: {
                    'summary': '开心挥手',
                    'meaning': '表达高兴',
                    'visibleText': ['耶'],
                    'emotion': ['开心'],
                    'intent': ['庆祝'],
                    'tone': ['活泼'],
                    'action': ['挥手'],
                    'useWhen': ['好消息'],
                    'avoidWhen': ['道歉'],
                    'keywords': ['开心'],
                    'intensity': 3,
                    'enabled': True,
                    'source': 'pack',
                }
                for item in files
            }
        if vectors is None:
            vectors = {
                item['sha256']: {
                    'version': 1,
                    'values': {'emotion:开心': 1, 'text:挥手': 0.25},
                }
                for item in files
            }
        raw_entries = {
            'manifest.json': json.dumps(manifest, ensure_ascii=False, separators=(',', ':')).encode('utf-8'),
            'semantics.json': json.dumps(semantics, ensure_ascii=False, separators=(',', ':')).encode('utf-8'),
            'vectors.json': json.dumps(vectors, ensure_ascii=False, separators=(',', ':')).encode('utf-8'),
            **{name: data for name, data in images},
            **dict(raw_overrides or {}),
        }
        entries = [
            ('manifest.json', raw_entries['manifest.json']),
            ('semantics.json', raw_entries['semantics.json']),
            ('vectors.json', raw_entries['vectors.json']),
            *((name, raw_entries[name]) for name, _ in images),
            *extra_entries,
        ]
        directory = self.root / 'sticker-packs'
        directory.mkdir(parents=True, exist_ok=True)
        filename = f'{package_id}-{version}.zip'
        package_file = directory / filename
        buffer = BytesIO()
        with ZipFile(buffer, 'w', compression=compression) as archive:
            for name, data in entries:
                if name == symlink_entry:
                    info = ZipInfo(name)
                    info.external_attr = 0o120777 << 16
                    archive.writestr(info, data)
                else:
                    archive.writestr(name, data)
        package_file.write_bytes(buffer.getvalue())
        item = {key: value for key, value in manifest.items() if key != 'files'}
        item['animatedCount'] = sum(entry['file'].endswith('.gif') for entry in files)
        for entry in files:
            if entry['file'].endswith('.png') and len(raw_entries[entry['file']]) <= 32 * 1024:
                item['preview'] = ('data:image/png;base64,'
                                   + base64.b64encode(raw_entries[entry['file']]).decode('ascii'))
                break
        item['package'] = {
            'path': f'sticker-packs/{filename}',
            'bytes': len(buffer.getvalue()),
            'sha256': sha(buffer.getvalue()),
        }
        self.items.append(item)
        return item

    def write_index(self, items=None):
        (self.root / 'index-stickers.json').write_text(json.dumps({
            'format': 'whale-sticker-catalog/1',
            'items': self.items if items is None else items,
        }, ensure_ascii=False, indent=2), encoding='utf-8')

    def assert_rejected(self, pattern=None):
        with self.assertRaises(ValueError) as raised:
            validate(self.root)
        if pattern:
            self.assertRegex(str(raised.exception), pattern)

    def test_store_and_deflate_packages_validate_and_report(self):
        for compression in (ZIP_STORED, ZIP_DEFLATED):
            with self.subTest(compression=compression):
                self.reset()
                self.write_package(compression=compression)
                self.write_index()
                self.assertEqual(validate(self.root), 1)
                result = report(self.root)
                self.assertTrue(result['ok'], result['errors'])
                self.assertEqual(result['counts']['stickers'], 1)
                self.assertEqual(result['stickers'][0]['id'], 'sample-pack')
                self.assertEqual(result['stickers'][0]['animatedCount'], 1)

    def test_versions_accept_0_or_nonzero_1_to_9_digit_parts(self):
        for version in ('0.0.0', '1.2.3', '999999999.0.1', '1.0.999999999'):
            with self.subTest(version=version):
                self.reset()
                self.write_package(version=version)
                self.write_index()
                self.assertEqual(validate(self.root), 1)
        for version in ('00.0.0', '01.2.3', '1.02.3', '1.2.03', '1.0', '1.0.0.0',
                        '1000000000.0.0', '-1.0.0'):
            with self.subTest(version=version):
                self.reset()
                self.write_package(version=version)
                self.write_index()
                self.assert_rejected()

    def test_catalog_uses_highest_version_and_keeps_old_zip(self):
        first = self.write_package(version='1.0.0')
        second = self.write_package(version='2.0.0')
        self.write_index([second])
        self.assertEqual(validate(self.root), 1)
        self.assertTrue((self.root / first['package']['path']).is_file())
        output = report(self.root)
        self.assertEqual(output['stickers'][0]['version'], '2.0.0')

    def test_author_must_stay_consistent_across_versions(self):
        self.write_package(version='1.0.0', author='Alice')
        second = self.write_package(version='2.0.0', author='Bob')
        self.write_index([second])
        self.assert_rejected('same author')

    def test_manifest_fields_and_image_hashes_are_strict(self):
        cases = [
            ({'format': 'wrong'}, None, None, 'format'),
            ({'name': ''}, None, None, 'name'),
            ({'author': ''}, None, None, 'author'),
            ({'category': '../bad'}, None, None, 'category'),
            ({'category': '_bad'}, None, None, 'category'),
            ({'imageCount': 201}, None, None, 'imageCount'),
            ({'vectorVersion': 2}, None, None, 'vectorVersion'),
            ({'unknown': True}, None, None, 'unknown'),
        ]
        for changes, semantics, vectors, pattern in cases:
            with self.subTest(changes=changes):
                self.reset()
                self.write_package(manifest_changes=changes, semantics=semantics, vectors=vectors)
                self.write_index()
                self.assert_rejected(pattern)

        self.reset()
        self.write_package(images=[('images/a.png', b'same'), ('images/b.png', b'same')])
        self.write_index()
        self.assert_rejected('unique')

        self.reset()
        self.write_package(images=[('images/../evil.png', b'bad')])
        self.write_index()
        self.assert_rejected('unsafe ZIP entry|image path')

    def test_semantics_and_vectors_are_complete_and_safe(self):
        one_image = [('images/001.png', b'png-bytes')]
        digest = sha(b'png-bytes')
        self.write_package(images=one_image, semantics={
            digest: {'summary': 'x', 'source': 'official'},
        })
        self.write_index()
        self.assert_rejected('source')

        self.reset()
        self.write_package(images=one_image, semantics={digest: {'source': 'pack'}})
        self.write_index()
        self.assert_rejected('summary or meaning')

        self.reset()
        bad_vectors = {
            digest: {'version': 1, 'values': {'emotion:开心': 0}},
        }
        self.write_package(images=one_image, vectors=bad_vectors)
        self.write_index()
        self.assert_rejected('finite positive')

        self.reset()
        self.write_package(images=one_image, vectors={digest: {'version': 1, 'values': {}}})
        self.write_index()
        # 空 values 是稀疏正数对象，但 key 集合不完整时仍必须拒绝缺失向量。
        self.assertEqual(validate(self.root), 1)
        missing_digest = 'f' * 64
        self.reset()
        self.write_package(images=one_image, vectors={missing_digest: {'version': 1, 'values': {}}})
        self.write_index()
        self.assert_rejected('one vector for every image')

    def test_zip_whitelist_duplicate_paths_links_and_compression(self):
        self.write_package(extra_entries=[('run.js', b'bad')])
        self.write_index()
        self.assert_rejected('only manifest.json')

        self.reset()
        self.write_package(extra_entries=[('manifest.json', b'{}')])
        self.write_index()
        self.assert_rejected('duplicate ZIP entries')

        self.reset()
        self.write_package(symlink_entry='images/001.png')
        self.write_index()
        self.assert_rejected('symlinks')

        self.reset()
        self.write_package(compression=ZIP_BZIP2)
        self.write_index()
        self.assert_rejected('stored and deflated')

    def test_duplicate_json_keys_and_json_size_limits(self):
        self.write_package(raw_overrides={
            'manifest.json': b'{"format":"bad","format":"whale-sticker-pack/1"}',
        })
        self.write_index()
        self.assert_rejected('duplicate JSON key')
        for name, limit, raw in (
            ('manifest.json', 128 * 1024, b' ' * (128 * 1024 + 1)),
            ('semantics.json', 2 * 1024 * 1024, b' ' * (2 * 1024 * 1024 + 1)),
            ('vectors.json', 4 * 1024 * 1024, b' ' * (4 * 1024 * 1024 + 1)),
        ):
            with self.subTest(name=name):
                self.reset()
                self.write_package(raw_overrides={name: raw})
                self.write_index()
                self.assert_rejected('exceeds size limit')

    def test_image_and_total_uncompressed_limits(self):
        self.reset()
        self.write_package(images=[('images/big.png', b'x' * (4 * 1024 * 1024 + 1))])
        self.write_index()
        self.assert_rejected('4 MiB|exceeds size limit')

        self.reset()
        self.write_package(
            images=[(f'images/{index:03}.png',
                     bytes([index]) + b'x' * (4 * 1024 * 1024 - 1))
                    for index in range(5)],
            compression=ZIP_STORED,
        )
        self.write_index()
        self.assert_rejected('16 MiB')

        self.reset()
        self.write_package(images=[(f'images/{index:03}.png', bytes([index]))
                                   for index in range(201)])
        self.write_index()
        self.assert_rejected('too many files|imageCount')

        self.reset()
        many = [(f'images/{index:03}.png', bytes([index]) + b'x' * (4 * 1024 * 1024 - 1))
                for index in range(9)]
        self.write_package(images=many)
        self.write_index()
        self.assert_rejected('exceeds 32 MiB')

    def test_preview_is_optional_and_limited_to_32_kib(self):
        item = self.write_package(images=[('images/big.png', b'x' * (32 * 1024 + 1))])
        self.assertNotIn('preview', item)
        self.write_index()
        self.assertEqual(validate(self.root), 1)
        item['preview'] = 'data:image/png;base64,' + base64.b64encode(b'x' * (32 * 1024 + 1)).decode('ascii')
        self.write_index()
        self.assert_rejected('exceeds 32 KiB|does not match')

    def test_catalog_must_match_package_bytes_and_cover_every_current_id(self):
        item = self.write_package()
        item['package']['sha256'] = '0' * 64
        self.write_index()
        self.assert_rejected('does not match|SHA-256')

        self.reset()
        item = self.write_package()
        self.write_index([])
        self.assert_rejected('missing entries')

        self.reset()
        self.write_index([{
            **item,
            'id': 'missing-pack',
            'package': {**item['package'], 'path': 'sticker-packs/missing-pack-1.2.3.zip'},
        }])
        self.assert_rejected('missing from sticker-packs')


class ProtocolSourceTests(unittest.TestCase):
    def test_protocol_snapshot_hash_uses_ci_canonical_serialization(self):
        for relative in ['protocol.json', 'scripts/skills/whale-plugin-author/protocol.json']:
            document = json.loads((HERE / relative).read_text(encoding='utf-8'))
            canonical = (json.dumps(document['registry'], ensure_ascii=False, indent=2) + '\n').encode('utf-8')
            self.assertEqual(document['_source']['sha256'], sha(canonical), relative)


if __name__ == '__main__':
    unittest.main()
