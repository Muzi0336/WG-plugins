"""Validate whale-plugin/1, sticker packs and standalone persona catalogs.

Legacy executable catalogs are frozen.
Only reads package bytes and JSON; never executes plugin code.

Stable CLI:
    python validate.py            # exit 0/1, human summary
    python validate.py --json     # machine report on stdout (for market security CI)
"""
import base64
import binascii
import hashlib
import json
import math
import posixpath
import re
import stat
import subprocess
from io import BytesIO
from pathlib import Path
from urllib.parse import unquote, urlsplit
from urllib.request import HTTPRedirectHandler, build_opener
from zipfile import BadZipFile, ZipFile

ROOT = Path(__file__).resolve().parent
PREFIX = 'https://raw.githubusercontent.com/Muzi0336/WG-plugins/main/packages/'
HOSTS = {'raw.githubusercontent.com', 'github.com', 'release-assets.githubusercontent.com',
         'objects.githubusercontent.com'}
# Used only by the historical security-audit reader; validate() rejects these market catalogs.
CATALOGS = {'index.json': 1, 'index-v2.json': 2, 'index-v3.json': 3, 'index-v4.json': 4}
CATALOG_ONLY = {'Download', 'Sha256', 'DiscussionIssue'}
MESSAGE_HOOKS = ('chat.received', 'chat.pre_reply', 'chat.prompt', 'chat.generate',
                 'chat.reply', 'chat.before_send', 'chat.dispatched')
MESSAGE_PERMISSIONS = ('chat.history', 'model.prompt')
VERSION = re.compile(r'\d+\.\d+\.\d+(\.\d+)?', re.ASCII)
LIMIT = 1024 * 1024
NATIVE_LIMIT = 16 * 1024 * 1024
NATIVE_HOOKS = (*MESSAGE_HOOKS, 'chat.search', 'chat.search_result', 'app.start', 'app.stop', 'timer.tick', 'tool.run')

# whale-plugin/1 (index-v5) constants. Authority for levels/capabilities/schemas is protocol.json.
V5_INDEX = 'index-v5.json'
V5_DISPLAY = 'market.json'
# 独立作者工具把同一份分类表放在校验器旁边。
MARKET_CATEGORY_FILE = ROOT / 'scripts' / 'market-categories.json'
if not MARKET_CATEGORY_FILE.is_file():
    MARKET_CATEGORY_FILE = ROOT / 'market-categories.json'
MARKET_CATEGORIES = json.loads(MARKET_CATEGORY_FILE.read_text(encoding='utf-8'))
V5_INDEX_LIMIT = 256 * 1024
V5_PROTOCOL = 'protocol.json'
README_LIMIT = 64 * 1024
DISPLAY_LIMIT = 64 * 1024
MAX_IMAGES = 8
IMAGE_LIMIT = 2 * 1024 * 1024
IMAGE_MEDIA = {'.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.gif': 'image/gif'}
IMAGE_MAGIC = {
    'image/png': b'\x89PNG\r\n\x1a\n',
    'image/jpeg': b'\xff\xd8\xff',
    'image/gif': b'GIF87a',
}
THEME_TOP = {'schema', 'id', 'name', 'author', 'version', 'colors', 'font', 'metrics', 'dialog', 'background', 'ui', 'type', 'compatibility', 'permissions', 'settings', 'preview'}
THEME_COLORS = ('accent', 'background', 'surface', 'text', 'muted', 'border', 'field')
THEME_FONTS = ('Microsoft YaHei UI', 'Microsoft YaHei', 'Segoe UI', 'SimSun')
THEME_FONT_KEYS = {'family', 'scale'}
THEME_METRIC_KEYS = {'corner', 'spacing'}
LEGACY_DIALOG_KEYS = {'surface', 'border', 'corner'}
THEME_LIMIT = 64 * 1024
THEME_SCALE = (0.85, 1.15)
THEME_CORNER = (0, 24)
THEME_NAVIGATION_PAGES = {
    'status', 'persona', 'stickers', 'voice', 'moments',
    'reminders', 'bridge', 'diagnostics', 'plugins', 'settings',
}
THEME_NAVIGATION_ICONS = {
    'dashboard', 'person', 'stickers', 'voice', 'moments',
    'reminders', 'bridge', 'diagnostics', 'plugins', 'settings',
}
THEME_NAVIGATION_GROUPS = {'workspace', 'connection', 'system'}
THEME_BRAND_ICONS = {'wave', 'water', 'star', 'heart', 'sparkle', 'leaf', 'whale'}
THEME_TOP_BAR_ACTIONS = {'announcement', 'theme', 'settings', 'restart', 'power'}
THEME_TYPOGRAPHY_ROLES = {
    'navigation', 'title', 'body', 'control', 'input', 'caption', 'label',
    'value', 'dialog', 'code', 'table', 'menu', 'tooltip', 'brand',
    'navigationGroup', 'icon',
}
# 与宿主 launcher/PluginMarket.cs::AfdianPersonalPage 一致：只认 afdian.com。
AFDIAN_HOSTS = {'afdian.com'}
HEX_COLOR = re.compile(r'#(?:[0-9a-fA-F]{6}|[0-9a-fA-F]{8})\Z')
ISO_TIME = re.compile(r'\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:[+-]\d{2}:\d{2}|Z)\Z')
V5_ENTRY_KEYS = {'manifest', 'manifestSha256', 'package', 'display'}
V5_PACKAGE_KEYS = {'path', 'download', 'sha256', 'bytes'}
V5_DISPLAY_KEYS = {'readme', 'images', 'updatedAt', 'donation'}
STICKER_INDEX = 'index-stickers.json'
STICKER_DIR = 'sticker-packs'
STICKER_PACK_FORMAT = 'whale-sticker-pack/1'
STICKER_CATALOG_FORMAT = 'whale-sticker-catalog/1'
STICKER_MAX_PACKAGE = 16 * 1024 * 1024
STICKER_MAX_UNCOMPRESSED = 32 * 1024 * 1024
STICKER_MAX_IMAGES = 200
STICKER_MAX_IMAGE_BYTES = 4 * 1024 * 1024
STICKER_MAX_MANIFEST_BYTES = 128 * 1024
STICKER_MAX_SEMANTICS_BYTES = 2 * 1024 * 1024
STICKER_MAX_VECTORS_BYTES = 4 * 1024 * 1024
STICKER_MAX_PREVIEW_BYTES = 32 * 1024
STICKER_INDEX_LIMIT = 8 * 1024 * 1024
STICKER_ID = re.compile(r'[a-z][a-z0-9-]{0,47}\Z', re.ASCII)
STICKER_VERSION = re.compile(
    r'(?:0|[1-9]\d{0,8})\.(?:0|[1-9]\d{0,8})\.(?:0|[1-9]\d{0,8})\Z', re.ASCII)
STICKER_PACKAGE_NAME = re.compile(
    r'([a-z][a-z0-9-]{0,47})-'
    r'((?:0|[1-9]\d{0,8})\.(?:0|[1-9]\d{0,8})\.(?:0|[1-9]\d{0,8}))\.zip\Z',
    re.ASCII,
)
STICKER_IMAGE_NAME = re.compile(r'images/[A-Za-z0-9_-]{1,64}\.(?:png|jpg|gif|webp)\Z', re.ASCII)
STICKER_SHA256 = re.compile(r'[a-f0-9]{64}\Z', re.ASCII)
STICKER_UNSAFE_TEXT = re.compile(r'[\x00-\x1f\x7f\u2028\u2029\u202a-\u202e\u2066-\u2069]')
STICKER_CATEGORY = re.compile(r'[^\W_](?:[\w -]){0,19}\Z', re.UNICODE)
STICKER_MANIFEST_KEYS = {
    'format', 'id', 'name', 'author', 'version', 'category', 'description', 'license',
    'imageCount', 'vectorVersion', 'dictionaryVersion', 'files',
}
STICKER_FILE_KEYS = {'file', 'sha256'}
STICKER_SEMANTICS_KEYS = {
    'summary', 'meaning', 'visibleText', 'emotion', 'intent', 'tone', 'action',
    'useWhen', 'avoidWhen', 'keywords', 'intensity', 'enabled', 'source',
}
STICKER_TERM_FIELDS = (
    'visibleText', 'emotion', 'intent', 'tone', 'action', 'useWhen', 'avoidWhen', 'keywords',
)
STICKER_CORE_FILES = {'manifest.json', 'semantics.json', 'vectors.json'}
STICKER_CATALOG_PACKAGE_KEYS = {'path', 'bytes', 'sha256'}
PROVENANCE_KEYS = {'publisher', 'source'}
SOURCE_REPOSITORY = re.compile(
    r'[A-Za-z0-9][A-Za-z0-9-]{0,38}/(?!\.{1,2}$)[A-Za-z0-9_.-]{1,100}', re.ASCII)
RESERVED_IDS = {'con', 'prn', 'aux', 'nul', 'com1', 'com2', 'com3', 'com4',
                'com5', 'com6', 'com7', 'com8', 'com9', 'lpt1', 'lpt2', 'lpt3',
                'lpt4', 'lpt5', 'lpt6', 'lpt7', 'lpt8', 'lpt9'}
PROTOCOL_CACHE = {}


def check(condition, message):
    if not condition:
        raise ValueError(message)


def first(values):
    """Bounded sample for error messages; avoids indexing an empty set."""
    ordered = sorted(values)
    return ordered[0] if ordered else ''


def sha256(data):
    return hashlib.sha256(data).hexdigest()


def _reject_duplicate_keys(pairs):
    result = {}
    for key, value in pairs:
        if key in result:
            raise ValueError('duplicate JSON key')
        result[key] = value
    return result


def _reject_constant(text):
    raise ValueError(f'non-finite JSON number {text}')


def strict_loads(raw, where):
    """Strict UTF-8 JSON: no BOM, no duplicate keys, no NaN/Infinity."""
    try:
        text = raw.decode('utf-8')
    except UnicodeDecodeError as error:
        raise ValueError(f'{where}: invalid UTF-8 ({error})') from error
    if text.startswith('\ufeff'):
        raise ValueError(f'{where}: UTF-8 BOM is not allowed')
    try:
        return json.loads(text, object_pairs_hook=_reject_duplicate_keys,
                          parse_constant=_reject_constant)
    except ValueError as error:
        raise ValueError(f'{where}: invalid JSON ({error})') from error


def read_json(path):
    return strict_loads(Path(path).read_bytes(), str(path))


def protocol(root=ROOT):
    """Load the copied host registry from the validated root; one cache per root."""
    key = Path(root).resolve()
    if key not in PROTOCOL_CACHE:
        data = read_json(key / V5_PROTOCOL)
        check(isinstance(data, dict) and isinstance(data.get('registry'), dict),
              f'{V5_PROTOCOL}: missing registry')
        registry = data['registry']
        check(registry.get('format') == 'whale-plugin/1', f'{V5_PROTOCOL}: unsupported format')
        PROTOCOL_CACHE[key] = registry
    return PROTOCOL_CACHE[key]


# ---------------------------------------------------------------------------
# Legacy Api 1-4 catalogs (behaviour kept from the previous market)
# ---------------------------------------------------------------------------

def download_url(url):
    target = urlsplit(url)
    check(target.scheme == 'https' and target.hostname in HOSTS
          and target.port in (None, 443) and target.username is None,
          'Download and its redirects must use supported GitHub HTTPS hosts')


class GitHubRedirects(HTTPRedirectHandler):
    def redirect_request(self, req, fp, code, msg, headers, newurl):
        download_url(newurl)
        return super().redirect_request(req, fp, code, msg, headers, newurl)


def package_bytes(root, entry):
    url = entry['Download']
    download_url(url)
    if url.startswith(PREFIX):
        name = f'{entry["Id"]}-{entry["Version"]}.zip'
        check(url == PREFIX + name, f'repository ZIP must be named {name}')
        with (root / 'packages' / name).open('rb') as file:
            return file.read((NATIVE_LIMIT if entry.get('Api') == 4 else LIMIT) + 1)
    with build_opener(GitHubRedirects()).open(url, timeout=20) as response:
        return response.read((NATIVE_LIMIT if entry.get('Api') == 4 else LIMIT) + 1)


def check_provenance(root, entry, package_data, manifest_bytes):
    """Bind a legacy Api 3/4 provenance file to this exact package and plugin path."""
    plugin_id = entry['Id']
    version = entry['Version']
    file = Path(root) / 'provenance' / f'{plugin_id}-{version}.json'
    check(file.is_file() and not file.is_symlink() and not file.parent.is_symlink()
          and file.stat().st_size <= 8192, 'Api 3/4 requires provenance')
    proof = strict_loads(file.read_bytes(), f'provenance/{file.name}')
    check(isinstance(proof, dict) and set(proof) == PROVENANCE_KEYS,
          'invalid provenance fields')
    publisher = proof['publisher']
    source = proof['source']
    check(isinstance(publisher, dict) and set(publisher) == {'login', 'id'}
          and isinstance(publisher['login'], str)
          and re.fullmatch(r'[A-Za-z0-9][A-Za-z0-9-]{0,38}', publisher['login'])
          and type(publisher['id']) is int and publisher['id'] > 0,
          'invalid publisher identity')
    check(isinstance(source, dict) and set(source) == {'repository', 'commit', 'path'}
          and isinstance(source['repository'], str)
          and SOURCE_REPOSITORY.fullmatch(source['repository'])
          and isinstance(source['commit'], str) and re.fullmatch(r'[a-f0-9]{40}', source['commit']),
          'invalid source identity')
    expected_sources = {f'plugins/{plugin_id}', plugin_id}
    check(source['path'] in expected_sources,
          f'source.path must bind to plugins/{plugin_id} or {plugin_id}')
    expected_package = f'packages/{plugin_id}-{version}.zip'
    manifest_sha = sha256(manifest_bytes)
    return {
        'publisher': publisher,
        'source': source,
        'packagePath': expected_package,
        'packageSha256': sha256(package_data),
        'manifestSha256': manifest_sha,
    }


