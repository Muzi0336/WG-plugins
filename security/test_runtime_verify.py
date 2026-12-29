import hashlib
import json
from pathlib import Path
import tempfile
import unittest

try:
    from . import runtime_verify
except ImportError:
    import runtime_verify


class RuntimeVerifyTests(unittest.TestCase):
    def setUp(self):
        self.temporary = tempfile.TemporaryDirectory()
        self.addCleanup(self.temporary.cleanup)
        self.root = Path(self.temporary.name)
        (self.root / 'packages').mkdir()
        (self.root / 'security').mkdir()
        package = self.root / 'packages/sample-1.0.0.zip'
        package.write_bytes(b'package bytes')
        self.index = [{
            'manifest': {
                'format': 'whale-plugin/1',
                'id': 'sample',
                'version': '1.0.0',
                'level': 4,
                'entry': 'plugin.js',
                'provides': {'tool.run@1': {'mode': 'tool', 'scope': 'manual'}},
                'calls': [],
            },
            'manifestSha256': 'a' * 64,
            'package': {
                'path': 'packages/sample-1.0.0.zip',
                'sha256': hashlib.sha256(package.read_bytes()).hexdigest(),
                'bytes': package.stat().st_size,
            },
        }]
        (self.root / 'index-v5.json').write_text(json.dumps(self.index), encoding='utf-8')
        self.pin = {
            'repository': 'Muzi0336/whale_girl',
            'commit': 'b' * 40,
            'image': 'node:24-bookworm-slim@sha256:' + 'c' * 64,
            'harness': {
                'state': 'pending',
                'adapter_sha256': 'd' * 64,
            },
            'verification': {},
        }
        (self.root / 'security/plugin-runtime.json').write_text(json.dumps(self.pin), encoding='utf-8')
        for name in ('README.md', 'GATE.md'):
            (self.root / 'security' / name).write_text(
                '<!-- runtime-pin-status:start -->\nold\n<!-- runtime-pin-status:end -->\n',
                encoding='utf-8',
            )

    def test_collects_only_executable_entries_and_verifies_package_hash(self):
        entries = runtime_verify.collect_entries(self.root)
        self.assertEqual([entry['id'] for entry in entries], ['sample'])
        self.assertEqual(entries[0]['entry'], 'plugin.js')
        (self.root / 'packages/sample-1.0.0.zip').write_bytes(b'changed')
        with self.assertRaisesRegex(ValueError, 'differ from index-v5'):
            runtime_verify.collect_entries(self.root)

    def test_verify_and_record_update_pin_evidence_and_docs(self):
        def fake_isolate(entries, packages, runtime, pin, docker):
            self.assertTrue(docker())
            self.assertEqual(pin['harness']['state'], 'verified')
            mounted = json.loads((self.root / 'security/plugin-runtime.json').read_text(encoding='utf-8'))
            self.assertEqual(mounted['harness']['state'], 'verified')
            self.assertEqual(entries[0]['id'], 'sample')
            self.assertEqual((packages / 'sample-1.0.0.zip').read_bytes(), b'package bytes')
            return {
                'schema': 1,
                'status': 'passed',
                'entries': [{
                    'id': 'sample',
                    'version': '1.0.0',
                    'level': 4,
                    'status': 'passed',
                    'sha256': entries[0]['sha256'],
                    'manifestSha256': entries[0]['manifestSha256'],
                }],
            }

        output = self.root / 'output'
        report, code = runtime_verify.verify(
            self.root,
            output,
            runtime=Path('runtime'),
            isolate_fn=fake_isolate,
            docker_fn=lambda: True,
        )
        self.assertEqual(code, 0)
        self.assertEqual(report['result']['status'], 'passed')
        restored = json.loads((self.root / 'security/plugin-runtime.json').read_text(encoding='utf-8'))
        self.assertEqual(restored['harness']['state'], 'pending')
        runtime_verify.record(self.root, output / 'runtime-verification.json')
        pin = json.loads((self.root / 'security/plugin-runtime.json').read_text(encoding='utf-8'))
        self.assertEqual(pin['harness']['state'], 'verified')
        record = self.root / pin['verification']['bootstrap_record']
        self.assertTrue(record.is_file())
        readme = (self.root / 'security/README.md').read_text(encoding='utf-8')
        self.assertIn('`verified`', readme)
        self.assertIn('(verification/', readme)

    def test_blocked_runtime_reports_preserve_oom_evidence_and_restore_pin(self):
        evidence = {'exit_code': 137, 'oom_killed': True, 'memory_limit_bytes': 268435456}

        def fail(*args, **kwargs):
            raise runtime_verify.isolated.Blocked('isolation_oom', 'sample@1.0.0 OOMKilled=true', evidence)

        output = self.root / 'output'
        pin = self.root / 'security/plugin-runtime.json'
        original = pin.read_bytes()
        report, code = runtime_verify.verify(self.root, output, runtime=Path('runtime'), isolate_fn=fail)
        self.assertEqual(code, 2)
        self.assertEqual(pin.read_bytes(), original)
        result = report['result']
        self.assertEqual(result['status'], 'blocked')
        self.assertEqual(result['error']['code'], 'runtime_verification_failed')
        self.assertEqual(result['error']['isolation_code'], 'isolation_oom')
        self.assertEqual(result['error']['container'], evidence)
        self.assertEqual(runtime_verify.read_json(output / 'isolation-report.json'), result)
        self.assertEqual(runtime_verify.read_json(output / 'runtime-verification.json')['result'], result)

    def test_record_rejects_pin_changed_after_verification(self):
        output = self.root / 'output'
        report, _ = runtime_verify.verify(
            self.root,
            output,
            runtime=Path('runtime'),
            isolate_fn=lambda entries, packages, runtime, pin, docker: {'status': 'passed', 'entries': entries},
            docker_fn=lambda: True,
        )
        pin_path = self.root / 'security/plugin-runtime.json'
        pin_path.write_text(json.dumps({**self.pin, 'commit': 'e' * 40}), encoding='utf-8')
        with self.assertRaisesRegex(ValueError, 'pin changed'):
            runtime_verify.record(self.root, output / 'runtime-verification.json')


if __name__ == '__main__':
    unittest.main()
