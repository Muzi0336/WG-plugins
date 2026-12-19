"""Trusted static gate for whale-plugin/1 market submissions.

Runs from the trusted base checkout only. The candidate branch is downloaded as
data (market JSON/ZIP/README/image bytes) into a temporary directory; no
candidate script, workflow, validator, build tool or test is executed/imported.

v5 and sticker entries are derived from candidate data with the trusted base
`scripts/build-index.js`; candidate-supplied catalogs are never trusted.
Isolation of executable levels happens later in a separate job with no token,
no secrets and no candidate checkout.

Not an antivirus result; never claims a plugin is harmless.
"""
import argparse
import contextlib
import hashlib
import json
import os
import shutil
import uuid
from pathlib import Path
import re
import subprocess
import sys
import tempfile
from io import BytesIO
from urllib.error import HTTPError, URLError
from zipfile import BadZipFile, ZipFile

TRUSTED = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(TRUSTED))
sys.path.insert(0, str(TRUSTED / 'security'))
from audit import COMMIT, REPOSITORY, api, fetch, is_zero_oid, json_data, referenced_packages, safe_path, snapshot  # noqa: E402

CATALOG = 'index-v5.json'
STICKER_CATALOG = 'index-stickers.json'
FROZEN_CATALOGS = {'index.json', 'index-v2.json', 'index-v3.json', 'index-v4.json'}
PACKAGE_NAME = re.compile(r'([a-z][a-z0-9-]{0,47})-(\d+\.\d+\.\d+(?:\.\d+)?)\.zip', re.ASCII)
PACKAGE_PATH = re.compile(r'packages/([a-z][a-z0-9-]{0,47})-(\d+\.\d+\.\d+(?:\.\d+)?)\.zip', re.ASCII)
STICKER_ID_PATTERN = r'[a-z][a-z0-9-]{0,47}'
STICKER_VERSION_PATTERN = r'(?:0|[1-9]\d{0,8})\.(?:0|[1-9]\d{0,8})\.(?:0|[1-9]\d{0,8})'
STICKER_PACKAGE_PATH = re.compile(
    rf'sticker-packs/({STICKER_ID_PATTERN})-({STICKER_VERSION_PATTERN})\.zip\Z', re.ASCII)
PLUGIN_DATA = re.compile(
    r'(plugins/[a-z][a-z0-9-]{0,47}/|packages/|provenance/|discussion-issues\.json$|index-v5\.json$)',
    re.ASCII,
)
STICKER_DATA = re.compile(
    rf'(?:sticker-packs/{STICKER_ID_PATTERN}-{STICKER_VERSION_PATTERN}\.zip$|index-stickers\.json$)',
    re.ASCII,
)
ALLOWED_DATA = re.compile(rf'(?:{PLUGIN_DATA.pattern}|{STICKER_DATA.pattern})', re.ASCII)
GENERATED_CATALOG = re.compile(
    r'(discussion-issues\.json$|index\.json$|index-v[2-4]\.json$|index-v5\.json$|index-stickers\.json$)', re.ASCII)
MAINTENANCE = re.compile(r'(security/|\.github/|docs/|scripts/|tests/|examples/|\.gitignore$|\.gitattributes$|README\.md$|AGENTS\.md$|validate\.py$|test_validate\.py$|protocol\.json$|index[^/]*\.json$)', re.ASCII)
MAX_FILES = 500
LEVELS = {1: 'wasm', 2: 'wasm', 3: 'wasm', 4: 'javascript', 'theme': 'static-theme'}


class GateError(Exception):
    def __init__(self, code, message):
        super().__init__(message)
        self.code = code


def check(condition, code, message):
    if not condition:
        raise GateError(code, message)


@contextlib.contextmanager
def temp_root():
    """Workspace-configurable scratch dir; never a privileged or candidate path."""
    base = Path(os.environ.get('MARKET_GATE_TMP') or tempfile.gettempdir())
    work = base / ('whale-gate-' + uuid.uuid4().hex)
    work.mkdir(parents=True)
    try:
        yield work
    finally:
        shutil.rmtree(work, ignore_errors=True)


