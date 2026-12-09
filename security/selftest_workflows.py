"""Static self-checks for the market workflows.

These checks catch the dangerous pull_request_target patterns that would let a
candidate run with privileges or inject its text into a shell. They are not a
substitute for review; they only fail on known-bad shapes.
"""
import json
from pathlib import Path
import re
import sys

ROOT = Path(__file__).resolve().parents[1]
WORKFLOWS = ROOT / '.github/workflows'
DANGEROUS_EVENT_TEXT = re.compile(r'\$\{\{\s*github\.event\.(pull_request|issue|comment)\.'
                                  r'(title|body|head\.label|head\.ref|user\.login\s*\}\}\s*[\'"`]?)')


def text(name):
    raw = (WORKFLOWS / name).read_text(encoding='utf-8')
    # 注释不是执行面：只看真正会执行的配置行，避免把说明文字当成危险模式。
    return '\n'.join(line for line in raw.splitlines() if not line.lstrip().startswith('#'))


def fail(message):
    raise SystemExit('workflow self-check failed: ' + message)


def main():
    security = text('security.yml')
    if 'pull_request_target' not in security:
        fail('security.yml must stay on pull_request_target with a trusted base')
    if re.search(r'github\.event\.pull_request\.head\.(ref|label)', security):
        fail('security.yml must never checkout or reference the candidate head ref/label')
    if re.search(r'ref:\s*\$\{\{\s*github\.event\.pull_request\.head\.', security):
        fail('security.yml must not checkout the candidate head')
    if 'GH_READ_TOKEN' in security.split('isolate:', 1)[-1]:
        fail('isolation job must not receive a repository token')
    isolate = security.split('isolate:', 1)[-1].split('attest:', 1)[0]
    if not re.search(r'permissions:\s*\{\s*\}', isolate):
        fail('isolation job must declare permissions: {}')
    for forbidden in ('secrets.', 'github.token'):
        if forbidden in isolate:
            fail('isolation job must not reference ' + forbidden)
    if re.search(r'actions/checkout@[^\n]*\n(?:[^\n]*\n){0,4}[^\n]*ref:\s*\$\{\{\s*github\.event\.pull_request', isolate):
        fail('isolation job must not checkout the candidate')
    if DANGEROUS_EVENT_TEXT.search(security):
        fail('candidate-controlled text must be passed via env, never interpolated into shell')
    if 'attest-subjects/*.zip' not in security:
        fail('attestation must bind the explicit package list, not an arbitrary path')
    if 'pull-requests: read' not in security:
        fail('the static job needs pull-requests: read to list PR changed files')
    if 'node --check security/harness/run.cjs' not in security:
        fail('the trusted static job must syntax-check the isolation adapter')
    attest = security.split('attest:', 1)[-1]
    isolation_download = attest.split('name: security-isolation-${{ github.run_id }}', 1)[-1].split('      - ', 1)[0]
    if 'path: ${{ runner.temp }}/gate/isolated' not in isolation_download:
        fail('attestation must download the isolation report into the directory it consumes')
    if '--isolation' not in attest:
        fail('attestation must consume the isolation report, not just the static report')
    if 'trusted/security/attest_subjects.py' not in attest:
        fail('attestation must run the trusted-base copy of attest_subjects.py')
    if 'actions/checkout' in attest:
        fail('attestation must not execute workspace code; it only needs trusted artifacts')
    if "steps.gate.outputs.mode == 'submission'" not in attest:
        fail('maintenance pushes must skip attestation explicitly instead of failing')

    selftest = text('security-selftest.yml')
    if 'secrets.' in selftest:
        fail('selftest is maintenance CI and must not use secrets')
    if 'pull_request_target' in selftest:
        fail('selftest must not run as a privileged candidate job')
    if 'security/harness/selftest.cjs' not in selftest:
        fail('selftest must exercise the isolation adapter self-test')
    pin = json.loads((ROOT / 'security/plugin-runtime.json').read_text(encoding='utf-8'))
    if f"ref: {pin.get('commit')}" not in selftest:
        fail('selftest host checkout must match the pinned runtime commit')
    if f"repository: {pin.get('repository')}" not in selftest:
        fail('selftest host checkout must use the pinned public mirror')

    runtime_verify = text('runtime-verify.yml')
    verify_job = runtime_verify.split('verify:', 1)[-1].split('record:', 1)[0]
    if 'permissions: {}' not in verify_job:
        fail('runtime verification must execute without repository permissions')
    for forbidden in ('secrets.', 'github.token', 'GH_TOKEN', 'GH_READ_TOKEN'):
        if forbidden in verify_job:
            fail('runtime verification job must not receive ' + forbidden)
    if 'actions/checkout' in verify_job:
        fail('runtime verification job must consume prepared data, not checkout a branch')
    record_job = runtime_verify.split('record:', 1)[-1]
    if "if: github.event_name == 'workflow_dispatch'" not in record_job:
        fail('runtime pin updates must only run from an explicit manual verification')
    checkouts = runtime_verify.count('uses: actions/checkout@v4')
    if checkouts != runtime_verify.count('GIT_DEFAULT_HASH: sha256'):
        fail('every runtime-verify checkout must use the repository SHA-256 object format')

    for name in ('validate.yml', 'index.yml'):
        body = text(name)
        if 'pull_request' in body and not re.search(r'github\.event\.pull_request\.base\.ref', body):
            fail(name + ' PR path must checkout the trusted base branch symbolically')
        if name == 'index.yml' and not re.search(r'- uses: actions/checkout@v4\n        if: github\.event_name == \'pull_request\'', body):
            fail('index.yml must not try to checkout empty PR metadata on branch pushes')
        if 'cp -a candidate/.git' in body:
            fail(name + ' must not copy candidate git metadata into the trusted work copy')
        if 'find "candidate/' not in body:
            fail(name + ' must reject symlinked candidate data paths')
    print('workflow self-checks passed: trusted base, no candidate execution in privileged jobs')


if __name__ == '__main__':
    main()
