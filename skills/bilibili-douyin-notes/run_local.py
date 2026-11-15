"""Run a bundled script with configurable caches and optional system trust."""
from pathlib import Path
import os
import runpy
import sys

ROOT = Path(__file__).resolve().parent
if len(sys.argv) < 2:
    raise SystemExit('Usage: run_local.py <bundled-script.py> [args...]')
target = (ROOT / 'scripts' / sys.argv[1]).resolve()
if target.parent != (ROOT / 'scripts').resolve() or not target.is_file():
    raise SystemExit('Expected an existing script in the bundled scripts directory')
cache = Path(os.environ.get('BILINOTE_CACHE_DIR') or (Path.home() / '.cache' / 'bilibili-douyin-notes'))
for key, value in {
    'HF_HOME': cache / 'huggingface',
    'HF_HUB_CACHE': cache / 'huggingface' / 'hub',
    'XDG_CACHE_HOME': cache,
    'PYTHONPYCACHEPREFIX': cache / 'pycache',
}.items():
    os.environ.setdefault(key, str(value))
    Path(os.environ[key]).mkdir(parents=True, exist_ok=True)
os.environ.setdefault('HF_HUB_DISABLE_SYMLINKS_WARNING', '1')
for stream in (sys.stdout, sys.stderr):
    if hasattr(stream, 'reconfigure'):
        stream.reconfigure(encoding='utf-8', errors='replace')
try:
    import truststore
except ImportError:
    pass  # Python's verified default TLS trust remains in effect.
else:
    truststore.inject_into_ssl()
sys.path.insert(0, str(ROOT / 'scripts'))
sys.argv = [str(target), *sys.argv[2:]]
runpy.run_path(str(target), run_name='__main__')