def safe_env():
    # 只给 Python/Node 本身需要的变量；不传 GH_READ_TOKEN、密钥或仓库凭据。
    return {key: os.environ[key] for key in ('PATH', 'SystemRoot', 'TEMP', 'TMP', 'PYTHONUTF8') if key in os.environ}


def validator(root):
    """Run the trusted base validator against candidate data only."""
    command = [sys.executable, str(TRUSTED / 'validate.py'), '--root', str(root), '--json']
    try:
        child = subprocess.run(command, cwd=str(TRUSTED), capture_output=True, text=True, timeout=300, env=safe_env())
    except subprocess.TimeoutExpired:
        raise GateError('validator_timeout', 'trusted validator timed out')
    except OSError as error:
        raise GateError('validator_unavailable', 'trusted validator could not start: %s' % error)
    try:
        data = json.loads(child.stdout)
    except ValueError:
        raise GateError('validator_interface_not_ready',
                        'validate.py --root/--json is not available; refusing to parse human logs or run candidate code')
    check(isinstance(data, dict) and isinstance(data.get('entries'), list) and isinstance(data.get('ok'), bool),
          'validator_interface_not_ready', 'validator JSON is missing ok/entries')
    return data


def generate_index(root):
    """Derive v5 and sticker catalogs with trusted build-index code.

    Candidate-supplied generated catalogs are deleted first and never trusted.
    """
    (root / CATALOG).unlink(missing_ok=True)
    (root / STICKER_CATALOG).unlink(missing_ok=True)
    script = TRUSTED / 'scripts/build-index.js'
    check(script.is_file(), 'trusted_build_missing', 'trusted scripts/build-index.js is missing')
    try:
        child = subprocess.run(['node', str(script), '--root', str(root), '--out', str(root)],
                               cwd=str(root), capture_output=True, text=True,
                               encoding='utf-8', errors='replace',
                               timeout=180, env=safe_env())
    except subprocess.TimeoutExpired:
        raise GateError('index_generation_timeout', 'trusted index generation timed out')
    except OSError as error:
        raise GateError('index_generation_failed', 'node is required to derive index-v5: %s' % error)
    check(child.returncode == 0, 'index_generation_failed',
          'trusted build-index failed: ' + ((child.stderr or child.stdout or '').strip()[-240:]))
    check((root / CATALOG).is_file() and not (root / CATALOG).is_symlink(),
          'index_generation_failed', 'trusted build-index did not produce index-v5.json')
    check((root / STICKER_CATALOG).is_file() and not (root / STICKER_CATALOG).is_symlink(),
          'index_generation_failed', 'trusted build-index did not produce index-stickers.json')


def trusted_protocol(base_repo, commit):
    """protocol.json comes from the trusted base commit, never from the candidate."""
    check(REPOSITORY.fullmatch(base_repo) and COMMIT.fullmatch(commit), 'invalid_target', 'invalid policy target')
    try:
        raw = fetch(f'https://raw.githubusercontent.com/{base_repo}/{commit}/protocol.json', 256 * 1024)
        data = json_data(raw)
    except (HTTPError, URLError, OSError, ValueError) as error:
        raise GateError('protocol_policy_missing',
                        'trusted base protocol.json is missing or unreadable: %s' % str(error)[:120])
    registry = data.get('registry') if isinstance(data.get('registry'), dict) else data
    check(isinstance(registry, dict) and isinstance(registry.get('levels'), dict)
          and isinstance(registry.get('limits'), dict)
          and registry.get('format') in (None, 'whale-plugin/1'),
          'protocol_policy_missing', 'trusted base protocol.json lacks levels/limits or has a foreign format')
    return registry


