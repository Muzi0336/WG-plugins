"""Verify the pinned host runtime against every published executable market entry."""
import argparse
import hashlib
import json
from datetime import datetime, timezone
from pathlib import Path
import re
import shutil
import sys
import tempfile

try:
    from . import isolated
except ImportError:
    import isolated

ID = re.compile(r'[a-z][a-z0-9-]{0,47}', re.ASCII)
HASH = re.compile(r'[a-f0-9]{64}', re.ASCII)
RUNNABLE = (1, 2, 3, 4)
MARKER = re.compile(
    r'(?P<prefix><!-- runtime-pin-status:start -->\n)(?P<body>[\s\S]*?)(?P<suffix>\n<!-- runtime-pin-status:end -->)'
)


def read_json(path):
    return json.loads(path.read_text(encoding='utf-8'))


def write_json(path, value):
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(json.dumps(value, ensure_ascii=False, indent=2) + '\n', encoding='utf-8')


def digest(path):
    return hashlib.sha256(path.read_bytes()).hexdigest()


def collect_entries(root):
    index = read_json(root / 'index-v5.json')
    if not isinstance(index, list):
        raise ValueError('index-v5.json must be a list')
    entries = []
    seen = set()
    for item in index:
        if not isinstance(item, dict):
            raise ValueError('index-v5.json contains a non-object entry')
        manifest = item.get('manifest')
        package = item.get('package')
        if not isinstance(manifest, dict) or not isinstance(package, dict):
            raise ValueError('index-v5.json entry is missing manifest/package')
        plugin_id = manifest.get('id')
        version = manifest.get('version')
        level = manifest.get('level')
        if not isinstance(plugin_id, str) or not ID.fullmatch(plugin_id):
            raise ValueError('invalid plugin id in index-v5.json')
        if level not in RUNNABLE:
            continue
        if plugin_id in seen:
            raise ValueError('duplicate executable plugin id: ' + plugin_id)
        seen.add(plugin_id)
        relative = package.get('path')
        if not isinstance(relative, str) or not relative.startswith('packages/'):
            raise ValueError('invalid package path for ' + plugin_id)
        package_path = (root / relative).resolve()
        packages_root = (root / 'packages').resolve()
        if package_path.parent != packages_root or not package_path.is_file() or package_path.is_symlink():
            raise ValueError('unsafe or missing package path for ' + plugin_id)
        package_sha = digest(package_path)
        package_bytes = package_path.stat().st_size
        if package_sha != package.get('sha256') or package_bytes != package.get('bytes'):
            raise ValueError('package bytes differ from index-v5.json: ' + relative)
        provides = manifest.get('provides')
        if not isinstance(provides, dict) or not provides:
            raise ValueError('executable entry declares no providers: ' + plugin_id)
        entries.append({
            'id': plugin_id,
            'version': version,
            'level': level,
            'entry': manifest.get('entry'),
            'package': relative,
            'sha256': package_sha,
            'manifestSha256': item.get('manifestSha256'),
            'executionTimeoutMs': manifest.get('executionTimeoutMs'),
            'provides': sorted(provides),
            'calls': list(manifest.get('calls') or []),
            'dataAccess': list(manifest.get('dataAccess') or []),
        })
    if not entries:
        raise ValueError('index-v5.json has no executable entries to verify')
    return entries


def verify(root, output, runtime=None, fetch_runtime=None,
           isolate_fn=isolated.isolate, docker_fn=isolated.docker_available,
           fetch_fn=isolated.fetch_runtime):
    root = root.resolve()
    output = output.resolve()
    pin_path = root / 'security/plugin-runtime.json'
    pin_bytes = pin_path.read_bytes()
    pin = json.loads(pin_bytes)
    entries = collect_entries(root)
    verified_at = datetime.now(timezone.utc).isoformat().replace('+00:00', 'Z')
    report = {
        'schema': 1,
        'verified_at': verified_at,
        'method': 'GitHub Actions fixed OCI digest; no token/secret in the verification job',
        'repository': pin.get('repository'),
        'host_commit': pin.get('commit'),
        'image': pin.get('image'),
        'pin_sha256': hashlib.sha256(pin_bytes).hexdigest(),
        'adapter_sha256': (pin.get('harness') or {}).get('adapter_sha256'),
        'entry_count': len(entries),
        'result': {'schema': 1, 'status': 'failed', 'entries': []},
    }
    try:
        # The harness refuses pending pins for normal submissions. Runtime
        # verification is the explicit operation allowed to test that pin:
        # hash verification still uses the original file, commit and image.
        runtime_pin = json.loads(json.dumps(pin))
        runtime_pin.setdefault('harness', {})['state'] = 'verified'
        pin_path.write_text(json.dumps(runtime_pin, ensure_ascii=False, indent=2) + '\n', encoding='utf-8')
        try:
            with tempfile.TemporaryDirectory(prefix='runtime-verify-packages-') as directory:
                package_dir = Path(directory)
                for entry in entries:
                    shutil.copyfile(root / entry['package'], package_dir / Path(entry['package']).name)
                runtime_path = runtime
                if runtime_path is None:
                    if fetch_runtime is None:
                        raise ValueError('runtime directory or fetch destination is required')
                    runtime_path = fetch_fn(pin, fetch_runtime)
                result = isolate_fn(entries, package_dir, runtime_path, runtime_pin, docker=docker_fn)
        finally:
            pin_path.write_bytes(pin_bytes)
        if result.get('status') != 'passed':
            raise ValueError('isolation did not return passed')
        report['result'] = result
        code = 0
    except Exception as error:
        failure = (error.report('runtime_verification_failed') if isinstance(error, isolated.Blocked)
                   else {'code': 'runtime_verification_failed', 'message': str(error)[:300]})
        report['result'] = {
            'schema': 1,
            'status': 'blocked',
            'entries': [],
            'error': failure,
        }
        code = 2
    write_json(output / 'runtime-verification.json', report)
    write_json(output / 'isolation-report.json', report['result'])
    summary = {'status': report['result']['status'], 'entries': len(report['result'].get('entries') or [])}
    if 'container' in (report['result'].get('error') or {}):
        summary['error'] = report['result']['error']
    print(json.dumps(summary))
    return report, code


