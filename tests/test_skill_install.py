"""Installer transport is mocked; this is not official remote installation evidence."""
import hashlib, importlib.util, json, pathlib, tempfile, unittest
ROOT=pathlib.Path(__file__).resolve().parents[1]
SKILL=ROOT/'scripts/skills/whale-plugin-author'
spec=importlib.util.spec_from_file_location('installer',SKILL/'scripts/install.py')
i=importlib.util.module_from_spec(spec);spec.loader.exec_module(i)
SHA='a'*40
class InstallTests(unittest.TestCase):
    def setUp(self):
        self.dest=pathlib.Path(tempfile.mkdtemp(prefix='鲸鲸 skill install '))
        self.sha=SHA
        self.files={p.relative_to(SKILL).as_posix():p.read_bytes() for p in SKILL.rglob('*') if p.is_file() and '__pycache__' not in p.parts}
    def get(self,url):
        self.assertTrue(url.startswith(('https://api.github.com/repos/Muzi0336/WG-plugins/', 'https://raw.githubusercontent.com/Muzi0336/WG-plugins/')), url)
        if '/commits/' in url:return json.dumps({'sha':self.sha}).encode()
        if '/git/trees/' in url:
            algorithm=hashlib.sha256 if len(self.sha)==64 else hashlib.sha1
            return json.dumps({'tree':[{'path':i.PREFIX+n,'type':'blob','mode':'100644','sha':algorithm(b'blob '+str(len(b)).encode()+b'\0'+b).hexdigest()} for n,b in self.files.items()]}).encode()
        from urllib.parse import unquote
        return self.files[unquote(url.split(i.PREFIX)[1])]
    def test_install_integrity_and_no_overwrite(self):
        result=i.install(self.dest,get=self.get)
        target=self.dest/'whale-plugin-author'
        self.assertEqual(result['commit'],SHA)
        self.assertEqual((target/'SKILL.md').read_bytes(),self.files['SKILL.md'])
        self.assertFalse(result['executedDownloadedCode'])
        with self.assertRaisesRegex(ValueError,'exists'):i.install(self.dest,get=self.get)
    def test_sha256_commit_and_blob_integrity(self):
        self.sha='a'*64
        result=i.install(self.dest,get=self.get)
        self.assertEqual(result['commit'],self.sha)
        self.assertEqual((self.dest/'whale-plugin-author'/'SKILL.md').read_bytes(),self.files['SKILL.md'])
    def test_media_byte_drift_before_staging(self):
        name='assets/theme-dev/templates/html-startup-theme/ui/orbit.mp4'
        self.files[name]+=b'\r\n'
        with self.assertRaisesRegex(ValueError,'binary integrity mismatch'):i.install(self.dest,get=self.get)
        self.assertFalse((self.dest/'whale-plugin-author').exists())
    def test_network_failure(self):
        def broken(url):
            if 'raw.githubusercontent' in url:raise OSError('synthetic network failure')
            return self.get(url)
        with self.assertRaises(OSError):i.install(self.dest,get=broken)
        self.assertFalse((self.dest/'whale-plugin-author').exists())
    def test_tampered_blob(self):
        def bad(url):return b'changed' if 'raw.githubusercontent' in url else self.get(url)
        with self.assertRaisesRegex(ValueError,'blob mismatch'):i.install(self.dest,get=bad)
        self.assertFalse((self.dest/'whale-plugin-author').exists())
    def test_symlink_and_traversal(self):
        for name,mode in [('../escape','100644'),('link','120000')]:
            def bad(url):
                if '/git/trees/' in url:return json.dumps({'tree':[{'path':i.PREFIX+name,'type':'blob','mode':mode,'sha':'x'}]}).encode()
                return self.get(url)
            with self.assertRaises(ValueError):i.install(self.dest,get=bad)
    def test_repository_maintenance_scope(self):
        import sys
        sys.path.insert(0,str(ROOT/'security'))
        import gate
        paths=[(p.relative_to(ROOT).as_posix(),'added') for p in SKILL.rglob('*') if p.is_file() and '__pycache__' not in p.parts]
        self.assertEqual(gate.classify(paths),'maintenance')
    def test_local_references(self):
        import re
        for path in SKILL.rglob('*.md'):
            for link in re.findall(r'\]\(([^)]+)\)',path.read_text(encoding='utf-8')):
                if '://' not in link and not link.startswith('#'):
                    self.assertTrue((path.parent/link.split('#')[0]).exists(),str(path)+': '+link)
    def test_missing_and_truncated(self):
        for tree in [{'tree':[]},{'truncated':True,'tree':[]}]:
            def bad(url):return json.dumps(tree).encode() if '/git/trees/' in url else self.get(url)
            with self.assertRaises(ValueError):i.install(self.dest,get=bad)
if __name__=='__main__':unittest.main()