def check_capabilities(entry, api, persona=False):
    """按目录校验 Api / Kind / HostAction（Api 3 还校验 Hooks 与 Permissions）。"""
    check(type(entry['Api']) is int and entry['Api'] == api, 'invalid Api for this catalog')
    if persona:
        check(api == 1 and entry.get('Kind') == 'persona'
              and entry.get('HostAction') is None
              and not entry.get('Hooks') and not entry.get('Permissions'),
              'persona packages cannot declare executable capabilities')
    elif api == 4:
        check(entry.get('Kind') in ('message', 'tool') and entry.get('HostAction') is None, 'invalid native plugin kind/action')
        hooks = entry.get('Hooks')
        check(isinstance(hooks, list) and 1 <= len(hooks) <= len(NATIVE_HOOKS)
              and all(isinstance(hook, str) and hook in NATIVE_HOOKS for hook in hooks)
              and len(set(hooks)) == len(hooks), 'invalid native Hooks')
        check(entry.get('Permissions') == ['system.full'], 'Api 4 requires explicit system.full permission')
        check(VERSION.fullmatch(entry['MinAppVersion']) and tuple(map(int, entry['MinAppVersion'].split('.'))) >= (4, 1, 2),
              'Api 4 requires MinAppVersion >= 4.1.2')
        check(type(entry.get('ExecutionTimeoutMs', 30000)) is int and 100 <= entry.get('ExecutionTimeoutMs', 30000) <= 120000,
              'invalid execution timeout')
        check(type(entry.get('IntervalSeconds', 60)) is int and 1 <= entry.get('IntervalSeconds', 60) <= 86400,
              'invalid timer interval')
    elif api == 3:
        check(entry.get('Kind') == 'message', 'invalid Kind for this catalog')
        check(entry.get('HostAction') is None, 'invalid HostAction for this catalog')
        hooks = entry.get('Hooks')
        check(isinstance(hooks, list) and 1 <= len(hooks) <= 7
              and len(set(hooks)) == len(hooks)
              and all(hook in MESSAGE_HOOKS for hook in hooks), 'invalid Hooks')
        permissions = entry.get('Permissions')
        check(isinstance(permissions, list) and len(permissions) <= 2
              and len(set(permissions)) == len(permissions)
              and all(permission in MESSAGE_PERMISSIONS for permission in permissions),
              'invalid Permissions')
        check(tuple(map(int, entry['MinAppVersion'].split('.'))) >= (4, 1, 0),
              'Api 3 requires MinAppVersion >= 4.1.0')
    else:
        check(entry.get('Kind', 'tool') == 'tool'
              and entry.get('HostAction') in ((None,) if api == 1 else (None, 'chat.summary')),
              'invalid Api, Kind or HostAction for this catalog')


def check_entry(root, entry, api, seen, persona=False):
    plugin_id = entry['Id']
    check(re.fullmatch(r'[a-z][a-z0-9-]{0,47}', plugin_id)
          and not re.fullmatch(r'con|prn|aux|nul|com[1-9]|lpt[1-9]', plugin_id), 'invalid Id')
    check_capabilities(entry, api, persona)
    for field in (('Name', 'Author') if persona else ('Name', 'Author', 'ResultLabel')):
        check(isinstance(entry.get(field), str) and 0 < len(entry[field].strip()) <= 80,
              f'invalid {field}')
    check(isinstance(entry.get('Description'), str) and len(entry['Description']) <= 600,
          'invalid Description')
    for field in ('Version', 'MinAppVersion'):
        check(VERSION.fullmatch(entry[field]), f'invalid {field}')
    maximum = entry.get('MaxAppVersion')
    if maximum:
        check(VERSION.fullmatch(maximum)
              and tuple(map(int, maximum.split('.'))) >= tuple(map(int, entry['MinAppVersion'].split('.'))),
              'invalid MaxAppVersion')
    issue = entry.get('DiscussionIssue', 0)
    check(type(issue) is int and issue >= 0, 'invalid DiscussionIssue')
    key = (plugin_id, tuple(map(int, entry['Version'].split('.'))))
    check(key not in seen, 'duplicate Id and Version')
    seen.add(key)
    check(re.fullmatch(r'[a-fA-F0-9]{64}', entry['Sha256']), 'invalid Sha256')
    data = package_bytes(root, entry)
    check(len(data) <= (NATIVE_LIMIT if api == 4 else LIMIT), 'ZIP exceeds size limit')
    check(sha256(data) == entry['Sha256'].lower(), 'SHA-256 mismatch')
    with ZipFile(BytesIO(data)) as package:
        payload = 'persona.json' if persona else 'plugin.js' if api == 4 else 'plugin.wasm'
        check(sorted(package.namelist()) == sorted(['plugin.json', payload]), 'unexpected ZIP entries')
        for item in package.infolist():
            check(not item.flag_bits & 1 and not stat.S_ISLNK(item.external_attr >> 16),
                  'encrypted files and symlinks are forbidden')
        check(package.getinfo('plugin.json').file_size <= 8192, 'manifest exceeds 8 KiB')
        check(package.getinfo(payload).file_size <= (65536 if persona else 8 * 1024 * 1024 if api == 4 else 512 * 1024), 'payload exceeds size limit')
        manifest = json.loads(package.read('plugin.json'))
        check(manifest == {k: v for k, v in entry.items() if k not in CATALOG_ONLY},
              'package manifest differs from catalog')
        if api in (3, 4):
            check_provenance(root, entry, data, package.read('plugin.json'))
        if persona:
            preset = json.loads(package.read(payload))
            check(isinstance(preset, dict) and set(preset) == {'customPrompt'}
                  and isinstance(preset['customPrompt'], str)
                  and 0 < len(preset['customPrompt'].strip()) <= 24000, 'invalid persona data')
        elif api == 4:
            source = package.read(payload).decode('utf-8')
            check(bool(source.strip()), 'JavaScript source cannot be empty')
        else:
            check(package.read(payload).startswith(b'\x00asm\x01\x00\x00\x00'), 'invalid Wasm header')


# ---------------------------------------------------------------------------
# whale-plugin/1 (index-v5)
# ---------------------------------------------------------------------------

def _version_tuple(value, where, minimum_parts=3):
    check(isinstance(value, str) and VERSION.fullmatch(value), f'{where}: invalid version')
    # 宿主与启动器都只接受有符号 32 位整数范围内的版本段。
    digits = [part.lstrip('0') or '0' for part in value.split('.')]
    check(all(len(part) <= 10 for part in digits), f'{where}: invalid version')
    parts = tuple(map(int, digits))
    check(all(part <= 2147483647 for part in parts), f'{where}: invalid version')
    check(len(parts) >= minimum_parts, f'{where}: version needs 3 or 4 parts')
    return parts + (0,) * (4 - len(parts))


def _check_manifest_versions(manifest, registry, where, level):
    policy = registry['manifest']
    for field in ('version', 'minAppVersion'):
        _version_tuple(manifest.get(field), f'{where}.{field}')
    if 'maxAppVersion' in manifest:
        check(_version_tuple(manifest['maxAppVersion'], f'{where}.maxAppVersion') >=
              _version_tuple(manifest['minAppVersion'], f'{where}.minAppVersion'),
              f'{where}: maxAppVersion is below minAppVersion')
    # 只有省略可选字段才能使用默认值，显式 null 会被宿主拒绝。
    epoch = manifest.get('appEpoch', 1)
    check(type(epoch) is int and epoch in (1, 2), f'{where}: appEpoch must be 1 or 2')
    ranges = manifest.get('appCompatibility')
    if 'appCompatibility' not in manifest:
        ranges = [{'appEpoch': epoch, 'minAppVersion': manifest['minAppVersion']}]
    else:
        check(isinstance(ranges, list) and 1 <= len(ranges) <= 2,
              f'{where}: appCompatibility must have 1 or 2 ranges')
    epochs = set()
    for index, item in enumerate(ranges):
        label = f'{where}.appCompatibility[{index}]'
        check(isinstance(item, dict) and set(item) <= {'appEpoch', 'minAppVersion', 'maxAppVersion'},
              f'{label}: invalid fields')
        generation = item.get('appEpoch')
        check(type(generation) is int and generation in (1, 2), f'{label}: appEpoch must be 1 or 2')
        check(generation not in epochs, f'{label}: duplicate appEpoch')
        epochs.add(generation)
        minimum = _version_tuple(item.get('minAppVersion'), f'{label}.minAppVersion')
        floor = (1, 0, 0, 0) if generation == 2 else (4, 1, 2, 0)
        check(minimum >= floor, f'{label}: minAppVersion below this app epoch floor')
        if 'maxAppVersion' in item:
            check(_version_tuple(item['maxAppVersion'], f'{label}.maxAppVersion') >= minimum,
                  f'{label}: maxAppVersion is below minAppVersion')


def _check_compat(manifest, registry, where, level):
    """compat 只改变 3 级 Wasm 的输入信封与 whale 导入别名，不改变能力授权、调用白名单或输出校验。

    合法值/等级/运行时都来自 protocol.json 里的 manifest.compat，市场侧不另抄枚举；
    未声明 compat 的旧包照常通过。
    """
    if 'compat' not in manifest:
        return
    policy = registry['manifest'].get('compat')
    check(isinstance(policy, dict) and isinstance(policy.get('values'), list)
          and isinstance(policy.get('levels'), list) and isinstance(policy.get('runtime'), str),
          f'{where}.compat: protocol.json is missing the compat policy')
    check(isinstance(manifest['compat'], str) and manifest['compat'] in policy['values'],
          f'{where}.compat: unsupported compat value')
    check(level in policy['levels'], f'{where}.compat: compat is not allowed at this level')
    check(manifest.get('runtime') == policy['runtime'],
          f'{where}.compat: compat requires the {policy["runtime"]} runtime')
    # 旧信封只认识 hooks 登记过的那几个 provider：映射不到的（如 tool.run@1）会安装成功、
    # 第一次派发才撞 invalid_wasm_compat，所以清单校验就拒绝（与宿主 Node/C# 同一规则）。
    hooks = policy.get('hooks')
    check(isinstance(hooks, dict), f'{where}.compat: protocol.json is missing the compat hook map')
    declared = manifest.get('provides')
    if isinstance(declared, dict):
        missing = set(declared) - set(hooks)
        check(not missing, f'{where}.compat: {first(missing)} has no api3 hook in the registry')


def _check_settings_schema(schema, policy, depth, where):
    check(depth < policy['maxDepth'], f'{where}: settingsSchema is too deep')
    check(isinstance(schema, dict), f'{where}: settingsSchema must be an object')
    unknown = set(schema) - set(policy['supportedKeywords'])
    check(not unknown, f'{where}: unsupported settingsSchema keyword {first(unknown)}')
    kind = schema.get('type')
    check(kind in policy['allowedTypes'], f'{where}: unsupported settingsSchema type')
    if depth == 0:
        check(kind == 'object', f'{where}: settingsSchema root must be an object')

    if 'properties' in schema:
        check(kind == 'object' and isinstance(schema['properties'], dict),
              f'{where}.properties: only objects may declare properties')
        for name, child in schema['properties'].items():
            check(isinstance(name, str) and name, f'{where}.properties: invalid field name')
            _check_settings_schema(child, policy, depth + 1, f'{where}.properties.{name}')
    if 'required' in schema:
        required = schema['required']
        check(kind == 'object' and isinstance(required, list)
              and len(set(required)) == len(required)
              and all(isinstance(name, str) and name in (schema.get('properties') or {})
                      for name in required),
              f'{where}.required: must list declared unique properties')
    if 'additionalProperties' in schema:
        check(kind == 'object' and isinstance(schema['additionalProperties'], bool),
              f'{where}.additionalProperties: must be a boolean')
    if 'enum' in schema:
        choices = schema['enum']
        check(isinstance(choices, list) and choices, f'{where}.enum: must be a non-empty array')
        encoded = [json.dumps(choice, sort_keys=True, ensure_ascii=False) for choice in choices]
        check(len(set(encoded)) == len(encoded), f'{where}.enum: duplicate values')
        for choice in choices:
            if kind == 'object':
                check(isinstance(choice, dict), f'{where}.enum: value is not an object')
            elif kind == 'array':
                check(isinstance(choice, list), f'{where}.enum: value is not an array')
            elif kind == 'string':
                check(isinstance(choice, str), f'{where}.enum: value is not a string')
            elif kind == 'boolean':
                check(isinstance(choice, bool), f'{where}.enum: value is not a boolean')
            elif kind == 'integer':
                check(type(choice) is int, f'{where}.enum: value is not an integer')
            elif kind == 'number':
                check(type(choice) in (int, float) and math.isfinite(choice),
                      f'{where}.enum: value is not a finite number')
    for key in ('minimum', 'maximum'):
        if key in schema:
            check(kind in ('integer', 'number') and type(schema[key]) in (int, float)
                  and math.isfinite(schema[key]),
                  f'{where}.{key}: only finite numeric bounds are supported')
    for key in ('minLength', 'maxLength'):
        if key in schema:
            check(kind == 'string' and type(schema[key]) is int and schema[key] >= 0,
                  f'{where}.{key}: only non-negative string lengths are supported')
    for key in ('minItems', 'maxItems'):
        if key in schema:
            check(kind == 'array' and type(schema[key]) is int and schema[key] >= 0,
                  f'{where}.{key}: only non-negative array lengths are supported')
    if kind == 'array' and 'minItems' in schema and 'maxItems' in schema:
        check(schema['minItems'] <= schema['maxItems'], f'{where}: minItems must not exceed maxItems')
    if 'format' in schema:
        formats = policy.get('formats')
        check(kind == 'string' and isinstance(formats, list) and schema['format'] in formats,
              f'{where}.format: unsupported string format')
    if 'step' in schema:
        check(kind in ('integer', 'number') and type(schema['step']) in (int, float)
              and math.isfinite(schema['step']) and schema['step'] > 0,
              f'{where}.step: only positive numeric steps are supported')
    if kind == 'array':
        items = schema.get('items')
        check(isinstance(items, dict), f'{where}.items: arrays must declare an items schema')
        _check_settings_schema(items, policy, depth + 1, f'{where}.items')
        item_kind = items.get('type')
        if item_kind == 'object':
            # 表格：一行是一层对象，单元格只放标量且不带 format，与宿主设置面板的渲染能力一致。
            cells = items.get('properties')
            check(isinstance(cells, dict) and bool(cells),
                  f'{where}.items.properties: a table needs at least one column')
            for name, cell in cells.items():
                check(isinstance(cell, dict) and cell.get('type') in ('string', 'integer', 'number', 'boolean')
                      and 'format' not in cell,
                      f'{where}.items.properties.{name}: table cells must be scalars without format')
        else:
            check(item_kind in ('string', 'integer', 'number', 'boolean') and 'format' not in items,
                  f'{where}.items: list items must be scalars without format')
    elif 'items' in schema:
        check(False, f'{where}.items: only arrays may declare items')
    annotations = policy.get('annotations') or {}
    forbidden = annotations.get('forbiddenRanges') or []
    for name in ('title', 'description'):
        if name not in schema:
            continue
        value = schema[name]
        check(isinstance(value, str), f'{where}.{name}: must be a string')
        if name == 'title':
            check(bool(value.strip()), f'{where}.title: must not be empty')
        limit = annotations.get(name)
        check(isinstance(limit, int), f'{where}.{name}: annotation limit is not configured')
        for char in value:
            code = ord(char)
            check(not any(low <= code <= high for low, high in forbidden),
                  f'{where}.{name}: contains a forbidden control/format character')
        check(len(value) <= limit, f'{where}.{name}: exceeds {limit} characters')


