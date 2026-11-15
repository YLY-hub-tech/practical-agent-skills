import json
import sys
from types import SimpleNamespace

import pytest
import bili_transcribe as bt


@pytest.fixture
def local_asr(monkeypatch):
    state = {"model_used":"large-v3", "device_used":"cpu", "batched":False, "fallback_reasons":[]}
    state["transcriber"] = lambda *args: (iter([
        SimpleNamespace(start=0.125, end=1.875, text=" 保留小数时间 "),
        SimpleNamespace(start=2.031, end=3.612, text="不把转写当回听")]),
        SimpleNamespace(language="zh", duration=4.0))
    monkeypatch.setattr(bt, "load_model", lambda *args: state)
    monkeypatch.setattr(bt, "_MODEL_STATE", state)
    monkeypatch.setattr(bt, "load_sessdata", lambda: "")
    import apply_glossary
    monkeypatch.setattr(apply_glossary, "top_terms", lambda **kw: [])
    return state


def test_preserves_float_ranges_and_original_string_contract(tmp_path, local_asr):
    result = {}
    text = bt.transcribe(tmp_path/'x.mp4', 'large-v3', 'zh', result=result, strict_model=True)
    assert text == '[00:00] 保留小数时间\n[00:02] 不把转写当回听'
    assert [(s['start'],s['end']) for s in result['segments']] == [(0.125,1.875),(2.031,3.612)]
    assert result['duration_seconds'] == 4.0


def test_strict_model_stops_before_inference(tmp_path, local_asr):
    local_asr['model_used'] = 'small'
    local_asr['transcriber'] = lambda *args: pytest.fail('must not infer with downgraded model')
    with pytest.raises(RuntimeError, match='严格模型'):
        bt.transcribe(tmp_path/'x.mp4','large-v3','zh',strict_model=True)


@pytest.mark.parametrize('start,end', [(2,1),(-1,1),(1,float('nan')),(1,float('inf'))])
def test_rejects_invalid_time_ranges(tmp_path, local_asr, start, end):
    local_asr['transcriber'] = lambda *args: (iter([SimpleNamespace(start=start,end=end,text='内容')]),SimpleNamespace(language='zh'))
    with pytest.raises(ValueError, match='时间'):
        bt.transcribe(tmp_path/'x.mp4','large-v3','zh',result={})


def test_segments_backfill_preserves_existing_files(tmp_path, monkeypatch, local_asr, capsys):
    infer = local_asr['transcriber']
    media = tmp_path/'video.mp4';media.write_bytes(b'local fixture, no network')
    page = {'page':1,'part':'已有课程','media_path':'video.mp4'}
    meta = tmp_path/'metadata.json';meta.write_text(json.dumps({'video_id':'video1','pages':[page]}),encoding='utf-8')
    txt = tmp_path/'01_已有课程.txt';txt.write_text('原始ASR必须保留',encoding='utf-8')
    marker = txt.with_name(txt.name+'.done');marker.write_bytes(b'original marker')
    old = [p.read_bytes() for p in [meta,txt,marker]]
    monkeypatch.setattr(sys,'argv',['bili_transcribe.py',str(meta),'--model','large-v3','--device','cpu','--segments-only','--strict-model'])
    bt.main()
    assert [p.read_bytes() for p in [meta,txt,marker]] == old
    data = json.loads(bt.segment_path(tmp_path,page).read_text(encoding='utf-8'))
    assert data['segments'][0]['end'] == 1.875
    assert data['direct_listening'] is False and data['verification_status']=='machine_transcribed'
    assert data['asr']['model_used']=='large-v3'
    local_asr['transcriber'] = lambda *args: pytest.fail('valid sidecar must be reused')
    bt.main()
    assert 'nothing_to_do' in capsys.readouterr().out
    sidecar = bt.segment_path(tmp_path,page)
    data['segments'][0]['end'] = -1
    sidecar.write_text(json.dumps(data),encoding='utf-8')
    corrupted = sidecar.read_bytes()
    local_asr['transcriber'] = infer
    bt.main()
    archived = list((tmp_path/'asr-history').glob('*.segments.json'))
    assert len(archived)==1 and archived[0].read_bytes()==corrupted
    assert json.loads(sidecar.read_text(encoding='utf-8'))['segments'][0]['end']==1.875
    assert [p.read_bytes() for p in [meta,txt,marker]] == old


def test_invalid_sidecar_is_not_treated_as_complete(tmp_path):
    page={'page':1,'part':'旧分段','media_path':'video.mp4'}
    (tmp_path/'video.mp4').write_bytes(b'video')
    data={'schema_version':1,'page':1,'asr':{'model_used':'large-v3'},
          'verification_status':'machine_transcribed','direct_listening':False,
          'duration_seconds':4.0,'media_sha256':bt.media_hash(tmp_path/'video.mp4'),
          'segments':[{'id':'s1','start':3,'end':2,'text':'无效分段'}]}
    bt.segment_path(tmp_path,page).write_text(json.dumps(data),encoding='utf-8')
    assert bt.segments_done(tmp_path,page,'large-v3',True) is False
