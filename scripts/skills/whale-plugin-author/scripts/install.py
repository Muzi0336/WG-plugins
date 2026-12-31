"""Atomic, non-overwriting skill install from the official market only. Standard library."""
import argparse, hashlib, json, os, pathlib, re, tempfile
from urllib.parse import quote
from urllib.request import Request, urlopen
REPO = 'Muzi0336/WG-plugins'
PREFIX = 'scripts/skills/whale-plugin-author/'
LIMIT = 4 * 1024 * 1024

def fetch(url):
    with urlopen(Request(url, headers={'User-Agent':'whale-plugin-author-installer'}), timeout=30) as response:
        data = response.read(LIMIT + 1)
    if len(data) > LIMIT: raise ValueError('download exceeds per-file limit')
    return data

def install(dest, ref='main', get=fetch):
    dest = pathlib.Path(dest).resolve()
    target = dest/'whale-plugin-author'
    if target.exists() or target.is_symlink(): raise ValueError('skill exists; refusing overwrite')
    info = json.loads(get(f'https://api.github.com/repos/{REPO}/commits/{quote(ref, safe="")}'))
    commit = info['sha']
    if not re.fullmatch('(?:[0-9a-f]{40}|[0-9a-f]{64})', commit): raise ValueError('invalid resolved commit')
    tree = json.loads(get(f'https://api.github.com/repos/{REPO}/git/trees/{commit}?recursive=1'))
    if tree.get('truncated'): raise ValueError('truncated tree; refusing incomplete install')
    entries = [x for x in tree['tree'] if x['path'].startswith(PREFIX) and x['type'] != 'tree']
    if not entries or len(entries)>256: raise ValueError('skill missing or too many files')
    files = {}; total = 0
    for item in entries:
        name = item['path'][len(PREFIX):]
        if item['type']!='blob' or item['mode'] not in ('100644','100755'): raise ValueError('links/submodules forbidden')
        parts = name.split('/')
        if any(p in ('','.','..') or '\\' in p or ':' in p for p in parts): raise ValueError('unsafe path')
        if name.casefold() in {x.casefold() for x in files}: raise ValueError('duplicate path')
        data = get(f'https://raw.githubusercontent.com/{REPO}/{commit}/{PREFIX}{quote(name, safe="/")}')
        total += len(data)
        if len(data)>LIMIT or total>16*1024*1024: raise ValueError('skill exceeds size limit')
        blob = (hashlib.sha256 if len(commit) == 64 else hashlib.sha1)(b'blob '+str(len(data)).encode()+b'\0'+data).hexdigest()
        if blob != item['sha']: raise ValueError('Git blob mismatch')
        files[name] = data
    for needed in ('SKILL.md','source.json','protocol.json','scripts/author.js'):
        if needed not in files: raise ValueError('missing '+needed)
    source = json.loads(files['source.json'])
    for name, digest in source['contentHashes'].items():
        normalized = files[name].replace(b'\r\n', b'\n') if name in files else b''
        if name not in files or hashlib.sha256(normalized).hexdigest()!=digest: raise ValueError('integrity mismatch: '+name)
    for name, digest in source.get('binaryHashes', {}).items():
        if name in source['contentHashes'] or name not in files or hashlib.sha256(files[name]).hexdigest()!=digest:
            raise ValueError('binary integrity mismatch: '+name)
    dest.mkdir(parents=True, exist_ok=True)
    stage = pathlib.Path(tempfile.mkdtemp(prefix='.whale-skill-staging-',dir=dest))
    # Failed staging is retained for inspection; never remove user directories recursively.
    for name,data in files.items():
        out=stage/name;out.parent.mkdir(parents=True,exist_ok=True);out.write_bytes(data)
    (stage/'installation.json').write_text(json.dumps({'repo':REPO,'commit':commit,'ref':ref},indent=2)+'\n',encoding='utf-8')
    if target.exists() or target.is_symlink(): raise ValueError('destination appeared; refusing overwrite')
    stage.rename(target)
    return {'ok':True,'directory':str(target),'commit':commit,'executedDownloadedCode':False}

if __name__ == '__main__':
    parser=argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--dest',default=str(pathlib.Path(os.environ.get('CODEX_HOME',str(pathlib.Path.home()/'.codex')))/'skills'))
    parser.add_argument('--ref',default='main')
    args=parser.parse_args()
    try: print(json.dumps(install(args.dest,args.ref),ensure_ascii=False))
    except Exception as error: parser.exit(1,str(error)+'\n')