def _check_provides(manifest, registry, where, level):
    policy = registry['levels'].get(str(level))
    check(policy is not None, f'{where}: unsupported level {level}')
    provides = manifest.get('provides')
    check(isinstance(provides, dict), f'{where}.provides: must be an object')
    names = list(provides)
    check(bool(names), f'{where}.provides: at least one provider is required')
    allowed_here = set(policy.get('providers') or [])
    for name in names:
        check(name in registry['providers'] and name in allowed_here,
              f'{where}.provides: provider is not allowed at this level')
        descriptor = provides[name]
        rule = registry['providers'][name]
        check(isinstance(descriptor, dict), f'{where}.provides.{name}: must be an object')
        allowed_fields = {'mode', 'scope'}
        if rule.get('intervalSeconds'):
            allowed_fields.add('intervalSeconds')
        if rule.get('priority'):
            allowed_fields.add('priority')
        unknown = set(descriptor) - allowed_fields
        check(not unknown, f'{where}.provides.{name}: unknown field {first(unknown)}')
        check(descriptor.get('mode') in rule.get('modes', []),
              f'{where}.provides.{name}: unsupported mode')
        check(descriptor.get('scope') in rule.get('scopes', []),
              f'{where}.provides.{name}: unsupported scope')
        interval = rule.get('intervalSeconds')
        if interval:
            value = descriptor.get('intervalSeconds')
            check(type(value) is int and interval['min'] <= value <= interval['max'],
                  f'{where}.provides.{name}: intervalSeconds is out of range')
        else:
            check('intervalSeconds' not in descriptor,
                  f'{where}.provides.{name}: intervalSeconds is not supported')
        priority = rule.get('priority')
        if priority and descriptor.get('mode') == 'route':
            value = descriptor.get('priority', 0)
            check(type(value) is int and priority['minimum'] <= value <= priority['maximum'],
                  f'{where}.provides.{name}: priority is out of range')
        else:
            check('priority' not in descriptor,
                  f'{where}.provides.{name}: priority is not supported')


AGENT_ARG_KEY = re.compile(r'^[a-zA-Z][a-zA-Z0-9_]{0,31}$')
AGENT_PROPERTY_FIELDS = {'type', 'enum', 'minLength', 'maxLength', 'minimum', 'maximum'}
AGENT_PARAMETER_FIELDS = {'type', 'properties', 'required', 'additionalProperties'}


def _agent_value_ok(prop, value):
    """参数 enum 的取值要符合它自己声明的类型与范围，和宿主 validateSchemaValue 一致。"""
    kind = prop.get('type')
    if kind == 'string':
        if not isinstance(value, str):
            return False
        return (('minLength' not in prop or len(value) >= prop['minLength'])
                and ('maxLength' not in prop or len(value) <= prop['maxLength']))
    if kind == 'boolean':
        return isinstance(value, bool)
    if kind == 'integer':
        return type(value) is int and _bounds_ok(prop, value)
    if kind == 'number':
        return type(value) in (int, float) and math.isfinite(value) and _bounds_ok(prop, value)
    return False


def _bounds_ok(prop, value):
    return (('minimum' not in prop or value >= prop['minimum'])
            and ('maximum' not in prop or value <= prop['maximum']))


def _check_agent_tools(manifest, registry, where):
    """2/4 级查询 Agent 工具：只校验清单声明，不执行插件，也不改变授权语义。

    与宿主 Node/C# 同一套规则：必须 2 级受限 Wasm 或 4 级 Node、声明 agent.tool@1（mode=tool/scope=agent）、
    calls 为空、不得声明 compat/dataAccess；参数 schema 复用 settingsSchema 的通用校验。
    """
    policy = registry.get('agentTools')
    check(isinstance(policy, dict), f'{where}.agentTools: protocol.json is missing the agentTools policy')
    provides = manifest.get('provides') if isinstance(manifest.get('provides'), dict) else {}
    declared = policy['capability'] in provides
    if not declared and 'agentTools' not in manifest:
        return
    provider = provides.get(policy['capability'])
    level_policy = (policy.get('levelPolicies') or {}).get(str(manifest.get('level')), {})
    check(declared and isinstance(manifest.get('agentTools'), dict)
          and manifest.get('level') in policy.get('levels', [policy['level']])
          and manifest.get('runtime') == registry['levels'][str(manifest.get('level'))]['runtime']
          and 'compat' not in manifest
          and (level_policy.get('calls') is True or isinstance(manifest.get('calls'), list) and not manifest['calls'])
          and (level_policy.get('dataAccess') is True or 'dataAccess' not in manifest)
          and isinstance(provider, dict) and provider.get('mode') == 'tool' and provider.get('scope') == 'agent',
          f'{where}.agentTools: agent tools need level 2 or 4 with matching policy and agent.tool@1 provider')
    if manifest.get('level') == 4:
        props = (manifest.get('settingsSchema') or {}).get('properties') or {}
        check(isinstance(props.get(policy['nodeConsentSetting']), dict)
              and props[policy['nodeConsentSetting']].get('type') == 'boolean',
              f'{where}.agentTools: Node tools need a boolean {policy["nodeConsentSetting"]} setting')
    tools = manifest['agentTools']
    check(0 < len(tools) <= policy['maxPerPlugin'], f'{where}.agentTools: 1-{policy["maxPerPlugin"]} tools are supported')
    key_pattern = re.compile(policy['keyPattern'])
    annotations = registry['settingsSchema'].get('annotations') or {}
    forbidden = annotations.get('forbiddenRanges') or []
    for key, tool in tools.items():
        check(isinstance(key, str) and bool(key_pattern.fullmatch(key)) and len(f'plugin_{manifest["id"]}_{key}') <= 64,
              f'{where}.agentTools: invalid tool key {key!r}')
        check(isinstance(tool, dict) and set(tool) == {'description', 'parameters'},
              f'{where}.agentTools.{key}: exactly description and parameters are required')
        description = tool['description']
        check(isinstance(description, str) and bool(description.strip()),
              f'{where}.agentTools.{key}.description: must be a non-empty string')
        check(len(description.encode('utf-8')) <= policy['maxDescriptionBytes']
              and len(description) <= annotations.get('description', 0),
              f'{where}.agentTools.{key}.description: too long')
        check(all(not any(low <= ord(char) <= high for low, high in forbidden) for char in description),
              f'{where}.agentTools.{key}.description: contains a forbidden control/format character')
        schema = tool['parameters']
        check(isinstance(schema, dict) and set(schema) <= AGENT_PARAMETER_FIELDS
              and schema.get('type') == 'object' and schema.get('additionalProperties') is False,
              f'{where}.agentTools.{key}.parameters: unsupported parameter schema')
        scoped = schema.get('properties')
        check(isinstance(scoped, dict) and 0 < len(scoped) <= policy['maxProperties'],
              f'{where}.agentTools.{key}.parameters: invalid property list')
        check(len(json.dumps(schema, ensure_ascii=False).encode('utf-8')) <= policy['maxParametersBytes'],
              f'{where}.agentTools.{key}.parameters: parameter schema is too large')
        for name, prop in scoped.items():
            check(AGENT_ARG_KEY.fullmatch(name) and name not in ('constructor', 'prototype'),
                  f'{where}.agentTools.{key}.parameters: invalid parameter name {name!r}')
            check(isinstance(prop, dict) and prop.get('type') in ('string', 'integer', 'number', 'boolean')
                  and set(prop) <= AGENT_PROPERTY_FIELDS,
                  f'{where}.agentTools.{key}.parameters.{name}: unsupported parameter declaration')
            if prop.get('type') == 'string':
                check(type(prop.get('maxLength')) is int and prop['maxLength'] <= policy['maxStringLength'],
                      f'{where}.agentTools.{key}.parameters.{name}: string parameters need a bounded maxLength')
            if 'minimum' in prop and 'maximum' in prop:
                check(prop['minimum'] <= prop['maximum'],
                      f'{where}.agentTools.{key}.parameters.{name}: minimum exceeds maximum')
            if 'minLength' in prop and 'maxLength' in prop:
                check(prop['minLength'] <= prop['maxLength'],
                      f'{where}.agentTools.{key}.parameters.{name}: minLength exceeds maxLength')
            if 'enum' in prop:
                choices = prop['enum']
                check(isinstance(choices, list) and len(choices) <= 8
                      and all(_agent_value_ok(prop, choice) for choice in choices),
                      f'{where}.agentTools.{key}.parameters.{name}: invalid enum')
        _check_settings_schema(schema, registry['settingsSchema'], 0,
                               f'{where}.agentTools.{key}.parameters')


def _check_calls(manifest, registry, where, level):
    calls = manifest.get('calls')
    check(isinstance(calls, list) and all(isinstance(name, str) for name in calls),
          f'{where}.calls: must be an array of strings')
    check(len(set(calls)) == len(calls), f'{where}.calls: duplicate capabilities')
    allowed = set(registry['levels'][str(level)].get('calls') or [])
    for name in calls:
        check(isinstance(name, str) and name in allowed,
              f'{where}.calls: capability is not allowed at this level')
    data_access = manifest.get('dataAccess')
    if 'dataAccess' not in manifest:
        return
    # 与宿主的 declaresChatData 使用相同的扩展点元数据。
    declared = manifest.get('provides') or {}
    declares_chat = any(name.startswith('chat.') and registry['providers'][name].get('dataAccess')
                        for name in declared)
    level_policy = registry['levels'].get(str(level)) or {}
    allowed_data = set(level_policy.get('dataAccess') or [])
    check(declares_chat and bool(allowed_data),
          f'{where}.dataAccess: chat data is not available at this level')
    check(isinstance(data_access, list)
          and all(isinstance(item, str) and item in allowed_data for item in data_access)
          and len(set(data_access)) == len(data_access),
          f'{where}.dataAccess: invalid chat data request')


def check_v5_manifest(manifest, registry, where):
    policy = registry['manifest']
    levels = registry['levels']
    check(isinstance(manifest, dict), f'{where}: manifest must be a JSON object')
    is_theme = manifest.get('kind') == 'theme'
    unknown = set(manifest) - set(policy['allowed'])
    check(not unknown, f'{where}: unknown manifest field {first(unknown)}')
    check('compat' not in manifest, f'{where}: legacy API compatibility is not supported by the market')
    required = set(policy['required'])
    if is_theme:
        required.difference_update({'level', 'provides', 'calls'})
        required.add('kind')
        check('level' not in manifest, f'{where}: themes must not declare level')
    else:
        check('kind' not in manifest, f'{where}: kind is reserved for themes')
    missing = required - set(manifest)
    check(not missing, f'{where}: missing manifest field {first(missing)}')
    check(manifest.get('format') == registry['format'], f'{where}: unsupported format')
    if is_theme:
        theme_policy = registry.get('themes')
        check(isinstance(theme_policy, dict), f'{where}: protocol.json is missing theme policy')
        check(manifest.get('runtime') == theme_policy['runtime']
              and manifest.get('entry') == theme_policy['entry'], f'{where}: invalid theme runtime/entry')
        level = None
    else:
        level = manifest.get('level')
        check(type(level) is int and str(level) in levels and level >= 1,
              f'{where}: unsupported plugin level (themes use kind=theme)')
        level_policy = levels[str(level)]
        check(manifest.get('runtime') == level_policy['runtime'], f'{where}: runtime does not match level')
        check(manifest.get('entry') == level_policy['entry'], f'{where}: entry does not match level')
    plugin_id = manifest.get('id')
    check(isinstance(plugin_id, str)
          and re.fullmatch(policy['idPattern'], plugin_id)
          and len(plugin_id) <= policy.get('maxIdLength', 48)
          and plugin_id not in RESERVED_IDS, f'{where}: invalid id')
    for field, limit in (('name', policy.get('maxNameLength', 80)),
                         ('author', policy.get('maxAuthorLength', 80))):
        value = manifest.get(field)
        check(isinstance(value, str) and 0 < len(value.strip()) <= limit,
              f'{where}.{field}: must be a non-empty bounded string')
    description = manifest.get('description')
    check(isinstance(description, str)
          and len(description) <= policy.get('maxDescriptionLength', 600),
          f'{where}.description: exceeds length limit')
    _check_manifest_versions(manifest, registry, where, level)
    if is_theme:
        minimum = _version_tuple(manifest['minAppVersion'], f'{where}.minAppVersion')
        theme_minimum = _version_tuple(registry['themes']['minAppVersion'], f'{where}.themeMinAppVersion')
        check(minimum >= theme_minimum, f'{where}: themes require minAppVersion >= {registry["themes"]["minAppVersion"]}')
        check('provides' not in manifest and 'calls' not in manifest,
              f'{where}: themes cannot declare capabilities')
        check(not any(key in manifest for key in ('dataAccess', 'settingsSchema', 'agentTools', 'compat', 'executionTimeoutMs')),
              f'{where}: theme manifest contains plugin-only permissions/settings')
    else:
        _check_compat(manifest, registry, where, level)
        _check_provides(manifest, registry, where, level)
        _check_calls(manifest, registry, where, level)
        _check_agent_tools(manifest, registry, where)
        if 'settingsSchema' in manifest:
            _check_settings_schema(manifest['settingsSchema'], registry['settingsSchema'], 0,
                                   f'{where}.settingsSchema')
    timeout = manifest.get('executionTimeoutMs')
    if 'executionTimeoutMs' in manifest:
        limits = registry['limits']
        check(type(timeout) is int and limits['minExecutionTimeoutMs'] <= timeout <= limits['maxExecutionTimeoutMs'],
              f'{where}.executionTimeoutMs: out of range')
    return level


def _hex_color(value, where):
    check(isinstance(value, str) and HEX_COLOR.fullmatch(value), f'{where}: invalid color')


def _scale(value, where):
    check(type(value) in (int, float) and math.isfinite(value), f'{where}: must be a finite number')
    check(THEME_SCALE[0] <= value <= THEME_SCALE[1], f'{where}: scale is out of range')
    return float(value)


