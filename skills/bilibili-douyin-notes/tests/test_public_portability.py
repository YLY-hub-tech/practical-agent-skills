"""Public packaging invariants: no implicit downloads or fixed machine paths."""
import importlib.util
import json
import os
from pathlib import Path
import subprocess
import sys

import pytest
import ensure_abogus

ROOT = Path(__file__).resolve().parents[1]


def test_missing_signature_requires_opt_in(tmp_path, monkeypatch):
    monkeypatch.delenv('BILINOTE_ALLOW_SIGNATURE_DOWNLOAD', raising=False)
    monkeypatch.setattr(ensure_abogus, 'TARGET', tmp_path / 'abogus.py')
    monkeypatch.setattr(ensure_abogus, '_download', lambda *_: pytest.fail('download attempted'))
    with pytest.raises(RuntimeError, match='no download was attempted'):
        ensure_abogus.ensure()
    assert not (tmp_path / 'abogus.py').exists()


def test_import_and_help_need_no_optional_signer(tmp_path):
    env = dict(os.environ, PYTHONPATH=str(ROOT / 'scripts'), PYTHONDONTWRITEBYTECODE='1')
    env.pop('BILINOTE_ALLOW_SIGNATURE_DOWNLOAD', None)
    commands = [
        [sys.executable, '-c', 'import douyin_fetch; import douyin_prepare'],
        [sys.executable, str(ROOT / 'scripts/douyin_prepare.py'), '--help'],
    ]
    for cmd in commands:
        result = subprocess.run(cmd, env=env, cwd=tmp_path, capture_output=True, text=True, encoding='utf-8', timeout=20)
        assert result.returncode == 0, result.stderr
    assert not (ROOT / 'scripts/abogus.py').exists()


def test_library_override_is_respected(tmp_path, monkeypatch):
    chosen = tmp_path / 'custom-library'
    monkeypatch.setenv('BILINOTE_LIBRARY_DIR', str(chosen))
    spec = importlib.util.spec_from_file_location('isolated_knowledge', ROOT / 'scripts/knowledge_library.py')
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    assert module.DEFAULT_LIBRARY == chosen
    assert not chosen.exists()  # Import must remain read-only.


def test_wrapper_rejects_outside_script_before_writing_cache(tmp_path):
    env = dict(os.environ, BILINOTE_CACHE_DIR=str(tmp_path / 'cache'))
    result = subprocess.run([sys.executable, str(ROOT / 'run_local.py'), '../config.json'],
                            env=env, cwd=tmp_path, capture_output=True, text=True, timeout=20)
    assert result.returncode != 0
    assert not (tmp_path / 'cache').exists()


def test_wrapper_respects_existing_cache_and_pure_python_search(tmp_path):
    cache = tmp_path / 'cache'
    existing = tmp_path / 'existing-hf'
    env = dict(os.environ, BILINOTE_CACHE_DIR=str(cache), HF_HOME=str(existing),
               HF_HUB_CACHE=str(tmp_path / 'hub'), XDG_CACHE_HOME=str(cache),
               PYTHONPYCACHEPREFIX=str(cache / 'pycache'),
               BILINOTE_LIBRARY_DIR=str(tmp_path / 'empty-library'), PYTHONDONTWRITEBYTECODE='1')
    result = subprocess.run([sys.executable, str(ROOT / 'run_local.py'), 'knowledge_library.py', 'search', 'fixture'],
                            env=env, cwd=tmp_path, capture_output=True, text=True, encoding='utf-8', timeout=20)
    assert result.returncode == 1
    assert json.loads(result.stderr)['error'] == '本地知识索引不存在，请先执行ingest'
    assert existing.is_dir()
    assert not (cache / 'huggingface').exists()
    assert not (tmp_path / 'empty-library').exists()