def snapshot_limits(protocol_data):
    """Carry the protocol's data limits into the read-only candidate snapshot."""
    limits = dict(protocol_data.get('limits') or {})
    themes = protocol_data.get('themes') or {}
    if isinstance(themes, dict):
        for key in ('maxAssetBytes', 'maxBackgroundBytes'):
            value = themes.get(key)
            if isinstance(value, int) and value > 0:
                limits[key] = value
    return limits


def read_changed_files(path):
    if path is None:
        return None
    raw = json_data(path.read_text(encoding='utf-8'))
    check(isinstance(raw, list) and len(raw) <= MAX_FILES, 'change_too_large', 'invalid or oversized changed-file list')
    paths = []
    for item in raw:
        name = item.get('filename') if isinstance(item, dict) else None
        safe_path(name)
        status = item.get('status') if isinstance(item, dict) else None
        check(status in ('added', 'modified', 'removed', 'renamed', 'copied', 'changed'), 'invalid_compare',
              'invalid changed-file status')
        paths.append((name, 'removed' if status == 'removed' else status))
    return paths


def compare_paths(base_repo, base, ref):
    if base is None:
        return None
    check(REPOSITORY.fullmatch(base_repo) and COMMIT.fullmatch(base) and COMMIT.fullmatch(ref),
          'invalid_target', 'invalid repository/commit')
    try:
        data = api(f'repos/{base_repo}/compare/{base}...{ref}')
    except Exception as error:  # fork commits are not comparable on the base repo
        raise GateError('compare_unavailable',
                        'changed-file list is required for this PR (fork compare failed: %s)' % str(error)[:120])
    files = data.get('files')
    check(isinstance(files, list), 'invalid_compare', 'compare API returned no file list')
    check(len(files) <= MAX_FILES, 'change_too_large', 'too many changed files for one submission')
    return [(item['filename'], 'removed' if item.get('status') == 'removed' else item.get('status'))
            for item in files if safe_path(item.get('filename'))]


def _deletion_objection(path, referenced, root):
    """已发布数据默认不可删；只有候选里没有任何目录再引用时才放行。

    plugins/ 下的源码仍然一律不可删（删源码不等于撤回，属于丢实现）。
    """
    if path.startswith('plugins/'):
        return 'published plugin source cannot be deleted in a submission: ' + path
    if root is None:
        return 'published plugin data cannot be deleted without candidate data: ' + path
    if path.startswith('packages/'):
        if Path(path).name in referenced:
            return 'published package is still referenced and cannot be deleted: ' + path
        return None
    package = Path(path).with_suffix('.zip').name
    if package in referenced or (root / 'packages' / package).exists():
        return 'published provenance cannot be deleted while its package is still referenced: ' + path
    return None


def classify(paths, root=None):
    if paths is None:
        return 'maintenance'
    plugin_data = [path for path, _ in paths
                   if PLUGIN_DATA.search(path) and not GENERATED_CATALOG.search(path)]
    sticker_data = [path for path, _ in paths
                    if STICKER_DATA.search(path) and not GENERATED_CATALOG.search(path)]
    maintenance = [path for path, _ in paths
                   if MAINTENANCE.search(path) and not ALLOWED_DATA.search(path)]
    generated = [path for path, _ in paths if GENERATED_CATALOG.search(path)]
    unknown = [path for path, _ in paths
               if path not in plugin_data and path not in sticker_data
               and path not in maintenance and path not in generated]
    if unknown:
        raise GateError('outside_allowed_scope', 'changed path outside submission scope: ' + unknown[0])
    if plugin_data and maintenance or sticker_data and maintenance or plugin_data and sticker_data:
        raise GateError('mixed_change_scope', 'plugin submission and repository maintenance must be separate pull requests')
    for path, status in paths:
        if status == 'removed' and STICKER_PACKAGE_PATH.fullmatch(path):
            raise GateError('deletion_forbidden',
                            'published sticker pack cannot be deleted: ' + path)
    removed = [(path, status) for path, status in paths
               if status == 'removed' and re.match(r'(packages/|provenance/|plugins/)', path)]
    if removed:
        referenced = referenced_packages(root) if root is not None else set()
        for path, _ in removed:
            objection = _deletion_objection(path, referenced, root)
            if objection:
                raise GateError('deletion_forbidden', objection)
    if sticker_data:
        return 'sticker-submission'
    return 'submission' if plugin_data else 'maintenance'