def _corner(value, where):
    check(type(value) is int and THEME_CORNER[0] <= value <= THEME_CORNER[1],
          f'{where}: corner radius is out of range')
    return value


def _theme_number(value, where, minimum, maximum):
    check(type(value) in (int, float) and math.isfinite(value),
          f'{where}: must be a finite number')
    check(minimum <= value <= maximum, f'{where}: out of range')
    return float(value)


def _theme_object(value, where, allowed):
    check(isinstance(value, dict), f'{where}: must be an object')
    unknown = set(value) - allowed
    check(not unknown, f'{where}: unsupported field {first(unknown)}')
    return value


def _theme_string(value, where, minimum, maximum):
    check(isinstance(value, str), f'{where}: must be a string')
    check(minimum <= len(value) <= maximum,
          f'{where}: must be {minimum}-{maximum} characters')
    return value


def _check_theme_chrome(chrome, where):
    _theme_object(chrome, where, {'navigation', 'topBar', 'typography', 'controls'})
    if 'navigation' in chrome:
        navigation = _theme_object(chrome['navigation'], f'{where}.navigation',
                                   {'layout', 'itemStyle', 'showLabels', 'width',
                                    'labels', 'icons', 'groupLabels'})
        if 'layout' in navigation:
            check(navigation['layout'] in {'sidebar', 'rail', 'bottom'},
                  f'{where}.navigation.layout: invalid layout')
        if 'itemStyle' in navigation:
            check(navigation['itemStyle'] in {'pill', 'tile', 'underline'},
                  f'{where}.navigation.itemStyle: invalid item style')
        if 'showLabels' in navigation:
            check(type(navigation['showLabels']) is bool,
                  f'{where}.navigation.showLabels: must be a boolean')
        if 'width' in navigation:
            _theme_number(navigation['width'], f'{where}.navigation.width', 56, 280)
        if 'labels' in navigation:
            labels = _theme_object(navigation['labels'], f'{where}.navigation.labels',
                                   THEME_NAVIGATION_PAGES)
            for page, value in labels.items():
                _theme_string(value, f'{where}.navigation.labels.{page}', 1, 24)
        if 'icons' in navigation:
            icons = _theme_object(navigation['icons'], f'{where}.navigation.icons',
                                  THEME_NAVIGATION_PAGES)
            for page, value in icons.items():
                check(isinstance(value, str) and value in THEME_NAVIGATION_ICONS,
                      f'{where}.navigation.icons.{page}: invalid icon')
        if 'groupLabels' in navigation:
            group_labels = _theme_object(
                navigation['groupLabels'], f'{where}.navigation.groupLabels',
                THEME_NAVIGATION_GROUPS)
            for group, value in group_labels.items():
                check(isinstance(value, str),
                      f'{where}.navigation.groupLabels.{group}: must be a string')
    if 'topBar' in chrome:
        top_bar = _theme_object(
            chrome['topBar'], f'{where}.topBar',
            {'style', 'height', 'brandTitle', 'brandIcon', 'showVersion',
             'showStatus', 'actions'})
        if 'style' in top_bar:
            check(top_bar['style'] in {'solid', 'transparent', 'floating'},
                  f'{where}.topBar.style: invalid style')
        if 'height' in top_bar:
            _theme_number(top_bar['height'], f'{where}.topBar.height', 40, 100)
        if 'brandTitle' in top_bar:
            _theme_string(top_bar['brandTitle'], f'{where}.topBar.brandTitle', 0, 30)
        if 'brandIcon' in top_bar:
            check(isinstance(top_bar['brandIcon'], str)
                  and top_bar['brandIcon'] in THEME_BRAND_ICONS,
                  f'{where}.topBar.brandIcon: invalid brand icon')
        for field in ('showVersion', 'showStatus'):
            if field in top_bar:
                check(type(top_bar[field]) is bool,
                      f'{where}.topBar.{field}: must be a boolean')
        if 'actions' in top_bar:
            actions = top_bar['actions']
            check(isinstance(actions, list), f'{where}.topBar.actions: must be an array')
            check(all(isinstance(action, str) and action in THEME_TOP_BAR_ACTIONS
                      for action in actions),
                  f'{where}.topBar.actions: invalid action')
            check(len(actions) == len(set(actions)),
                  f'{where}.topBar.actions: actions must be unique')
    if 'typography' in chrome:
        typography = _theme_object(chrome['typography'], f'{where}.typography',
                                   THEME_TYPOGRAPHY_ROLES)
        for role, descriptor in typography.items():
            label = f'{where}.typography.{role}'
            descriptor = _theme_object(
                descriptor, label, {'size', 'weight', 'lineHeight', 'letterSpacing'})
            if 'size' in descriptor:
                _theme_number(descriptor['size'], f'{label}.size', 9, 40)
            if 'weight' in descriptor:
                weight = descriptor['weight']
                check(type(weight) is int and 100 <= weight <= 900 and weight % 100 == 0,
                      f'{label}.weight: must be a hundreds integer from 100 to 900')
            if 'lineHeight' in descriptor:
                _theme_number(descriptor['lineHeight'], f'{label}.lineHeight', 0.8, 2.2)
            if 'letterSpacing' in descriptor:
                _theme_number(descriptor['letterSpacing'], f'{label}.letterSpacing', -2, 8)
    if 'controls' in chrome:
        controls = _theme_object(
            chrome['controls'], f'{where}.controls',
            {'button', 'input', 'checkbox', 'dropdown', 'slider', 'chip',
             'switch', 'progress'})
        for control, fields, styles in (
            ('button', {'style', 'radius', 'height'}, {'filled', 'outline', 'ghost', 'text'}),
            ('input', {'style', 'radius', 'height'}, {'filled', 'outline', 'underline'}),
            ('checkbox', {'size', 'radius', 'gap', 'style'}, {'switch', 'box'}),
            ('dropdown', {'height', 'radius', 'padding'}, None),
            ('slider', {'trackHeight', 'thumbRadius'}, None),
            ('chip', {'height', 'radius'}, None),
            ('switch', {'padding', 'tapTarget'}, None),
            ('progress', {'thickness', 'radius'}, None),
        ):
            label = f'{where}.controls.{control}'
            descriptor = _theme_object(controls[control], label, fields) \
                if control in controls else {}
            if styles is not None and 'style' in descriptor:
                check(descriptor['style'] in styles, f'{label}.style: invalid style')
            if 'radius' in descriptor:
                maximum = 12 if control in {'checkbox', 'progress'} \
                    else 24 if control == 'chip' else 28
                _theme_number(descriptor['radius'], f'{label}.radius', 0, maximum)
            if 'height' in descriptor:
                minimum = 24 if control == 'chip' else 28
                maximum = 48 if control == 'chip' else 72
                _theme_number(descriptor['height'], f'{label}.height', minimum, maximum)
            if 'size' in descriptor:
                _theme_number(descriptor['size'], f'{label}.size', 12, 28)
            if 'gap' in descriptor:
                _theme_number(descriptor['gap'], f'{label}.gap', 2, 20)
            if 'padding' in descriptor:
                minimum, maximum = (0, 16) if control == 'switch' else (4, 24)
                _theme_number(descriptor['padding'], f'{label}.padding', minimum, maximum)
            if 'trackHeight' in descriptor:
                _theme_number(descriptor['trackHeight'], f'{label}.trackHeight', 2, 12)
            if 'thumbRadius' in descriptor:
                _theme_number(descriptor['thumbRadius'], f'{label}.thumbRadius', 6, 18)
            if 'tapTarget' in descriptor:
                check(isinstance(descriptor['tapTarget'], str)
                      and descriptor['tapTarget'] in {'shrink', 'padded'},
                      f'{label}.tapTarget: invalid tap target')
            if 'thickness' in descriptor:
                _theme_number(descriptor['thickness'], f'{label}.thickness', 1, 12)


def _luminance(hex_color):
    channels = [int(hex_color[index:index + 2], 16) / 255 for index in (1, 3, 5)]
    linear = [channel / 12.92 if channel <= 0.03928 else ((channel + 0.055) / 1.055) ** 2.4
              for channel in channels]
    return 0.2126 * linear[0] + 0.7152 * linear[1] + 0.0722 * linear[2]


def _contrast(first, second):
    light, dark = sorted((_luminance(first), _luminance(second)), reverse=True)
    return (light + 0.05) / (dark + 0.05)


def _check_theme_dialog(value, where, contract):
    """Use the launcher's shared ranges, groups and enums on every submission."""
    limits = {'label': 40, 'titleText': 120, 'bodyText': 512}

    def label(text, limit):
        # Dart 和 JavaScript 按 UTF-16 码元计算长度。
        return (isinstance(text, str) and text.strip()
                and len(text.encode('utf-16-le', 'surrogatepass')) <= 2 * limit
                and not re.search(r'[\x00-\x1f\x7f\u202a-\u202e\u2066-\u2069]', text))

    def fields(data, group, path, depth=2):
        check(isinstance(data, dict), f'{path}: must be an object')
        for key, entry in data.items():
            rule = contract[group].get(key)
            here = f'{path}.{key}'
            if depth == 0 and key == 'dark':
                fields(entry, 'style', here, 1)
            elif (depth < 2 and key in ('variants', 'byTitle')) or rule == 'actions':
                check(isinstance(entry, dict) and len(entry) <= 64, f'{here}: expected up to 64 entries')
                for name, style in entry.items():
                    valid = (re.fullmatch(r'[A-Za-z][A-Za-z0-9_.-]{0,63}', name)
                             if key == 'variants' else label(name, 120))
                    check(valid, f'{here}: invalid key')
                    fields(style, 'button' if rule == 'actions' else 'style', f'{here}.{name}')
            elif rule == 'labels':
                check(isinstance(entry, dict) and len(entry) <= 96
                      and all(label(k, 120) and label(v, 160) for k, v in entry.items()),
                      f'{here}: invalid translation map')
            elif isinstance(rule, str) and isinstance(contract.get(rule), dict):
                fields(entry, rule, here)
            elif rule == 'color':
                check(isinstance(entry, str) and re.fullmatch(r'#?(?:[0-9a-fA-F]{6}|[0-9a-fA-F]{8})',
                                                             entry.strip()), f'{here}: invalid color')
            elif rule == 'bool':
                check(isinstance(entry, bool), f'{here}: expected boolean')
            elif isinstance(rule, str) and rule in limits:
                check(label(entry, limits[rule]), f'{here}: invalid text')
            elif isinstance(rule, list):
                if len(rule) == 2 and all(type(n) in (int, float) for n in rule):
                    number = _theme_number(entry, here, *rule)
                    if key in ('corner', 'duration'):
                        check(number.is_integer(), f'{here}: expected integer')
                else:
                    check(type(entry) is not bool and entry in rule, f'{here}: unsupported value')
            else:
                raise ValueError(f'{here}: unsupported dialog field')

    def merge(*layers):
        result = {}
        for layer in layers:
            for key, item in layer.items():
                if isinstance(item, dict) and isinstance(result.get(key), dict):
                    item = merge(result[key], item)
                result[key] = item
        return result

    def contrast(text, surface, path):
        if text and surface:
            check(_contrast('#' + text.strip()[-6:], '#' + surface.strip()[-6:]) >= 4.5,
                  f'{path}: text contrast is below 4.5')

    def check_skin(skin, path):
        surface = skin.get('surface')
        body = skin.get('body', {}).get('color')
        contrast(body, surface, f'{path}.body')
        contrast(body, skin.get('surfaceEnd'), f'{path}.body')
        contrast(skin.get('title', {}).get('color'), skin.get('header', {}).get('surface', surface),
                 f'{path}.title')
        for key in ('button', 'confirm', 'cancel', 'danger', 'input', 'menu'):
            group = skin.get(key, {})
            if key in ('confirm', 'cancel', 'danger'):
                group = merge(skin.get('button', {}), group)
            contrast(group.get('color'), group.get('surface'), f'{path}.{key}')
        for name, button in skin.get('actions', {}).items():
            contrast(button.get('color'), button.get('surface'), f'{path}.actions.{name}')

    fields(value, 'style', where, 0)
    for night in (False, True):
        path = f'{where}.dark' if night else where
        skin = merge(value, value.get('dark', {})) if night else dict(value)
        overrides = [(name, skin.pop(name, {})) for name in ('variants', 'byTitle')]
        skin.pop('dark', None)
        check_skin(skin, path)
        for name, entries in overrides:
            for key, patch in entries.items():
                check_skin(merge(skin, patch), f'{path}.{name}.{key}')


def _check_theme_metadata(theme, where, registry):
    if 'type' in theme:
        check(theme['type'] in ('light', 'partial', 'full'), f'{where}.type: invalid type')
    if 'compatibility' in theme:
        compat = theme['compatibility']
        _theme_object(compat, f'{where}.compatibility', {'sdk', 'platforms'})
        if 'sdk' in compat:
            check(isinstance(compat['sdk'], str) and re.fullmatch(r'\^?\d+\.\d+\.\d+', compat['sdk']), f'{where}.compatibility.sdk: invalid range')
        if 'platforms' in compat:
            values = compat['platforms']
            check(isinstance(values, list) and values and all(isinstance(v, str) and v in ('windows', 'linux', 'macos') for v in values) and len(set(values)) == len(values), f'{where}.compatibility.platforms: invalid platforms')
    if 'permissions' in theme:
        values = theme['permissions']
        allowed = set(registry['themes']['packageSchema']['permissions'])
        check(isinstance(values, list) and all(isinstance(v, str) and v in allowed for v in values) and len(set(values)) == len(values), f'{where}.permissions: invalid permissions')
        if {'features.invoke', 'settings.fields.read', 'settings.fields.write'}.intersection(values):
            check('features.embed' in values, f'{where}: commands and fields require features.embed')
        if 'features.embed' in values:
            ui = theme.get('ui')
            check(isinstance(ui, dict) and ui.get('layout') == 'full' and ui.get('engine') in ('html', 'webview2'),
                  f'{where}: features.embed requires a full HTML theme')
            compat = theme.get('compatibility', {})
            check('platforms' not in compat or 'windows' in compat['platforms'],
                  f'{where}: features.embed requires Windows')
            check('sdk' not in compat or re.fullmatch(r'(?:\^1\.0\.\d+|\^?1\.1\.0)', compat['sdk']),
                  f'{where}: incompatible with theme SDK 1.1.0')
    if 'settings' in theme:
        items = theme['settings']
        check(isinstance(items, list) and len(items) <= 50, f'{where}.settings: at most 50 items')
        seen = set()
        for i, item in enumerate(items):
            label = f'{where}.settings[{i}]'
            _theme_object(item, label, {'key', 'type', 'label', 'default', 'min', 'max'})
            key = item.get('key')
            check(isinstance(key, str) and re.fullmatch(r'[a-zA-Z][a-zA-Z0-9_]{0,47}', key) and key not in seen, f'{label}.key: invalid or duplicate key')
            seen.add(key)
            check(isinstance(item.get('label'), str) and 0 < len(item['label'].strip()) <= 80, f'{label}.label: invalid label')
            if item.get('type') == 'boolean':
                check(type(item.get('default')) is bool and 'min' not in item and 'max' not in item, f'{label}: invalid boolean default or bounds')
            else:
                check(item.get('type') == 'number', f'{label}: unsupported setting type')
                values = [item.get(k) for k in ('min', 'default', 'max')]
                check(all(type(v) in (int, float) and math.isfinite(v) for v in values) and values[0] <= values[1] <= values[2], f'{label}: invalid number default or bounds')


