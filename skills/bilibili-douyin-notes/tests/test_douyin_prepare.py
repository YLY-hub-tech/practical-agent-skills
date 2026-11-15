import json
from pathlib import Path

import pytest

import douyin_prepare as prepare
from _hints import HintError

VIDEO_ID = '7301234567890123456'


@pytest.fixture
def fixture(monkeypatch, tmp_path):
    calls = []
    meta = {'platform': 'douyin', 'video_id': VIDEO_ID, 'title': '示例',
            'pages': [{'page': 1, 'part': '示例', 'media_path': 'media_p01.mp4'}]}
    detail = {'aweme_type': 0, 'desc': '示例', 'author': {'nickname': '测试'},
              'video': {'play_addr': {'url_list': ['https://media.example.test/file.mp4']}}}
    def fetch(_):
        calls.append('fetch')
        return detail
    def download(url, path, video_id):
        calls.append('download')
        path.write_bytes(b'new test media')
        return {'route': 'test'}
    def inspect(path):
        calls.append('decode')
        return {'sha256': prepare.sha256(path), 'duration_seconds': 2,
                'decoded_audio_frames': 2, 'decoded_video_frames': 2}
    def asr(metadata, outdir):
        calls.append('asr')
        m = json.loads(metadata.read_text(encoding='utf-8'))
        txt, segments, done = prepare.transcript_paths(outdir, m)
        txt.write_text('[00:00] 测试内容', encoding='utf-8')
        done.write_text('done', encoding='utf-8')
        prepare.write_json(segments, {'video_id': VIDEO_ID, 'source_media': 'media_p01.mp4',
            'media_sha256': prepare.sha256(outdir / 'media_p01.mp4'), 'duration_seconds': 2,
            'asr': {'model_used': 'large-v3', 'device_used': 'cpu', 'fallback_reasons': []},
            'verification_status': 'machine_transcribed', 'direct_listening': False,
            'segments': [{'id': 's1', 'start': 0, 'end': 1.8, 'text': '测试内容'}]})
        return [{'status': 'ok'}]
    monkeypatch.setattr(prepare.fetch, 'fetch_aweme_detail', fetch)
    monkeypatch.setattr(prepare, 'download_media', download)
    monkeypatch.setattr(prepare, 'inspect_media', inspect)
    monkeypatch.setattr(prepare, 'run_asr', asr)
    return tmp_path / VIDEO_ID, calls, meta, detail


def test_fresh_pipeline_stops_at_content_review(fixture):
    path, calls, _, _ = fixture
    state = prepare.prepare(VIDEO_ID, path)
    assert calls == ['fetch', 'download', 'decode', 'asr']
    assert state['status'] == 'ready_for_content_review'
    assert state['learning_complete'] is False
    assert state['direct_listening'] is False
    assert state['pending']


def test_second_run_reuses_without_network_or_asr(fixture):
    path, calls, _, _ = fixture
    prepare.prepare(VIDEO_ID, path)
    transcript = next(path.glob('*.segments.json')).read_bytes()
    calls.clear()
    state = prepare.prepare(VIDEO_ID, path)
    assert calls == []
    assert state['asr']['rerun'] is False
    assert transcript == next(path.glob('*.segments.json')).read_bytes()


def test_wrong_video_preserved(fixture):
    path, calls, meta, _ = fixture
    path.mkdir()
    meta['video_id'] = '9999999999999999999'
    prepare.write_json(path / 'metadata.json', meta)
    before = (path / 'metadata.json').read_bytes()
    with pytest.raises(HintError):
        prepare.prepare(VIDEO_ID, path)
    assert before == (path / 'metadata.json').read_bytes()
    assert calls == []


def test_album_never_downloaded_or_transcribed(fixture):
    path, calls, _, detail = fixture
    detail['aweme_type'] = 68
    with pytest.raises(SystemExit):
        prepare.prepare(VIDEO_ID, path)
    assert calls == ['fetch']
    assert not path.exists()


def test_changed_media_blocks_stale_asr_and_preserves_it(fixture):
    path, calls, _, _ = fixture
    prepare.prepare(VIDEO_ID, path)
    original = next(path.glob('*.segments.json')).read_bytes()
    (path / 'media_p01.mp4').write_bytes(b'changed media')
    calls.clear()
    with pytest.raises(HintError):
        prepare.prepare(VIDEO_ID, path)
    assert calls == ['decode']
    assert original == next(path.glob('*.segments.json')).read_bytes()
    assert json.loads((path / 'prepare-state.json').read_text(encoding='utf-8'))['learning_complete'] is False


@pytest.mark.parametrize('change', ['wrong_model', 'wrong_time', 'nan_time', 'listened', 'empty'])
def test_invalid_transcript_never_silently_reused(fixture, change):
    path, calls, _, _ = fixture
    prepare.prepare(VIDEO_ID, path)
    segments = next(path.glob('*.segments.json'))
    data = json.loads(segments.read_text(encoding='utf-8'))
    if change == 'wrong_model':
        data['asr']['model_used'] = 'small'
    elif change == 'wrong_time':
        data['segments'][0]['end'] = 10
    elif change == 'nan_time':
        data['segments'][0]['start'] = float('nan')
    elif change == 'listened':
        data['direct_listening'] = True
    else:
        data['segments'] = []
    prepare.write_json(segments, data)
    before = segments.read_bytes()
    calls.clear()
    with pytest.raises(HintError):
        prepare.prepare(VIDEO_ID, path)
    assert calls == []
    assert segments.read_bytes() == before


def test_failed_decode_does_not_commit_media_or_invoke_asr(fixture, monkeypatch):
    path, calls, _, _ = fixture
    def fail(_):
        raise ValueError('corrupt media')
    monkeypatch.setattr(prepare, 'inspect_media', fail)
    with pytest.raises(ValueError):
        prepare.prepare(VIDEO_ID, path)
    assert calls == ['fetch', 'download']
    assert not (path / 'media_p01.mp4').exists()
    assert not (path / 'metadata.json').exists()


def test_download_failure_never_calls_asr(fixture, monkeypatch):
    path, calls, _, _ = fixture
    def fail(*args):
        raise RuntimeError('network down')
    monkeypatch.setattr(prepare, 'download_media', fail)
    with pytest.raises(RuntimeError):
        prepare.prepare(VIDEO_ID, path)
    assert calls == ['fetch']
    assert not (path / 'metadata.json').exists()


def test_edited_txt_blocks_cache_without_overwrite(fixture):
    path, calls, _, _ = fixture
    prepare.prepare(VIDEO_ID, path)
    txt = next(path.glob('*.txt'))
    txt.write_text('[00:00] changed text', encoding='utf-8')
    calls.clear()
    with pytest.raises(HintError):
        prepare.prepare(VIDEO_ID, path)
    assert calls == []
    assert txt.read_text(encoding='utf-8') == '[00:00] changed text'


def test_asr_failure_has_explicit_incomplete_state(fixture, monkeypatch):
    path, calls, _, _ = fixture
    def fail(*args):
        raise RuntimeError('asr failed')
    monkeypatch.setattr(prepare, 'run_asr', fail)
    with pytest.raises(RuntimeError):
        prepare.prepare(VIDEO_ID, path)
    state = json.loads((path / 'prepare-state.json').read_text(encoding='utf-8'))
    assert state['status'] == 'asr_failed'
    assert state['learning_complete'] is False