def reject_changed_frozen_catalogs(root, base, paths):
    """Legacy catalogs are kept for old clients and must stay byte-for-byte frozen."""
    for path, status in paths or []:
        if path not in FROZEN_CATALOGS:
            continue
        current = root / path
        previous = base / path if base is not None else None
        if (status == 'removed' or previous is None or not previous.is_file()
                or not current.is_file() or current.read_bytes() != previous.read_bytes()):
            raise GateError('frozen_catalog_changed', 'legacy catalog is frozen: ' + path)


def base_entries(root):
    if not (root / CATALOG).exists():
        return {}
    data = validator(root)
    return {(entry.get('id'), entry.get('version')): entry for entry in data['entries']}


def immutable(candidate_entries, base_root, root=None):
    if base_root is None:
        return
    if root is not None:
        # 与 classify 同一套规则的第二道闸：base 里已发布的包/溯源只有在候选
        # 任何目录都不再引用时才允许消失。
        referenced = referenced_packages(root)
        for old in (base_root / 'packages').glob('*.zip'):
            if (root / 'packages' / old.name).is_file():
                continue
            if old.name in referenced:
                raise GateError('deletion_forbidden',
                                'published package is still referenced and cannot be deleted: ' + old.name)
        for old in (base_root / 'provenance').glob('*.json'):
            if (root / 'provenance' / old.name).is_file():
                continue
            package = old.name[:-len('.json')] + '.zip'
            if package in referenced or (root / 'packages' / package).exists():
                raise GateError('deletion_forbidden',
                                'published provenance cannot be deleted while its package is still referenced: ' + old.name)
    old = base_entries(base_root)
    for entry in candidate_entries:
        key = (entry.get('id'), entry.get('version'))
        before = old.get(key)
        if before and before.get('sha256') != entry.get('sha256'):
            raise GateError('immutable_version', 'same id/version cannot replace a published package')
        for other, published in old.items():
            if other[0] == entry['id']:
                def parts(value):
                    return tuple(int(piece) for piece in str(value).split('.'))
                if parts(entry['version']) < parts(published['version']):
                    raise GateError('version_rollback', 'version rollback is forbidden')


def _sticker_package_metadata(root):
    """Read bounded identity metadata from sticker-packs/ without executing data."""
    directory = root / 'sticker-packs'
    if not directory.exists():
        return {}
    check(not directory.is_symlink() and directory.is_dir(),
          'invalid_package', 'sticker-packs must be an ordinary directory')
    found = {}
    for file in sorted(directory.iterdir()):
        check(STICKER_PACKAGE_PATH.fullmatch('sticker-packs/' + file.name) is not None,
              'invalid_package', 'invalid sticker package path: ' + file.name)
        check(file.is_file() and not file.is_symlink(),
              'invalid_package', 'sticker package must be an ordinary file: ' + file.name)
        check(0 < file.stat().st_size <= 16 * 1024 * 1024,
              'package_too_large', 'sticker package exceeds 16 MiB: ' + file.name)
        raw = file.read_bytes()
        check(0 < len(raw) <= 16 * 1024 * 1024,
              'package_too_large', 'sticker package exceeds 16 MiB: ' + file.name)
        try:
            with ZipFile(BytesIO(raw)) as package:
                info = package.getinfo('manifest.json')
                check(info.file_size <= 128 * 1024,
                      'manifest_too_large', 'sticker manifest exceeds 128 KiB: ' + file.name)
                check(info.flag_bits & 1 == 0
                      and (info.external_attr >> 16) & 0o170000 != 0o120000,
                      'invalid_package', 'encrypted or linked sticker manifest is forbidden: ' + file.name)
                manifest = json_data(package.read(info))
        except (BadZipFile, KeyError, ValueError, OSError, RuntimeError) as error:
            raise GateError('invalid_package',
                            'invalid sticker package metadata: %s (%s)' % (file.name, error))
        check(isinstance(manifest, dict), 'invalid_package',
              'invalid sticker manifest metadata: ' + file.name)
        value = (manifest.get('id'), manifest.get('version'), manifest.get('author'))
        check(isinstance(value[0], str) and isinstance(value[1], str)
              and re.fullmatch(STICKER_ID_PATTERN, value[0], re.ASCII) is not None
              and re.fullmatch(STICKER_VERSION_PATTERN, value[1], re.ASCII) is not None
              and isinstance(value[2], str) and value[2].strip(),
              'invalid_package', 'invalid sticker identity metadata: ' + file.name)
        check('sticker-packs/%s-%s.zip' % (value[0], value[1]) == 'sticker-packs/' + file.name,
              'invalid_package', 'sticker filename must match manifest: ' + file.name)
        found['sticker-packs/' + file.name] = {
            'id': value[0],
            'version': value[1],
            'parts': tuple(int(part) for part in value[1].split('.')),
            'author': value[2],
            'bytes': raw,
        }
    return found