def check_theme(raw, manifest_id, where, *, manifest=None, registry=None):
    if registry is None:
        registry = protocol()
    check(len(raw) <= THEME_LIMIT, f'{where}: theme.json exceeds 64 KiB')
    theme = strict_loads(raw, where)
    check(isinstance(theme, dict), f'{where}: theme.json must be an object')
    unknown = set(theme) - THEME_TOP
    check(not unknown, f'{where}: unknown theme field {first(unknown)}')
    check(theme.get('schema') == 1 and type(theme['schema']) is int,
          f'{where}: theme schema must be 1')
    check(theme.get('id') == manifest_id, f'{where}: theme id must match the manifest id')
    if manifest is not None and isinstance(theme.get('ui'), dict) and theme['ui'].get('layout') == 'full':
        minimum = registry['themes']['packageSchema']['fullLayout']['minAppVersion']
        check(_version_tuple(manifest['minAppVersion'], f'{where}.minAppVersion') >=
              _version_tuple(minimum, f'{where}.fullLayout.minAppVersion'),
              f'{where}: full layout themes require minAppVersion >= {minimum}')
    name = theme.get('name')
    check(isinstance(name, str) and 0 < len(name.strip()) <= 40,
          f'{where}.name: must be a non-empty bounded string')
    for field, limit in (('author', 40), ('version', 20)):
        if field in theme:
            value = theme[field]
            check(isinstance(value, str) and len(value.strip()) <= limit,
                  f'{where}.{field}: exceeds length limit')
    if 'version' in theme and theme['version'].strip():
        check(VERSION.fullmatch(theme['version'].strip()),
              f'{where}.version: invalid version')

    _check_theme_metadata(theme, where, registry)
    if manifest is not None and 'features.embed' in theme.get('permissions', []):
        # 同版本号的开发者配套版可本地安装，公开市场按主线客户端能力判断。
        check(_version_tuple(manifest['minAppVersion'], f'{where}.minAppVersion') >= (4, 10, 0, 0),
              f'{where}: features.embed requires minAppVersion >= 4.10.0 in the public market')
    colors = {}
    if 'colors' in theme:
        check(isinstance(theme['colors'], dict), f'{where}.colors: must be an object')
        for key, value in theme['colors'].items():
            check(key in THEME_COLORS, f'{where}.colors: unsupported token {key}')
            _hex_color(value, f'{where}.colors.{key}')
            colors[key] = value
    font = {}
    if 'font' in theme:
        check(isinstance(theme['font'], dict) and set(theme['font']) <= THEME_FONT_KEYS,
              f'{where}.font: invalid fields')
        if 'family' in theme['font']:
            check(theme['font']['family'] in THEME_FONTS, f'{where}.font.family: not in the font whitelist')
            font['family'] = theme['font']['family']
        if 'scale' in theme['font']:
            font['scale'] = _scale(theme['font']['scale'], f'{where}.font.scale')
    metrics = {}
    if 'metrics' in theme:
        check(isinstance(theme['metrics'], dict) and set(theme['metrics']) <= THEME_METRIC_KEYS,
              f'{where}.metrics: invalid fields')
        if 'corner' in theme['metrics']:
            metrics['corner'] = _corner(theme['metrics']['corner'], f'{where}.metrics.corner')
        if 'spacing' in theme['metrics']:
            metrics['spacing'] = _scale(theme['metrics']['spacing'], f'{where}.metrics.spacing')
    dialog = theme.get('dialog', {})
    if 'dialog' in theme:
        contract = registry['themes']['packageSchema']['dialogStyle']
        _check_theme_dialog(dialog, f'{where}.dialog', contract)
        if manifest is not None and set(dialog) - LEGACY_DIALOG_KEYS:
            minimum = contract['minAppVersion']
            check(_version_tuple(manifest['minAppVersion'], f'{where}.minAppVersion') >=
                  _version_tuple(minimum, f'{where}.dialog.minAppVersion'),
                  f'{where}: custom dialogs require minAppVersion >= {minimum}')

    assets = set()
    def add_asset(value, label):
        check(isinstance(value, str) and value and not value.startswith('/')
              and '\\' not in value and ':' not in value and '\x00' not in value and all(part not in ('', '.', '..') for part in value.split('/')),
              f'{label}: unsafe package-relative resource path')
        assets.add(value)
    if 'background' in theme:
        bg = theme['background']
        check(isinstance(bg, dict) and set(bg) <= {'image', 'html', 'script', 'type', 'fit', 'blur', 'opacity'},
              f'{where}.background: invalid fields')
        check(('image' in bg) != ('html' in bg), f'{where}.background: declare exactly one of image/html')
        for key in ('image', 'html', 'script'):
            if key in bg: add_asset(bg[key], f'{where}.background.{key}')
        if 'image' in bg:
            check(Path(bg['image']).suffix.lower() in {'.png', '.jpg', '.jpeg', '.webp', '.gif'},
                  f'{where}.background.image: unsupported image format')
        if 'html' in bg:
            check(Path(bg['html']).suffix.lower() in {'.html', '.htm'}, f'{where}.background.html: must be HTML')
        if 'blur' in bg: check(type(bg['blur']) in (int, float) and 0 <= bg['blur'] <= 40, f'{where}.background.blur: out of range')
        if 'opacity' in bg: check(type(bg['opacity']) in (int, float) and 0 <= bg['opacity'] <= 1, f'{where}.background.opacity: out of range')
    if 'ui' in theme:
        ui = theme['ui']
        full = isinstance(ui, dict) and ui.get('layout') == 'full'
        allowed_ui = {'layout', 'engine', 'entry', 'script', 'fallback', 'assets'} if full else {'surfaces', 'chrome'}
        if full and 'features.embed' in theme.get('permissions', []):
            allowed_ui.add('chrome')
        startup = not full and any(isinstance(s, dict) and (s.get('page') == 'startup' or
                      isinstance(s.get('pages'), list) and 'startup' in s['pages'])
                      for s in (ui.get('surfaces') if isinstance(ui.get('surfaces'), list) else []))
        web = registry['themes']['packageSchema'].get('webResources', {})
        windows_engine = web.get('windowsEngine', 'webview2')
        engines = ('html', windows_engine)
        fragments = set(web.get('textExtensions', ()))
        extended = fragments | set(web.get('additionalExtensions', ()))
        requires_new = startup
        requires_windows = ui.get('engine') == windows_engine
        if not full and (startup or web):
            allowed_ui.add('assets')
        _theme_object(ui, f'{where}.ui', allowed_ui)
        check(full or 'surfaces' in ui or 'chrome' in ui or (theme.get('background') or {}).get('html'),
              f'{where}.ui: must declare layout, surfaces, wallpaper or chrome')
        if full:
            check(ui.get('engine') in engines and ui.get('fallback') == 'native', f'{where}.ui: full layout requires html and native fallback')
            add_asset(ui.get('entry'), f'{where}.ui.entry')
            suffix = Path(ui['entry']).suffix.lower()
            check(suffix in web.get('entryExtensions', ['.html']), f'{where}.ui.entry: must be HTML')
            requires_new |= suffix == '.htm'
            if 'script' in ui:
                add_asset(ui['script'], f'{where}.ui.script')
                check(Path(ui['script']).suffix.lower() == '.js', f'{where}.ui.script: must be JavaScript')
        if 'assets' in ui:
            extra = ui.get('assets', [])
            check(isinstance(extra, list) and len(extra) <= 50, f'{where}.ui.assets: at most 50 assets')
            requires_new |= not full and bool(extra)
            supported = {'.css', '.js', '.png', '.jpg', '.jpeg', '.webp', '.gif', '.svg',
                         '.woff', '.woff2', '.ttf'} | extended
            if startup:
                supported |= {'.webm', '.mp4'}
            seen_assets = {name.casefold() for name in assets}
            for asset in extra:
                add_asset(asset, f'{where}.ui.assets')
                check(asset.casefold() not in seen_assets, f'{where}.ui.assets: duplicate or unsupported asset')
                seen_assets.add(asset.casefold())
                suffix = Path(asset).suffix.lower()
                check(suffix in supported, f'{where}.ui.assets: duplicate or unsupported asset')
                requires_new |= suffix in extended
        if 'surfaces' in ui:
            reserved = {name.casefold() for name in assets}
            surfaces = ui['surfaces']
            check(isinstance(surfaces, list) and 1 <= len(surfaces) <= 12,
                  f'{where}.ui.surfaces: must contain 1–12 surfaces')
            seen = set()
            pages = {'status', 'persona', 'stickers', 'voice', 'moments', 'reminders', 'bridge', 'diagnostics', 'plugins', 'settings'}
            for i, surface in enumerate(surfaces):
                label = f'{where}.ui.surfaces[{i}]'
                check(isinstance(surface, dict) and set(surface) <= {'page', 'pages', 'engine', 'entry', 'script', 'class', 'mode'}, f'{label}: invalid fields')
                targets = surface.get('pages', [surface.get('page')])
                check(isinstance(targets, list) and targets and all(x in ('*', 'startup') or x in pages for x in targets), f'{label}: invalid page target')
                if 'startup' in targets or surface.get('page') == 'startup':
                    check(targets == ['startup'] and len(surfaces) == 1 and not full
                          and not ('pages' in surface and 'page' in surface)
                          and surface.get('engine') in engines and surface.get('mode', 'replace') == 'replace'
                          and not theme.get('permissions') and 'chrome' not in ui and 'background' not in theme,
                          f'{label}: startup must be a standalone, unprivileged HTML replacement')
                check(not seen.intersection(targets) and not ('*' in seen or '*' in targets and seen), f'{label}: duplicate page target')
                seen.update(targets)
                check(surface.get('engine', 'widget') in ('widget', 'dart', *engines), f'{label}: unsupported engine')
                check(surface.get('mode', 'replace') in {'replace', 'overlay'}, f'{label}: invalid mode')
                add_asset(surface.get('entry'), f'{label}.entry')
                if 'script' in surface: add_asset(surface['script'], f'{label}.script')
                for key in ('entry', 'script'):
                    if key in surface:
                        check(surface[key].casefold() not in reserved, f'{label}.{key}: conflicts with another resource')
                requires_windows |= surface.get('engine') == windows_engine
                if surface.get('engine') in engines:
                    check(Path(surface['entry']).suffix.lower() in {'.html', '.htm'}, f'{label}.entry: must be HTML')
                    if 'script' in surface:
                        check(Path(surface['script']).suffix.lower() == '.js', f'{label}.script: must be JavaScript')
        if requires_windows:
            platforms = theme.get('compatibility', {}).get('platforms')
            check(not platforms or 'windows' in platforms, f'{where}: webview2 requires Windows')
        if manifest is not None and (requires_new or requires_windows):
            minimum = web.get('minAppVersion', '4.10.0')
            check(_version_tuple(manifest['minAppVersion'], f'{where}.minAppVersion') >=
                  _version_tuple(minimum, f'{where}.webResources.minAppVersion'),
                  f'{where}: extended web resources require minAppVersion >= {minimum}')
        if 'chrome' in ui:
            _check_theme_chrome(ui['chrome'], f'{where}.ui.chrome')
    if 'preview' in theme:
        preview = theme['preview']
        check(isinstance(preview, str) and preview in assets and Path(preview).suffix.lower() in {'.png', '.jpg', '.jpeg', '.webp', '.gif'}, f'{where}.preview: must reference a declared package image')
    # 纯配色模板直接使用宿主令牌，无运行页面，不能借此省略可执行主题的资源。
    palette = (bool(colors or dialog) and theme.get('type', 'light') == 'light'
               and not {'ui', 'background', 'settings'}.intersection(theme)
               and not theme.get('permissions'))
    check(assets or palette, f'{where}: theme requires a color palette, dialog style, background or page resource')
    if len(colors.get('text', '')) == 7 and len(colors.get('background', '')) == 7:
        check(_contrast(colors['text'], colors['background']) >= 4.5,
              f'{where}: text/background contrast is below 4.5')
    if len(colors.get('accent', '')) == 7 and len(colors.get('background', '')) == 7:
        check(_contrast(colors['accent'], colors['background']) >= 3.0,
              f'{where}: accent/background contrast is below 3.0')
    return assets


def _leb128(raw, position, where):
    result = 0
    shift = 0
    while True:
        check(position < len(raw), f'{where}: truncated Wasm LEB128')
        byte = raw[position]
        position += 1
        result |= (byte & 0x7f) << shift
        if not byte & 0x80:
            return result, position
        shift += 7
        check(shift <= 35, f'{where}: invalid Wasm LEB128')


def _wasm_name(raw, position, where):
    length, position = _leb128(raw, position, where)
    check(length <= 512 and position + length <= len(raw), f'{where}: invalid Wasm name')
    try:
        name = raw[position:position + length].decode('utf-8')
    except UnicodeDecodeError as error:
        raise ValueError(f'{where}: invalid Wasm UTF-8 name') from error
    return name, position + length


