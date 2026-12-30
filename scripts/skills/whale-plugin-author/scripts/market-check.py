"""Static checks using the pinned market validator; never runs plugin code."""
import importlib.util, json, pathlib, sys
sys.dont_write_bytecode = True
p = pathlib.Path(__file__).resolve().parent
spec = importlib.util.spec_from_file_location('market_validate', p/'lib/market-validate.py')
v = importlib.util.module_from_spec(spec); spec.loader.exec_module(v)
directory = pathlib.Path(sys.argv[1]).resolve()
raw = (directory/'plugin.json').read_bytes()
r = json.loads((p/'lib/protocol.json').read_text(encoding='utf-8'))['registry']
m = v.strict_loads(raw, 'plugin.json')
v.check(len(raw) <= r['limits']['maxManifestBytes'], 'manifest too large')
v.check_v5_manifest(m, r, str(directory))
entry = (directory/m['entry']).read_bytes()
is_theme = m.get('kind') == 'theme'
policy = r['themes'] if is_theme else r['levels'][str(m['level'])]
v.check(len(entry) <= policy['maxEntryBytes'], 'entry too large')
if is_theme:
    assets = v.check_theme(entry, m['id'], 'theme.json', manifest=m, registry=r)
    packed = set()
    definition = v.strict_loads(entry, 'theme.json')
    background = definition.get('background') or {}
    extra = set(definition.get('ui', {}).get('assets', []))
    for root_name in ('background', 'ui'):
        root_path = directory/root_name
        if root_path.exists():
            for file in root_path.rglob('*'):
                v.check(not file.is_symlink(), 'theme symlinks are forbidden')
                if file.is_file():
                    relative = file.relative_to(directory).as_posix(); packed.add(relative)
                    limit = policy['maxBackgroundBytes'] if relative == background.get('image') else policy['maxAssetBytes']
                    v.check(relative in assets and 0 < file.stat().st_size <= limit, 'invalid/unreferenced theme asset: '+relative)
                    v._check_theme_asset(relative, file.read_bytes(), relative in extra, r, 'theme.json')
    v.check(packed == assets, 'declared theme assets must exactly match package files')
elif m['level'] in (1,2,3): v.check_wasm(entry, m['level'], 'plugin.wasm', bool(m.get('compat')))
display = v._display(directory.parent.parent, directory, m)
result = {'ok': True, 'scope': 'local manifest, entry and market metadata', 'executed': False}
if 'category' in display:
    result['marketCategory'] = display['category']
    result['marketCategoryLabel'] = v.MARKET_CATEGORIES['categories'][display['category']]
print(json.dumps(result))