def sticker_immutable(candidate_entries, base_root, root=None):
    """Published sticker ZIPs are immutable; updates use the same author and a newer version."""
    if base_root is None or root is None:
        return
    old_directory = base_root / 'sticker-packs'
    if not old_directory.exists():
        return
    check(not old_directory.is_symlink() and old_directory.is_dir(),
          'invalid_package', 'base sticker-packs must be an ordinary directory')
    for old in sorted(old_directory.iterdir()):
        path = 'sticker-packs/' + old.name
        current = root / path
        check(current.is_file() and not current.is_symlink(), 'deletion_forbidden',
              'published sticker pack cannot be deleted: ' + path)
        check(old.is_file() and not old.is_symlink(), 'invalid_package',
              'base sticker package must be an ordinary file: ' + path)
        check(current.read_bytes() == old.read_bytes(), 'immutable_version',
              'published sticker pack cannot be changed: ' + path)
    before = _sticker_package_metadata(base_root)
    after = _sticker_package_metadata(root)
    for path, old in before.items():
        current = after.get(path)
        check(current is not None, 'deletion_forbidden',
              'published sticker pack cannot be deleted: ' + path)
        check(current['bytes'] == old['bytes'], 'immutable_version',
              'published sticker pack cannot be changed: ' + path)
    old_latest = {}
    for old in before.values():
        previous = old_latest.get(old['id'])
        if previous is None or old['parts'] > previous['parts']:
            old_latest[old['id']] = old
    for path, current in after.items():
        if path in before:
            continue
        previous = old_latest.get(current['id'])
        if previous is None:
            continue
        check(current['author'] == previous['author'], 'author_changed',
              'sticker pack author must stay unchanged for ' + current['id'])
        check(current['parts'] > previous['parts'], 'version_rollback',
              'updated sticker pack must use a higher version: ' + current['id'])
    current_paths = {entry.get('package') for entry in candidate_entries}
    for path in current_paths:
        check(path in after, 'invalid_entry', 'sticker catalog references a missing package')


def verify_sticker_entries(root, entries):
    """Recheck the exact package bytes bound to the trusted-derived sticker catalog."""
    verified = []
    for entry in entries:
        path = entry.get('package')
        check(isinstance(path, str) and STICKER_PACKAGE_PATH.fullmatch(path),
              'invalid_entry', 'invalid sticker package path')
        file = root / path
        check(file.is_file() and not file.is_symlink(), 'invalid_package',
              'sticker package must be an ordinary file')
        raw = file.read_bytes()
        check(0 < len(raw) <= 16 * 1024 * 1024, 'package_too_large',
              'sticker package exceeds 16 MiB')
        check(len(raw) == entry.get('packageBytes'), 'package_size_mismatch',
              'sticker package size differs from catalog')
        check(hashlib.sha256(raw).hexdigest() == entry.get('sha256'), 'package_hash_mismatch',
              'sticker package sha256 differs from catalog')
        verified.append({
            'id': entry['id'],
            'version': entry['version'],
            'author': entry['author'],
            'imageCount': entry['imageCount'],
            'animatedCount': entry['animatedCount'],
            'package': path,
            'sha256': entry['sha256'],
            'packageBytes': entry['packageBytes'],
        })
    return verified