def check_wasm(raw, level, where, compat=False):
    """Static ABI check only: no instantiation and no code execution."""
    check(len(raw) >= 8 and raw[:8] == b'\x00asm\x01\x00\x00\x00',
          f'{where}: invalid Wasm v1 header')
    position = 8
    imports = []
    exports = []
    while position < len(raw):
        section = raw[position]
        position += 1
        size, position = _leb128(raw, position, where)
        end = position + size
        check(end <= len(raw), f'{where}: truncated Wasm section')
        if section == 2:
            count, position = _leb128(raw, position, where)
            for _ in range(count):
                module, position = _wasm_name(raw, position, where)
                field, position = _wasm_name(raw, position, where)
                check(position < len(raw), f'{where}: truncated Wasm import')
                kind = raw[position]
                position += 1
                check(kind == 0, f'{where}: only function imports are allowed')
                _, position = _leb128(raw, position, where)
                imports.append((module, field))
            check(position == end, f'{where}: Wasm import section length mismatch')
        elif section == 7:
            count, position = _leb128(raw, position, where)
            for _ in range(count):
                field, position = _wasm_name(raw, position, where)
                check(position < len(raw), f'{where}: truncated Wasm export')
                kind = raw[position]
                position += 1
                _, position = _leb128(raw, position, where)
                exports.append((field, kind))
            check(position == end, f'{where}: Wasm export section length mismatch')
        else:
            position = end
    for module, field in imports:
        allowed_modules = ('whale_plugin', 'whale') if (compat or level in (1, 2)) else ('whale_plugin',)
        check(module in allowed_modules, f'{where}: unsupported wasm import module'.replace('wasm', 'Wasm'))
        check(field in ('input_size', 'input_byte', 'output_byte'),
              f'{where}: unsupported Wasm import')
        check(not (level == 1 and field == 'output_byte'),
              f'{where}: level 1 cannot import output_byte')
    check(any(name == 'run' and kind == 0 for name, kind in exports),
          f'{where}: missing run() export')


def _zip_info(info, expected, where):
    check(info.filename == expected, f'{where}: ZIP entry must be {expected}')
    check(not info.is_dir(), f'{where}: directories are not allowed in the ZIP')
    check(info.filename == info.filename.strip() and '\\' not in info.filename
          and not info.filename.startswith('/') and '..' not in info.filename.split('/'),
          f'{where}: unsafe ZIP entry name')
    check(not info.flag_bits & 1, f'{where}: encrypted ZIP entries are forbidden')
    check((info.external_attr >> 16) & 0o170000 != 0o120000,
          f'{where}: symlinks are forbidden')


def _safe_source_file(root, relative):
    """Resolve a repository-relative file without following any symlink component."""
    parts = Path(relative).parts
    cursor = Path(root)
    for index, part in enumerate(parts):
        cursor = cursor / part
        try:
            mode = cursor.lstat().st_mode
        except OSError:
            return None
        if stat.S_ISLNK(mode):
            return None
        if index < len(parts) - 1 and not stat.S_ISDIR(mode):
            return None
        if index == len(parts) - 1 and not stat.S_ISREG(mode):
            return None
    return cursor


def _check_theme_asset(asset, payload, extra, registry, where):
    """投稿预检和 ZIP 验收共用宿主资源规则，入口文档与附加片段的限额不同。"""
    suffix = Path(asset).suffix.lower()
    web = registry['themes']['packageSchema'].get('webResources', {})
    if extra and suffix in web.get('textExtensions', ()):
        check(len(payload) <= web['maxTextBytes'], f'{where}/{asset}: text asset exceeds size limit')
        if suffix == '.json':
            strict_loads(payload, f'{where}/{asset}')
    if suffix in {'.html', '.htm', '.css', '.js', '.mjs', '.svg', '.txt'}:
        try: text = payload.decode('utf-8')
        except UnicodeDecodeError as error: raise ValueError(f'{where}/{asset}: theme source must be UTF-8') from error
        if suffix != '.txt':
            check(not re.search(r'\b(?:fetch|XMLHttpRequest|WebSocket|EventSource|importScripts)\s*\(', text),
                  f'{where}/{asset}: network APIs are forbidden in theme assets')
            check(not re.search(r'\b(?:eval|Function)\s*\(', text),
                  f'{where}/{asset}: dynamic code evaluation is forbidden')


def _read_package(root, manifest, registry, where, report):
    is_theme = manifest.get('kind') == 'theme'
    level = None if is_theme else manifest['level']
    policy = registry['themes'] if is_theme else registry['levels'][str(level)]
    name = f"{manifest['id']}-{manifest['version']}.zip"
    relative = f'packages/{name}'
    package_relative = Path('packages') / name
    path = _safe_source_file(root, package_relative)
    if path is None:
        if not (root / package_relative).exists():
            raise ValueError(f'{where}: missing {relative}')
        raise ValueError(f'{where}: missing or linked {relative}')
    raw = path.read_bytes()
    check(len(raw) <= registry['limits']['maxPackageBytes'], f'{where}: package exceeds size limit')
    if report is not None:
        report['packageBytes'] = len(raw); report['sha256'] = sha256(raw)
    try: package = ZipFile(BytesIO(raw))
    except BadZipFile as error: raise ValueError(f'{where}: invalid ZIP ({error})') from error
    with package:
        infos = package.infolist(); names = [info.filename for info in infos]
        check(len(names) == len(set(names)), f'{where}: duplicate ZIP entries')
        check('plugin.json' in names and policy['entry'] in names, f'{where}: missing manifest or entry')
        check(len(infos) <= (registry.get('themes', {}).get('maxAssets', 0) + 2 if is_theme else 2),
              f'{where}: too many files in package')
        for info in infos: _zip_info(info, info.filename, where)
        check(package.testzip() is None, f'{where}: ZIP CRC mismatch')
        manifest_bytes = package.read('plugin.json'); entry_bytes = package.read(policy['entry'])
        check(len(manifest_bytes) <= registry['limits']['maxManifestBytes'], f'{where}: plugin.json exceeds size limit')
        check(len(entry_bytes) <= policy['maxEntryBytes'], f'{where}: {policy["entry"]} exceeds size limit')
        packaged = strict_loads(manifest_bytes, f'{where}/plugin.json')
        check(packaged == manifest, f'{where}: package manifest differs from the index')
        assets = check_theme(entry_bytes, manifest['id'], f'{where}/theme.json',
                             manifest=manifest, registry=registry) if is_theme else set()
        resource_names = {name for name in names if name.startswith('background/') or name.startswith('ui/')}
        check(set(names) == {'plugin.json', policy['entry']} | resource_names and assets == resource_names,
              f'{where}: ZIP may contain only plugin.json, theme.json and background/ui assets')
        check(len(resource_names) <= registry['themes']['maxAssets'], f'{where}: too many theme assets')
        definition = strict_loads(entry_bytes, where) if is_theme else {}
        bg = definition.get('background') or {}
        extra = set(definition.get('ui', {}).get('assets', []))
        for asset in resource_names:
            payload = package.read(asset)
            limit = registry['themes']['maxBackgroundBytes'] if asset == bg.get('image') else registry['themes']['maxAssetBytes']
            check(0 < len(payload) <= limit, f'{where}/{asset}: asset size exceeds limit')
            source_asset = _safe_source_file(root, Path('plugins') / manifest['id'] / Path(*asset.split('/')))
            check(source_asset is not None and source_asset.read_bytes() == payload,
                  f'{where}/{asset}: package asset differs from plugin source')
            _check_theme_asset(asset, payload, asset in extra, registry, where)
    source_path = _safe_source_file(root, Path('plugins') / manifest['id'] / 'plugin.json')
    check(source_path is not None, f'{where}: missing or linked plugins/{manifest["id"]}/plugin.json')
    check(source_path.read_bytes() == manifest_bytes,
          f'{where}: package plugin.json must be byte-identical to the source manifest')
    source_entry = _safe_source_file(root, Path('plugins') / manifest['id'] / policy['entry'])
    check(source_entry is not None and source_entry.read_bytes() == entry_bytes,
          f'{where}: package entry must be byte-identical to the source')
    if is_theme:
        payload = entry_bytes
    elif level == 4:
        try: text = entry_bytes.decode('utf-8')
        except UnicodeDecodeError as error: raise ValueError(f'{where}: plugin.js must be UTF-8') from error
        check(not text.startswith('\ufeff') and bool(text.strip()), f'{where}: plugin.js must be non-empty UTF-8 without BOM')
    else:
        check_wasm(entry_bytes, level, f'{where}/{policy["entry"]}', manifest.get('compat') == 'api3')
    if report is not None: report['manifestSha256'] = sha256(manifest_bytes)
    return raw, manifest_bytes, entry_bytes


def _afdian_url(value, where):
    # 规则以宿主 PluginMarket.cs 的 AfdianPersonalPage 为准：https、默认端口、
    # 无 userinfo/query/fragment、主机只能是 afdian.com；/a/<slug> 允许一个尾斜杠，
    # 返回去掉尾斜杠的规范地址（与宿主返回值一致）。
    check(isinstance(value, str) and 0 < len(value.strip()) <= 200, f'{where}: invalid URL')
    target = urlsplit(value.strip())
    check(target.scheme == 'https' and target.hostname in AFDIAN_HOSTS
          and target.port in (None, 443) and not target.username and not target.password,
          f'{where}: must use the HTTPS Afdian personal-page hosts')
    check(not target.query and not target.fragment, f'{where}: query/fragment is not allowed')
    path = target.path
    check(re.fullmatch(r'/a/[A-Za-z0-9_-]{1,64}/?', path) is not None,
          f'{where}: must be an Afdian personal page path')
    return 'https://afdian.com' + path.rstrip('/')


def _git_updated_at(root, relative):
    try:
        result = subprocess.run(['git', '-C', str(root), 'log', '-1', '--format=%cI', '--', relative],
                                capture_output=True, text=True, timeout=15)
    except (OSError, subprocess.SubprocessError):
        return None
    if result.returncode != 0:
        return None
    value = result.stdout.strip()
    return value or None


def _local_image_refs(readme_text):
    refs = re.findall(r'!\[[^\]]*\]\(([^)\s]+)(?:\s+"[^"]*")?\)', readme_text)
    local = []
    for ref in refs:
        target = ref.strip('<>')
        if re.match(r'^(?:https?:|data:)', target, re.I):
            check(target.lower().startswith('https://'), 'README images must use HTTPS links')
            continue
        local.append(target.split('?', 1)[0].split('#', 1)[0])
    return local


def _infer_market_category(provides):
    if 'task.tick@1' in provides or any(hook.startswith('app.') for hook in provides):
        return 'automation'
    if any(hook in provides for hook in ('agent.tool@1', 'chat.generate@1', 'chat.search@1')):
        return 'models'
    if 'chat.received@1' in provides and 'chat.prompt@1' in provides:
        return 'memory'
    if any(hook.startswith('chat.') for hook in provides):
        return 'chat'
    return 'utilities'


def _display(root, plugin_dir, manifest):
    """Build the expected display metadata; the index must match this except updatedAt.

    updatedAt is validated separately: absence is accepted (generator may run where git
    metadata is unavailable), but a present timestamp must equal the source commit time.
    """
    plugin_id = manifest['id']
    meta = {}
    meta_file = plugin_dir / V5_DISPLAY
    if meta_file.exists():
        check(not meta_file.is_symlink(), f'plugins/{plugin_id}/{V5_DISPLAY}: symlink is forbidden')
        raw = meta_file.read_bytes()
        check(len(raw) <= DISPLAY_LIMIT, f'plugins/{plugin_id}/{V5_DISPLAY}: exceeds size limit')
        meta = strict_loads(raw, f'plugins/{plugin_id}/{V5_DISPLAY}')
        check(isinstance(meta, dict) and set(meta) <= {'readme', 'images', 'donation', 'category'},
              f'plugins/{plugin_id}/{V5_DISPLAY}: unknown field')
    display = {}
    is_theme = manifest.get('kind') == 'theme'
    if 'category' in meta:
        check(not is_theme and isinstance(meta['category'], str) and
              meta['category'] in MARKET_CATEGORIES['categories'],
              f'plugins/{plugin_id}/{V5_DISPLAY}: invalid plugin category')
    if not is_theme:
        display['category'] = (meta.get('category') or MARKET_CATEGORIES['existing'].get(plugin_id) or
                               _infer_market_category(manifest.get('provides', {})))
    readme_name = meta.get('readme', 'README.md')
    check(isinstance(readme_name, str) and readme_name, 'readme must be a file name')
    check('/' not in readme_name and '\\' not in readme_name and '..' not in readme_name,
          'readme must be a plain file name')
    check(readme_name.lower().endswith('.md'), 'readme must be a Markdown file')
    readme_path = plugin_dir / readme_name
    readme_text = ''
    if readme_path.exists():
        check(not readme_path.is_symlink(), f'plugins/{plugin_id}/{readme_name}: symlink is forbidden')
        raw = readme_path.read_bytes()
        check(len(raw) <= README_LIMIT, f'plugins/{plugin_id}/{readme_name}: exceeds 64 KiB')
        try:
            readme_text = raw.decode('utf-8')
        except UnicodeDecodeError as error:
            raise ValueError(f'plugins/{plugin_id}/{readme_name}: invalid UTF-8') from error
        if readme_text.startswith('\ufeff'):
            readme_text = readme_text[1:]
        display['readme'] = {
            'path': f'plugins/{plugin_id}/{readme_name}',
            'sha256': sha256(raw),
            'bytes': len(raw),
        }
    images = meta.get('images', [])
    check(isinstance(images, list) and len(images) <= MAX_IMAGES, 'images must be a short array')
    check(len(set(images)) == len(images), 'images must be unique')
    rendered = []
    for relative in images:
        check(isinstance(relative, str) and relative, 'image path must be a string')
        check(not relative.startswith('/') and '\\' not in relative
              and '..' not in relative.split('/') and relative == posixpath.normpath(relative),
              f'image path must stay inside the plugin directory: {relative}')
        suffix = Path(relative).suffix.lower()
        check(suffix in IMAGE_MEDIA, f'unsupported image extension: {relative}')
        path = plugin_dir / relative
        check(path.is_file() and not path.is_symlink(), f'missing or linked image: {relative}')
        raw = path.read_bytes()
        check(len(raw) <= IMAGE_LIMIT, f'image exceeds 2 MiB: {relative}')
        media = IMAGE_MEDIA[suffix]
        check(raw.startswith(IMAGE_MAGIC[media]), f'image magic does not match {media}: {relative}')
        if media == 'image/gif':
            check(raw.startswith(b'GIF87a') or raw.startswith(b'GIF89a'), f'invalid GIF: {relative}')
        rendered.append({
            'path': f'plugins/{plugin_id}/{relative}',
            'sha256': sha256(raw),
            'bytes': len(raw),
            'media': media,
        })
    if rendered:
        display['images'] = rendered
    if readme_text:
        declared = {posixpath.normpath(item) for item in images}
        for reference in _local_image_refs(readme_text):
            normal = posixpath.normpath(unquote(reference))
            check(not normal.startswith('../') and normal != '..',
                  f'README image escapes the plugin directory: {reference}')
            check(normal in declared,
                  f'README references an undeclared image (add it to {V5_DISPLAY}.images): {reference}')
    donation = meta.get('donation')
    if donation is not None:
        check(isinstance(donation, dict) and set(donation) == {'afdian'},
              'donation must contain only the afdian field')
        normalized = _afdian_url(donation['afdian'], f'plugins/{plugin_id}/{V5_DISPLAY}.donation.afdian')
        display['donation'] = {'afdian': normalized}
    return display