def render_status(pin, record):
    commit = pin['commit']
    state = pin['harness']['state']
    if state == 'verified':
        verified_at = pin['harness'].get('verified_at', 'unknown time')
        return (
            f'`plugin-runtime.json` 固定宿主提交 `{commit}`、依赖文件哈希、适配器 SHA-256 及容器镜像摘要。'
            f'当前 `harness.state` 为 `verified`。{verified_at} 已在固定镜像验证当前市场全部可执行条目，'
            f'记录见[运行验证记录]({record})。'
        )
    previous = (pin.get('verification') or {}).get('bootstrap_record')
    previous_text = f'旧验证记录见[{Path(previous).name}]({previous})，只属于旧提交，不能复用。' if previous else ''
    return (
        f'`plugin-runtime.json` 固定宿主提交 `{commit}`、依赖文件哈希、适配器 SHA-256 及容器镜像摘要。'
        f'当前 `harness.state` 为 `pending`。固定镜像全部重跑通过前不能标记 `verified`；'
        f'{previous_text}'
    )


def record(root, report_path):
    root = root.resolve()
    report = read_json(report_path)
    if report.get('result', {}).get('status') != 'passed':
        raise ValueError('verification report did not pass')
    pin_path = root / 'security/plugin-runtime.json'
    pin_bytes = pin_path.read_bytes()
    if hashlib.sha256(pin_bytes).hexdigest() != report.get('pin_sha256'):
        raise ValueError('runtime pin changed after verification')
    pin = json.loads(pin_bytes)
    if pin.get('commit') != report.get('host_commit') or pin.get('image') != report.get('image'):
        raise ValueError('verification report does not match the current runtime pin')
    verified_at = report['verified_at']
    record_rel = f"security/verification/{verified_at[:10]}-runtime-{pin['commit'][:7]}.json"
    record_path = root / record_rel
    write_json(record_path, report)
    pin['harness']['state'] = 'verified'
    pin['harness']['reason'] = 'Fixed-image runtime verification passed for all current executable market entries.'
    pin['harness']['verified_at'] = verified_at
    pin['harness']['verified_by'] = 'GitHub Actions runtime-verify'
    pin['verification']['image_status'] = 'Verified by GitHub Actions against all current executable market entries.'
    pin['verification']['bootstrap_record'] = record_rel
    write_json(pin_path, pin)
    paragraph = render_status(pin, record_rel.removeprefix('security/'))
    for relative in ('security/README.md', 'security/GATE.md'):
        path = root / relative
        text = path.read_text(encoding='utf-8')
        updated, count = MARKER.subn(lambda match: match.group('prefix') + paragraph + match.group('suffix'), text)
        if count != 1:
            raise ValueError('runtime pin status marker missing or duplicated: ' + relative)
        path.write_text(updated, encoding='utf-8')
    print(json.dumps({'record': record_rel, 'commit': pin['commit']}, ensure_ascii=False))


def main():
    parser = argparse.ArgumentParser()
    sub = parser.add_subparsers(dest='command', required=True)
    verify_parser = sub.add_parser('verify')
    verify_parser.add_argument('--root', type=Path, required=True)
    verify_parser.add_argument('--output', type=Path, required=True)
    verify_parser.add_argument('--runtime', type=Path)
    verify_parser.add_argument('--fetch-runtime', type=Path)
    record_parser = sub.add_parser('record')
    record_parser.add_argument('--root', type=Path, required=True)
    record_parser.add_argument('--report', type=Path, required=True)
    args = parser.parse_args()
    if args.command == 'verify':
        _, code = verify(args.root, args.output, args.runtime, args.fetch_runtime)
        return code
    record(args.root, args.report)
    return 0


if __name__ == '__main__':
    sys.exit(main())