def verify_package(root, entry, limits=None):
    limits = limits if isinstance(limits, dict) else {}
    max_package = int(limits.get('maxPackageBytes', 16 * 1024 * 1024))
    max_manifest = int(limits.get('maxManifestBytes', 32768))
    name = entry.get('package')
    check(isinstance(name, str) and PACKAGE_PATH.fullmatch(name), 'invalid_entry', 'invalid package path')
    file = root / name
    check(file.is_file() and not file.is_symlink(), 'invalid_package', 'package must be an ordinary file')
    data = file.read_bytes()
    check(len(data) <= max_package, 'package_too_large', 'package exceeds protocol limit')
    check(len(data) == entry.get('packageBytes'), 'package_size_mismatch', 'package size differs from catalog')
    check(hashlib.sha256(data).hexdigest() == entry.get('sha256'), 'package_hash_mismatch',
          'package sha256 differs from catalog')
    is_theme = entry.get('kind') == 'theme'
    wanted = ['plugin.json', entry.get('entry')]
    with ZipFile(BytesIO(data)) as package:
        names = package.namelist()
        if is_theme:
            check(set(wanted) <= set(names) and all(name in wanted or name.startswith(('background/', 'ui/')) for name in names),
                  'unexpected_zip_entries', 'theme packages may only contain background/ui assets')
            check(len(names) <= int((limits.get('themes') or {}).get('maxAssets', 62)) + 2,
                  'too_many_theme_assets', 'theme package contains too many assets')
        else:
            check(sorted(names) == sorted(wanted), 'unexpected_zip_entries',
                  'package must contain exactly plugin.json and the entry file')
        check(len(set(names)) == len(names), 'duplicate_zip_entry', 'duplicate ZIP entries are forbidden')
        for item in package.infolist():
            check(not item.flag_bits & 1, 'encrypted_zip_entry', 'encrypted ZIP entries are forbidden')
            check((item.external_attr >> 16) & 0o170000 != 0o120000, 'symlink_zip_entry', 'symlink entries are forbidden')
        manifest = package.read('plugin.json')
        check(len(manifest) <= max_manifest, 'manifest_too_large', 'manifest exceeds protocol limit')
        check(hashlib.sha256(manifest).hexdigest() == entry.get('manifestSha256'),
              'manifest_hash_mismatch', 'manifest sha256 differs from catalog')
    return data


def verify_entries(root, data, policy_data):
    entries = []
    levels = policy_data['levels']
    limits = policy_data.get('limits') if isinstance(policy_data.get('limits'), dict) else {}
    ids = set()
    for entry in data['entries']:
        check(isinstance(entry, dict), 'invalid_entry', 'invalid entry')
        is_theme = entry.get('kind') == 'theme'
        if is_theme:
            theme_policy = policy_data.get('themes') or {}
            check('level' not in entry and entry.get('runtime') == theme_policy.get('runtime'),
                  'theme_policy_mismatch', 'theme must use standalone theme kind/runtime')
            check(entry.get('entry') == theme_policy.get('entry'), 'theme_entry_mismatch', 'theme entry does not match protocol')
            level = 'theme'
        else:
            level = entry.get('level')
            check(type(level) is int and str(level) in levels and level >= 1,
                  'invalid_level', 'level is not declared in protocol.json; themes use kind=theme')
            check(entry.get('runtime') == levels[str(level)].get('runtime'), 'runtime_mismatch',
                  'runtime does not match protocol level')
            check(entry.get('entry') == levels[str(level)].get('entry'), 'entry_mismatch',
                  'entry file does not match protocol level')
        check(entry.get('id') not in ids, 'duplicate_id', 'duplicate id')
        ids.add(entry.get('id'))
        verify_package(root, entry, limits)
        entries.append({'id': entry['id'], 'version': entry['version'],
                        **({'kind': 'theme'} if is_theme else {'level': level}),
                        'runtime': entry['runtime'], 'entry': entry['entry'],
                        'package': entry['package'], 'sha256': entry['sha256'],
                        'manifestSha256': entry['manifestSha256'],
                        'packageBytes': entry['packageBytes'],
                        'provides': entry.get('provides', []), 'calls': entry.get('calls', []),
                        'dataAccess': entry.get('dataAccess', []),
                        'scan': LEVELS[level]})
    return entries