def check_v5_entry(root, entry, registry, seen, legacy_ids, report):
    where = V5_INDEX
    check(isinstance(entry, dict), f'{where}: entry must be an object')
    check(set(entry) <= V5_ENTRY_KEYS | {'DiscussionIssue'} and V5_ENTRY_KEYS <= set(entry),
          f'{where}: entry must contain manifest, manifestSha256, package and display')
    issue = entry.get('DiscussionIssue', 0)
    check(type(issue) is int and 0 <= issue <= 2147483647, 'invalid DiscussionIssue')
    manifest = entry['manifest']
    check_v5_manifest(manifest, registry, f'{where}/{entry.get("manifest", {}).get("id", "?")}')
    plugin_id = manifest['id']
    version = manifest['version']
    check(re.fullmatch(r'[a-fA-F0-9]{64}', str(entry['manifestSha256'])),
          f'{where}.{plugin_id}: manifestSha256 must be a SHA-256')
    package = entry['package']
    check(isinstance(package, dict) and set(package) == V5_PACKAGE_KEYS,
          f'{where}.{plugin_id}.package: invalid fields')
    name = f'{plugin_id}-{version}.zip'
    expected_path = f'packages/{name}'
    check(package['path'] == expected_path, f'{where}.{plugin_id}.package: path must be {expected_path}')
    check(package['download'] == PREFIX + name,
          f'{where}.{plugin_id}.package: download must use the repository package URL')
    check(type(package['bytes']) is int and package['bytes'] > 0,
          f'{where}.{plugin_id}.package: bytes must be positive')
    check(str(package['sha256']).lower() == str(package['sha256']),
          f'{where}.{plugin_id}.package: sha256 must be lowercase hex')
    check(re.fullmatch(r'[a-f0-9]{64}', str(package['sha256'])),
          f'{where}.{plugin_id}.package: sha256 must be a lowercase SHA-256')
    report.update({'catalog': V5_INDEX, 'id': plugin_id, 'version': version,
                   **({'kind': 'theme'} if manifest.get('kind') == 'theme' else {'level': manifest['level']}),
                   'runtime': manifest['runtime'], 'entry': manifest['entry'],
                   'package': expected_path,
                   'provides': sorted((manifest.get('provides') or {}).keys()),
                   'calls': list(manifest.get('calls') or []),
                   'dataAccess': list(manifest.get('dataAccess') or [])})
    payload = _read_package(root, manifest, registry, f'{where}.{plugin_id}', report)
    raw, manifest_bytes, _entry_bytes = payload
    check(report['sha256'] == package['sha256'], f'{where}.{plugin_id}.package: SHA-256 mismatch')
    check(report['packageBytes'] == package['bytes'], f'{where}.{plugin_id}.package: byte size mismatch')
    check(report['manifestSha256'] == entry['manifestSha256'],
          f'{where}.{plugin_id}.manifestSha256: does not match the packaged manifest')
    plugin_dir = root / 'plugins' / plugin_id
    expected_display = _display(root, plugin_dir, manifest)
    actual_display = dict(entry['display'])
    updated_at = actual_display.pop('updatedAt', None)
    # 已发布的旧目录可能还没有分类，等 CI 重建后会补齐。
    if 'category' not in actual_display:
        expected_display.pop('category', None)
    check(actual_display == expected_display,
          f'{where}.{plugin_id}.display: does not match market metadata')
    if updated_at is not None:
        check(isinstance(updated_at, str) and ISO_TIME.fullmatch(updated_at) is not None,
              f'{where}.{plugin_id}.display.updatedAt: must be an ISO-8601 timestamp')
        from_git = _git_updated_at(root, f'plugins/{plugin_id}/plugin.json')
        check(from_git is not None,
              f'{where}.{plugin_id}.display.updatedAt: cannot be verified without git metadata')
        check(updated_at == from_git,
              f'{where}.{plugin_id}.display.updatedAt: must equal the plugin source commit time')
    donation = expected_display.get('donation', {}).get('afdian')
    if report is not None:
        report['donation'] = donation
    key = (plugin_id, tuple(int(part) for part in version.split('.')))
    check(key not in seen, f'{where}: duplicate plugin id and version')
    seen.add(key)


def _catalog_entries(root, name, api, legacy_ids, seen):
    data = (root / name).read_bytes()
    check(len(data) <= 256 * 1024, f'{name} exceeds launcher download limit')
    entries = strict_loads(data, name)
    check(isinstance(entries, list), f'{name} must contain a JSON array')
    catalog_ids = set()
    for index, entry in enumerate(entries, 1):
        try:
            plugin_id = entry['Id']
            check(plugin_id not in catalog_ids, 'duplicate Id in catalog')
            catalog_ids.add(plugin_id)
            legacy_ids.add(plugin_id)
            check_entry(root, entry, api, seen, name == 'index-personas.json')
        except Exception as error:
            raise ValueError(f'{name} entry {index}: {error}') from error


# ---------------------------------------------------------------------------
# Pure-data sticker packs (whale-sticker-pack/1 / index-stickers.json)
# ---------------------------------------------------------------------------

def _sticker_text(value, limit, where, required=False):
    check(isinstance(value, str), f'{where}: must be a string')
    check(len(value) <= limit, f'{where}: exceeds {limit} characters')
    try:
        value.encode('utf-8')
    except UnicodeEncodeError as error:
        raise ValueError(f'{where}: invalid Unicode text') from error
    check(STICKER_UNSAFE_TEXT.search(value) is None,
          f'{where}: control and bidirectional control characters are forbidden')
    if required:
        check(bool(value.strip()), f'{where}: must not be empty')


def _sticker_check_manifest(manifest, where):
    check(isinstance(manifest, dict) and set(manifest) == STICKER_MANIFEST_KEYS,
          f'{where}: fields are missing or unknown')
    check(manifest['format'] == STICKER_PACK_FORMAT, f'{where}.format: unsupported format')
    check(isinstance(manifest['id'], str) and STICKER_ID.fullmatch(manifest['id']) is not None,
          f'{where}.id: invalid id')
    _sticker_text(manifest['name'], 64, f'{where}.name', required=True)
    _sticker_text(manifest['author'], 64, f'{where}.author', required=True)
    check(isinstance(manifest['version'], str)
          and STICKER_VERSION.fullmatch(manifest['version']) is not None,
          f'{where}.version: must be three numeric parts with no leading zero')
    _sticker_text(manifest['category'], 20, f'{where}.category', required=True)
    category = manifest['category']
    check(category == category.strip() and STICKER_CATEGORY.fullmatch(category) is not None,
          f'{where}.category: must be a safe classification without markup or paths')
    _sticker_text(manifest['description'], 500, f'{where}.description')
    _sticker_text(manifest['license'], 200, f'{where}.license', required=True)
    image_count = manifest['imageCount']
    check(type(image_count) is int and 1 <= image_count <= STICKER_MAX_IMAGES,
          f'{where}.imageCount: must be an integer from 1 to {STICKER_MAX_IMAGES}')
    check(type(manifest['vectorVersion']) is int and manifest['vectorVersion'] == 1,
          f'{where}.vectorVersion: must be 1')
    check(type(manifest['dictionaryVersion']) is int and manifest['dictionaryVersion'] == 1,
          f'{where}.dictionaryVersion: must be 1')
    files = manifest['files']
    check(isinstance(files, list) and len(files) == image_count,
          f'{where}.files: item count must equal imageCount')
    names = set()
    hashes = set()
    for index, entry in enumerate(files):
        label = f'{where}.files[{index}]'
        check(isinstance(entry, dict) and set(entry) == STICKER_FILE_KEYS,
              f'{label}: invalid fields')
        name, digest = entry['file'], entry['sha256']
        check(isinstance(name, str) and STICKER_IMAGE_NAME.fullmatch(name) is not None,
              f'{label}.file: invalid image path or extension')
        check(isinstance(digest, str) and STICKER_SHA256.fullmatch(digest) is not None,
              f'{label}.sha256: must be a lowercase SHA-256')
        check(name not in names, f'{label}.file: duplicate image path')
        check(digest not in hashes, f'{label}.sha256: image SHA-256 values must be unique')
        names.add(name)
        hashes.add(digest)
    return hashes


def _sticker_check_semantics(semantics, hashes, where):
    check(isinstance(semantics, dict) and set(semantics) == hashes,
          f'{where}: must contain exactly one object for every manifest image')
    for digest in sorted(hashes):
        label = f'{where}[{digest}]'
        metadata = semantics[digest]
        check(isinstance(metadata, dict) and set(metadata) <= STICKER_SEMANTICS_KEYS,
              f'{label}: invalid metadata or unknown field')
        check(metadata.get('source') == 'pack', f'{label}.source: must be "pack"')
        if 'summary' in metadata:
            _sticker_text(metadata['summary'], 240, f'{label}.summary')
        if 'meaning' in metadata:
            _sticker_text(metadata['meaning'], 480, f'{label}.meaning')
        summary = metadata.get('summary') if isinstance(metadata.get('summary'), str) else ''
        meaning = metadata.get('meaning') if isinstance(metadata.get('meaning'), str) else ''
        check(bool(summary.strip() or meaning.strip()),
              f'{label}: summary or meaning must not be empty')
        for field in STICKER_TERM_FIELDS:
            if field not in metadata:
                continue
            values = metadata[field]
            check(isinstance(values, list) and len(values) <= 16,
                  f'{label}.{field}: must be an array of at most 16 strings')
            for index, value in enumerate(values):
                _sticker_text(value, 56, f'{label}.{field}[{index}]', required=True)
        if 'intensity' in metadata:
            intensity = metadata['intensity']
            check(type(intensity) is int and 1 <= intensity <= 5,
                  f'{label}.intensity: must be an integer from 1 to 5')
        if 'enabled' in metadata:
            check(type(metadata['enabled']) is bool, f'{label}.enabled: must be a boolean')


def _sticker_check_vectors(vectors, hashes, where):
    check(isinstance(vectors, dict) and set(vectors) == hashes,
          f'{where}: market submissions must contain one vector for every image')
    for digest in sorted(hashes):
        label = f'{where}[{digest}]'
        vector = vectors[digest]
        check(isinstance(vector, dict) and set(vector) == {'version', 'values'},
              f'{label}: must contain only version and values')
        check(type(vector['version']) is int and vector['version'] == 1,
              f'{label}.version: must be 1')
        values = vector['values']
        check(isinstance(values, dict), f'{label}.values: must be an object')
        for key, value in values.items():
            check(isinstance(key, str) and bool(key), f'{label}.values: vector key must not be empty')
            check(type(value) in (int, float) and math.isfinite(value) and value > 0,
                  f'{label}.values.{key}: must be a finite positive number')


def _sticker_check_zip_layout(raw, infos, where):
    check(len(raw) >= 22 and raw[-22:-18] == b'PK\x05\x06',
          f'{where}: standard ZIP EOCD is required')
    eocd = len(raw) - 22
    u16 = lambda offset: int.from_bytes(raw[offset:offset + 2], 'little')
    u32 = lambda offset: int.from_bytes(raw[offset:offset + 4], 'little')
    check(u16(eocd + 4) == 0 and u16(eocd + 6) == 0 and u16(eocd + 8) == u16(eocd + 10),
          f'{where}: split archives and inconsistent entry counts are forbidden')
    check(u16(eocd + 10) == len(infos), f'{where}: central directory entry count differs')
    check(u16(eocd + 20) == 0, f'{where}: ZIP comments are not allowed')
    central_start = u32(eocd + 16)
    central_size = u32(eocd + 12)
    check(central_start + central_size == eocd, f'{where}: central directory boundary is invalid')
    ranges = []
    for info in infos:
        offset = info.header_offset
        check(offset + 30 <= central_start and raw[offset:offset + 4] == b'PK\x03\x04',
              f'{where}: invalid local ZIP header')
        flags = u16(offset + 6)
        method = u16(offset + 8)
        check(flags == info.flag_bits and method == info.compress_type,
              f'{where}: local ZIP header differs from central directory')
        check((flags & ~0x80E) == 0, f'{where}: unsupported ZIP flags')
        check(method in (0, 8), f'{where}: only stored and deflated ZIP entries are allowed')
        local_name_len = u16(offset + 26)
        local_extra_len = u16(offset + 28)
        data_start = offset + 30 + local_name_len + local_extra_len
        check(data_start <= central_start, f'{where}: local ZIP header is truncated')
        check(info.filename.isascii(), f'{where}: ZIP entry names must be ASCII')
        expected_name = info.filename.encode('ascii', 'strict')
        check(raw[offset + 30:offset + 30 + local_name_len] == expected_name,
              f'{where}: local ZIP filename differs from central directory')
        if not flags & 0x8:
            check(u32(offset + 14) == info.CRC
                  and u32(offset + 18) == info.compress_size
                  and u32(offset + 22) == info.file_size,
                  f'{where}: local ZIP sizes differ from central directory')
        data_end = data_start + info.compress_size
        check(data_end <= central_start, f'{where}: compressed ZIP entry exceeds its boundary')
        entry_end = data_end
        if flags & 0x8:
            has_signature = data_end + 4 <= central_start and raw[data_end:data_end + 4] == b'PK\x07\x08'
            descriptor = data_end + (4 if has_signature else 0)
            check(descriptor + 12 <= central_start, f'{where}: ZIP data descriptor is truncated')
            check(u32(descriptor) == info.CRC
                  and u32(descriptor + 4) == info.compress_size
                  and u32(descriptor + 8) == info.file_size,
                  f'{where}: ZIP data descriptor differs from central directory')
            entry_end = descriptor + 12
        ranges.append((offset, entry_end))
    ranges.sort()
    check(bool(ranges) and ranges[0][0] == 0, f'{where}: data before the first ZIP entry is forbidden')
    for index in range(1, len(ranges)):
        check(ranges[index][0] == ranges[index - 1][1],
              f'{where}: ZIP entries must be contiguous and must not overlap')
    check(ranges[-1][1] == central_start, f'{where}: bytes between entries and directory are forbidden')