def subjects(output, entries, root, reported=None):
    """copy every verified package for isolation; signature list may be a subset."""
    directory = output / 'attest-subjects'
    directory.mkdir(parents=True, exist_ok=True)
    verified = output / 'verified-packages'
    verified.mkdir(parents=True, exist_ok=True)
    for entry in entries:
        (verified / f"{entry['id']}-{entry['version']}.zip").write_bytes((root / entry['package']).read_bytes())
    listed = []
    for entry in (reported if reported is not None else entries):
        name = f"{entry['id']}-{entry['version']}.zip"
        check(PACKAGE_NAME.fullmatch(name) is not None, 'invalid_subject_name', 'unsafe attestation subject name')
        (directory / name).write_bytes((root / entry['package']).read_bytes())
        listed.append({'path': f'attest-subjects/{name}', 'sha256': entry['sha256']})
    (output / 'subjects.json').write_text(json.dumps(listed, ensure_ascii=False, indent=2) + '\n', encoding='utf-8')
    return listed


def reject_changed_legacy_packages(root, paths):
    """Frozen archives remain readable, but submissions cannot publish legacy executables."""
    for path, status in paths or []:
        if status == 'removed' or not PACKAGE_PATH.fullmatch(path):
            continue
        with ZipFile(root / path) as package:
            manifests = [item for item in package.infolist() if item.filename == 'plugin.json']
            check(len(manifests) == 1 and manifests[0].file_size <= 32768,
                  'invalid_manifest', 'changed package must contain one bounded plugin.json')
            manifest = json_data(package.read(manifests[0]))
        check(isinstance(manifest, dict) and (
            manifest.get('format') == 'whale-plugin/1'
            or (manifest.get('Api') == 1 and manifest.get('Kind') == 'persona')),
            'legacy_package_frozen', 'legacy executable packages are frozen: ' + path)


def only_changed_packages(entries, paths):
    if paths is None:
        return entries
    changed = {path for path, status in paths if status != 'removed'}
    return [entry for entry in entries if entry['package'] in changed]


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument('--repo', required=True, help='candidate (head) repository')
    parser.add_argument('--ref', required=True)
    parser.add_argument('--base-repo', help='trusted base repository; defaults to --repo')
    parser.add_argument('--base')
    parser.add_argument('--changed-files', type=Path)
    parser.add_argument('--only-changed', action='store_true')
    parser.add_argument('--submitter', default='')
    parser.add_argument('--submitter-id', default='')
    parser.add_argument('--output', required=True, type=Path)
    args = parser.parse_args()
    base_repo = args.base_repo or args.repo
    check(REPOSITORY.fullmatch(args.repo) and REPOSITORY.fullmatch(base_repo) and COMMIT.fullmatch(args.ref),
          'invalid_target', 'invalid audit target')
    output = args.output
    output.mkdir(parents=True, exist_ok=True)
    report = {'schema': 3, 'status': 'failed', 'mode': 'unknown', 'entries': [], 'stickers': [],
              'scope': 'Static gate on candidate data only. Not an antivirus certification.',
              'submitter': args.submitter[:80], 'submitter_id': str(args.submitter_id)[:20],
              'repository': args.repo, 'base_repository': base_repo, 'commit': args.ref, 'base': args.base or None,
              'policy': 'trusted base; candidate code/workflows/scanners never executed'}
    try:
        with temp_root() as directory:
            root = Path(directory) / 'candidate'
            root.mkdir()
            base = None
            if args.base and not is_zero_oid(args.base):
                base = Path(directory) / 'base'
                base.mkdir()
                # P0-3：先取可信 protocol，再让 validator/index 生成看到它。
                protocol_data = trusted_protocol(base_repo, args.base)
                limits = snapshot_limits(protocol_data)
                snapshot(args.repo, args.ref, root, limits=limits)
                snapshot(base_repo, args.base, base, limits=limits)
                for target in (root, base):
                    (target / 'protocol.json').write_text(
                        json.dumps({'registry': protocol_data}, ensure_ascii=False, indent=2) + '\n', encoding='utf-8')
                paths = read_changed_files(args.changed_files) or compare_paths(base_repo, args.base, args.ref)
            else:
                check(args.changed_files is not None, 'maintenance_without_base',
                      'review requires a base commit or an explicit changed-file list')
                protocol_data = trusted_protocol(base_repo, args.ref)
                snapshot(args.repo, args.ref, root, limits=snapshot_limits(protocol_data))
                (root / 'protocol.json').write_text(
                    json.dumps({'registry': protocol_data}, ensure_ascii=False, indent=2) + '\n', encoding='utf-8')
                paths = read_changed_files(args.changed_files)
            mode = classify(paths, root)
            report['mode'] = mode
            # 快照没有 Git 元数据，所有模式都必须从可信脚本派生目录。
            generate_index(root)
            data = validator(root)
            check(data['ok'], 'static_validation_failed',
                  '; '.join(str(item.get('message', ''))[:160] for item in data['errors'][:5])
                  or 'static validation failed')
            if mode == 'maintenance':
                report['entries'] = []
                report['status'] = 'passed'
            elif mode == 'sticker-submission':
                sticker_entries = data.get('stickers') or []
                check(sticker_entries, 'no_sticker_entries',
                      'submission has no derivable whale-sticker-pack/1 entries; refusing an empty result')
                verified = verify_sticker_entries(root, sticker_entries)
                sticker_immutable(verified, base, root)
                report['stickers'] = verified
                report['status'] = 'passed'
            else:
                # P0-1：派生后仍为 0 条说明投稿内容没有被校验，必须 fail closed，不能“空绿”。
                check(data['entries'], 'no_v5_entries',
                      'submission has no derivable whale-plugin/1 entries; refusing an empty green result')
                entries = verify_entries(root, data, protocol_data)
                immutable(entries, base, root)
                reported = only_changed_packages(entries, paths) if args.only_changed else entries
                if not reported:
                    # 仅更新卡片资料也会进入投稿模式；完整复检比空包集合放行或绕过签署更安全。
                    reported = entries
                    report['selection_reason'] = 'no package bytes changed; rechecking all derived entries'
                report['entries'] = entries
                report['subjects'] = subjects(output, entries, root, reported)
                report['status'] = 'passed'
    except GateError as error:
        report['error'] = {'code': error.code, 'message': str(error)[:300]}
        raise
    finally:
        (output / 'security-report.json').write_text(json.dumps(report, ensure_ascii=False, indent=2) + '\n',
                                                     encoding='utf-8')
    check(report['status'] == 'passed', 'gate_blocked',
          (report.get('error') or {}).get('message', 'gate did not pass'))
    print(f"static gate passed ({report['mode']}): {len(report['entries'])} whale-plugin/1 entries, "
          f"{len(report.get('stickers', []))} sticker packs, "
          f"{len(report.get('subjects', []))} attested subjects")
    return 0


if __name__ == '__main__':
    sys.exit(main())