def _sticker_read_package(root, name, where):
    match = STICKER_PACKAGE_NAME.fullmatch(name)
    check(match is not None, f'{where}: invalid package filename')
    path_value = _safe_source_file(root, Path(STICKER_DIR) / name)
    if path_value is None:
        raise ValueError(f'{where}: missing or linked {STICKER_DIR}/{name}')
    check(0 < path_value.stat().st_size <= STICKER_MAX_PACKAGE,
          f'{where}: package must be within 16 MiB')
    raw = path_value.read_bytes()
    check(0 < len(raw) <= STICKER_MAX_PACKAGE, f'{where}: package must be within 16 MiB')
    try:
        package = ZipFile(BytesIO(raw))
    except BadZipFile as error:
        raise ValueError(f'{where}: invalid ZIP ({error})') from error
    with package:
        infos = package.infolist()
        names = [info.filename for info in infos]
        check(len(names) == len(set(names)), f'{where}: duplicate ZIP entries are forbidden')
        check(STICKER_CORE_FILES <= set(names), f'{where}: missing manifest.json, semantics.json or vectors.json')
        check(len(infos) <= STICKER_MAX_IMAGES + 3, f'{where}: too many files in package')
        total = 0
        for info in infos:
            _zip_info(info, info.filename, where)
            check(info.compress_type in (0, 8),
                  f'{where}: only stored and deflated ZIP entries are allowed')
            check(not info.is_dir(), f'{where}: directories are not allowed in the ZIP')
            total += info.file_size
        check(total <= STICKER_MAX_UNCOMPRESSED, f'{where}: uncompressed total exceeds 32 MiB')
        _sticker_check_zip_layout(raw, infos, where)
        try:
            check(package.testzip() is None, f'{where}: ZIP CRC mismatch')
        except (BadZipFile, RuntimeError) as error:
            raise ValueError(f'{where}: invalid ZIP ({error})') from error

        def read_entry(entry_name, limit):
            info = package.getinfo(entry_name)
            check(info.file_size <= limit, f'{where}/{entry_name}: exceeds size limit')
            data = package.read(info)
            check(len(data) == info.file_size, f'{where}/{entry_name}: decompressed length mismatch')
            return data

        manifest_bytes = read_entry('manifest.json', STICKER_MAX_MANIFEST_BYTES)
        manifest = strict_loads(manifest_bytes, f'{where}/manifest.json')
        hashes = _sticker_check_manifest(manifest, f'{where}/manifest.json')
        semantics = strict_loads(
            read_entry('semantics.json', STICKER_MAX_SEMANTICS_BYTES),
            f'{where}/semantics.json',
        )
        _sticker_check_semantics(semantics, hashes, f'{where}/semantics.json')
        vectors = strict_loads(
            read_entry('vectors.json', STICKER_MAX_VECTORS_BYTES),
            f'{where}/vectors.json',
        )
        _sticker_check_vectors(vectors, hashes, f'{where}/vectors.json')

        expected = STICKER_CORE_FILES | {entry['file'] for entry in manifest['files']}
        check(set(names) == expected,
              f'{where}: ZIP may contain only manifest.json, semantics.json, vectors.json and declared images')
        images = {}
        for entry in manifest['files']:
            data = read_entry(entry['file'], STICKER_MAX_IMAGE_BYTES)
            check(0 < len(data) <= STICKER_MAX_IMAGE_BYTES,
                  f'{where}/{entry["file"]}: image must be between 1 byte and 4 MiB')
            check(sha256(data) == entry['sha256'],
                  f'{where}/{entry["file"]}: SHA-256 differs from manifest')
            images[entry['file']] = data
    check(manifest['id'] == match.group(1) and manifest['version'] == match.group(2),
          f'{where}: filename must match manifest id/version')
    return {
        'manifest': manifest,
        'images': images,
        'bytes': len(raw),
        'sha256': sha256(raw),
    }


def _sticker_catalog_item(package):
    manifest = package['manifest']
    item = {key: value for key, value in manifest.items() if key != 'files'}
    item['animatedCount'] = sum(entry['file'].endswith('.gif') for entry in manifest['files'])
    for entry in manifest['files']:
        if not entry['file'].endswith('.png'):
            continue
        image = package['images'][entry['file']]
        if len(image) <= STICKER_MAX_PREVIEW_BYTES:
            item['preview'] = 'data:image/png;base64,' + base64.b64encode(image).decode('ascii')
            break
    item['package'] = {
        'path': f"{STICKER_DIR}/{manifest['id']}-{manifest['version']}.zip",
        'bytes': package['bytes'],
        'sha256': package['sha256'],
    }
    return item


def _sticker_source_entries(root):
    directory = root / STICKER_DIR
    if not directory.exists():
        return {}
    mode = directory.lstat().st_mode
    check(stat.S_ISDIR(mode) and not stat.S_ISLNK(mode), f'{STICKER_DIR}/ must be a real directory')
    latest = {}
    authors = {}
    for package_file in sorted(directory.iterdir()):
        mode = package_file.lstat().st_mode
        check(stat.S_ISREG(mode) and not stat.S_ISLNK(mode),
              f'{STICKER_DIR}/{package_file.name}: only fixed-version ZIP files are allowed')
        where = f'{STICKER_DIR}/{package_file.name}'
        package = _sticker_read_package(root, package_file.name, where)
        manifest = package['manifest']
        package_id = manifest['id']
        if package_id in authors:
            check(authors[package_id] == manifest['author'],
                  f'{where}: versions of one id must keep the same author')
        else:
            authors[package_id] = manifest['author']
        current = latest.get(package_id)
        version = tuple(int(part) for part in manifest['version'].split('.'))
        if current is None or version > current[0]:
            latest[package_id] = (version, _sticker_catalog_item(package))
    return {package_id: value[1] for package_id, value in sorted(latest.items())}


def check_sticker_catalog(root, report):
    expected = _sticker_source_entries(root)
    path = root / STICKER_INDEX
    if path.is_symlink():
        raise ValueError(f'{STICKER_INDEX}: symlink is forbidden')
    if not path.is_file():
        check(not expected, f'{STICKER_INDEX}: missing generated catalog for sticker packs')
        return 0
    raw = path.read_bytes()
    check(len(raw) <= STICKER_INDEX_LIMIT, f'{STICKER_INDEX}: exceeds 8 MiB')
    catalog = strict_loads(raw, STICKER_INDEX)
    check(isinstance(catalog, dict) and set(catalog) == {'format', 'items'},
          f'{STICKER_INDEX}: must contain only format and items')
    check(catalog['format'] == STICKER_CATALOG_FORMAT,
          f'{STICKER_INDEX}: unsupported format')
    check(isinstance(catalog['items'], list), f'{STICKER_INDEX}: items must be an array')
    seen = set()
    for index, item in enumerate(catalog['items']):
        label = f'{STICKER_INDEX}.items[{index}]'
        check(isinstance(item, dict), f'{label}: must be an object')
        package_id = item.get('id')
        check(isinstance(package_id, str) and STICKER_ID.fullmatch(package_id) is not None,
              f'{label}.id: invalid id')
        check(package_id not in seen, f'{STICKER_INDEX}: duplicate id {package_id}')
        seen.add(package_id)
        package = item.get('package')
        check(isinstance(package, dict) and set(package) == STICKER_CATALOG_PACKAGE_KEYS,
              f'{label}.package: invalid fields')
        version = item.get('version')
        check(isinstance(version, str) and STICKER_VERSION.fullmatch(version) is not None,
              f'{label}.version: invalid version')
        expected_path = f'{STICKER_DIR}/{package_id}-{version}.zip'
        check(package.get('path') == expected_path,
              f'{label}.package.path: must be {expected_path}')
        check(type(package.get('bytes')) is int and 0 < package['bytes'] <= STICKER_MAX_PACKAGE,
              f'{label}.package.bytes: invalid byte size')
        check(isinstance(package.get('sha256'), str)
              and STICKER_SHA256.fullmatch(package['sha256']) is not None,
              f'{label}.package.sha256: invalid SHA-256')
        if 'preview' in item:
            preview = item['preview']
            check(isinstance(preview, str) and preview.startswith('data:image/png;base64,'),
                  f'{label}.preview: must be a PNG data URL')
            try:
                decoded = base64.b64decode(preview.split(',', 1)[1], validate=True)
            except (ValueError, binascii.Error) as error:
                raise ValueError(f'{label}.preview: invalid base64') from error
            check(0 < len(decoded) <= STICKER_MAX_PREVIEW_BYTES,
                  f'{label}.preview: image exceeds 32 KiB')
        check(package_id in expected, f'{label}: package is missing from {STICKER_DIR}/')
        check(item == expected[package_id],
              f'{label}: catalog item does not match generated package data')
        report_entry = {
            'catalog': STICKER_INDEX,
            'kind': 'sticker-pack',
            'id': package_id,
            'version': version,
            'author': item['author'],
            'imageCount': item['imageCount'],
            'animatedCount': item['animatedCount'],
            'package': expected_path,
            'sha256': package['sha256'],
            'packageBytes': package['bytes'],
        }
        if report is not None:
            report.append(report_entry)
    missing = sorted(set(expected) - seen)
    check(not missing, f'{STICKER_INDEX}: missing entries for {", ".join(missing)}')
    return len(catalog['items'])


def _v5_source_entries(root, registry):
    """Source dirs that should be present in index-v5 (a missing ZIP means draft)."""
    expected = {}
    plugins = root / 'plugins'
    if not plugins.exists():
        return expected
    try:
        mode = plugins.lstat().st_mode
    except OSError:
        return expected
    check(stat.S_ISDIR(mode) and not stat.S_ISLNK(mode), 'plugins/ must be a real directory')
    for directory in sorted(plugins.iterdir()):
        try:
            mode = directory.lstat().st_mode
        except OSError:
            continue
        if stat.S_ISLNK(mode):
            raise ValueError(f'plugins/{directory.name}: plugin directory cannot be a link')
        if not stat.S_ISDIR(mode):
            continue
        manifest_file = _safe_source_file(root, Path('plugins') / directory.name / 'plugin.json')
        if manifest_file is None:
            continue
        try:
            manifest = strict_loads(manifest_file.read_bytes(), f'plugins/{directory.name}/plugin.json')
        except ValueError:
            # Invalid JSON cannot even prove it is a whale-plugin/1 source; legacy validator
            # and CI still see the file, but it cannot contribute an index entry.
            continue
        if not isinstance(manifest, dict) or manifest.get('format') != registry['format']:
            continue
        plugin_id = manifest.get('id')
        version = manifest.get('version')
        if not isinstance(plugin_id, str) or not isinstance(version, str):
            continue
        package_file = _safe_source_file(root, Path('packages') / f'{plugin_id}-{version}.zip')
        if package_file is not None:
            expected[plugin_id] = version
    return expected


def check_v5_catalog(root, registry, seen, legacy_ids, report):
    path = root / V5_INDEX
    if not path.exists():
        return
    raw = path.read_bytes()
    check(len(raw) <= V5_INDEX_LIMIT, f'{V5_INDEX} exceeds 256 KiB')
    entries = strict_loads(raw, V5_INDEX)
    check(isinstance(entries, list), f'{V5_INDEX} must contain a JSON array')
    ids = set()
    actual = {}
    for record in entries:
        try:
            report_entry = {}
            check_v5_entry(root, record, registry, seen, legacy_ids, report_entry)
            plugin_id = report_entry['id']
            check(plugin_id not in ids, f'{V5_INDEX}: duplicate Id {plugin_id}')
            ids.add(plugin_id)
            actual[plugin_id] = report_entry['version']
            if report is not None:
                report['entries'].append(report_entry)
        except Exception as error:
            label = '?'
            if isinstance(record, dict) and isinstance(record.get('manifest'), dict):
                label = record['manifest'].get('id', '?')
            raise ValueError(f'{V5_INDEX} entry {label}: {error}') from error
    expected = _v5_source_entries(root, registry)
    # Allow the pre-sync catalog and the rebuilt catalog for the archived release.
    if expected.get('addressing-guard') == '2.0.0' and 'addressing-guard' not in actual:
        del expected['addressing-guard']
    missing = sorted(set(expected) - set(actual))
    check(not missing, f'{V5_INDEX}: missing entries for {", ".join(missing)}')
    extra = sorted(set(actual) - set(expected))
    check(not extra, f'{V5_INDEX}: entries without a source package: {", ".join(extra)}')
    for plugin_id, version in expected.items():
        check(actual[plugin_id] == version,
              f'{V5_INDEX}: version for {plugin_id} is out of sync (expected {version})')


def validate(root=ROOT, report=None):
    """Validate current whale-plugin/1 and sticker-pack catalogs. Returns entry count."""
    retired = [name for name in ('index.json', 'index-v2.json', 'index-v3.json', 'index-v4.json')
               if (root / name).exists()]
    check(not retired, f'retired executable catalogs must be removed: {", ".join(retired)}')
    seen = set()
    legacy_ids = set()
    stickers = []
    if report is not None:
        report.setdefault('entries', [])
        report['stickers'] = stickers
        report['legacy'] = 0
    # 旧目录保持原样供已发布客户端使用，不再进入当前生成与校验链。
    if (root / 'index-personas.json').exists():
        _catalog_entries(root, 'index-personas.json', 1, legacy_ids, seen)
        if report is not None:
            report['legacy'] = len(seen)
    if (root / V5_INDEX).exists():
        check_v5_catalog(root, protocol(root), seen, legacy_ids, report)
    sticker_count = check_sticker_catalog(root, stickers)
    return len(seen) + sticker_count


def report(root=ROOT):
    """Machine report consumed by the market security CI."""
    output = {'ok': True, 'errors': [], 'entries': [], 'stickers': [], 'legacy': 0}
    try:
        validate(root, output)
    except Exception as error:  # noqa: BLE001 - report every static failure, never crash CI parser
        output['ok'] = False
        output['errors'].append({'path': None, 'code': 'validation_error', 'message': str(error)})
    output['counts'] = {
        'legacy': output.get('legacy', 0),
        'v5': len(output['entries']),
        'stickers': len(output['stickers']),
    }
    return output


if __name__ == '__main__':
    import sys

    argv = sys.argv[1:]
    root = Path('.')
    if '--root' in argv:
        index = argv.index('--root')
        check(index + 1 < len(argv), '--root requires a directory')
        root = Path(argv[index + 1])
    if '--json' in argv:
        result = report(root.resolve())
        # The machine report is the only stdout output; diagnostics stay on stderr.
        sys.stdout.write(json.dumps(result, ensure_ascii=False) + '\n')
        raise SystemExit(0 if result['ok'] else 1)
    print(f'Validated {validate(root)} market entries.')
