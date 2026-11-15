import copy
import json
import socket
import sqlite3
import subprocess
import sys
from pathlib import Path

import pytest
import knowledge_library as lib


def write_json(path, value):
    path.write_text(json.dumps(value,ensure_ascii=False),encoding='utf-8')


@pytest.fixture(autouse=True)
def offline(monkeypatch):
    def blocked(*args,**kw):
        pytest.fail('structured library must never connect to a network')
    monkeypatch.setattr(socket.socket,'connect',blocked)


def video(root, vid='v1', content='核验标准需要正例和反例', checked=False):
    folder=root/vid;folder.mkdir(parents=True)
    media=folder/'media.mp4';media.write_bytes(b'offline media fixture')
    write_json(folder/'metadata.json',{'video_id':vid,'duration':10})
    write_json(folder/'asr.segments.json',{
        'schema_version':1,'video_id':vid,'duration_seconds':10.0,
        'source_media':'media.mp4','media_sha256':lib.sha(media),
        'verification_status':'machine_transcribed','direct_listening':False,
        'asr':{'model_used':'large-v3','device_used':'cpu'},
        'segments':[{'id':'s000001','start':0.125,'end':4.875,'text':content},
                    {'id':'s000002','start':5.1,'end':9.25,'text':'元数据同音字存在疑点'}]})
    for name in ['notes.md','checks.md','cards.md']:
        (folder/name).write_text('人工记录：未直接回听',encoding='utf-8')
    (folder/'frame.jpg').write_bytes(b'fixture frame')
    record={'schema_version':1,'video_id':vid,'title':'技能学习 '+vid,
            'source_url':'https://www.douyin.com/video/'+vid,
            'source_files':{'metadata':'metadata.json','transcript':'asr.segments.json',
                            'notes':'notes.md','checks':'checks.md','cards':'cards.md'},
            'verification':{'audio':'not_listened','visual':'keyframes_checked'},
            'items':[{'id':'K01','title':'核验标准','content':content,'tags':['核验','正例'],
                      'conditions':['重复任务'],'steps':['先确定标准'],'uncertainty_ids':[],
                      'verification_status':'source_checked' if checked else 'transcript_only',
                      'verification_basis':{'audio':'not_listened','visual':'checked' if checked else 'not_checked'},
                      'evidence':[{'start':0.125,'end':4.875,'segment_ids':['s000001'],
                                   'frames':['frame.jpg'] if checked else []}]}],
            'uncertainties':[{'id':'Q01','title':'元数据同音字','start':5.1,'end':9.25,
                              'description':'元数据同音字不能只凭ASR确定','status':'open','handling':'保留疑点，不自动纠正'}]}
    write_json(folder/'knowledge.json',record)
    return folder,record


def test_cross_video_search_finds_content_not_only_title_and_keeps_sources(tmp_path):
    a,_=video(tmp_path,'v1');b,_=video(tmp_path,'v2',content='先确定核验标准，再保存黄金案例')
    lib.ingest(a,tmp_path);lib.ingest(b,tmp_path)
    result=lib.search('核验标准',tmp_path)
    assert {row['video_id'] for row in result['matches']}=={'v1','v2'}
    item=result['matches'][0]
    assert item['item']['evidence'][0]['end']==4.875
    assert item['verification_status']=='transcript_only'
    assert item['source_files']['checks'].endswith('checks.md')
    assert result['retrieval']=='local_keyword_ngram'
    assert lib.search('超导量子',tmp_path)['matches']==[]


def test_verification_filter_and_uncertainty_search(tmp_path):
    a,_=video(tmp_path,'v1');b,_=video(tmp_path,'v2',checked=True)
    lib.ingest(a,tmp_path);lib.ingest(b,tmp_path)
    result=lib.search('核验',tmp_path,verified_only=True)
    assert [row['video_id'] for row in result['matches']]==['v2']
    result=lib.search('同音字',tmp_path)
    assert len(result['matches'])==2
    assert all(row['verification_status']=='unresolved' for row in result['matches'])
    assert all(row['item']['status']=='open' for row in result['matches'])


def test_incremental_replace_does_not_duplicate_or_touch_other_video(tmp_path):
    a,record=video(tmp_path,'v1');b,_=video(tmp_path,'v2')
    lib.ingest(a,tmp_path);lib.ingest(b,tmp_path)
    record['items'][0]['content']='核验标准已经增量修订'
    write_json(a/'knowledge.json',record)
    lib.ingest(a,tmp_path);lib.ingest(a,tmp_path)
    result=lib.search('核验',tmp_path)
    assert len(result['matches'])==2
    assert '增量修订' in next(row for row in result['matches'] if row['video_id']=='v1')['item']['content']


@pytest.mark.parametrize('error', ['bad_id','outside','range','segment','status','empty','media_changed','missing_time'])
def test_invalid_record_never_enters_index(tmp_path,error):
    folder,record=video(tmp_path)
    item=record['items'][0]
    if error=='bad_id':record['video_id']='other_video'
    elif error=='outside':record['source_files']['notes']='../outside.md';(tmp_path/'outside.md').write_text('x')
    elif error=='range':item['evidence'][0]['end']=99
    elif error=='segment':item['evidence'][0]['segment_ids']=['invented']
    elif error=='status':item['verification_status']='source_checked'
    elif error=='empty':record['items']=[]
    elif error=='media_changed':(folder/'media.mp4').write_bytes(b'changed media')
    elif error=='missing_time':del item['evidence'][0]['end']
    write_json(folder/'knowledge.json',record)
    with pytest.raises(ValueError):lib.ingest(folder,tmp_path)
    assert not (tmp_path/'knowledge.sqlite3').exists()


def test_open_doubt_blocks_verified_status_and_stays_in_results(tmp_path):
    folder,record=video(tmp_path,checked=True)
    record['items'][0]['uncertainty_ids']=['Q01']
    write_json(folder/'knowledge.json',record)
    with pytest.raises(ValueError,match='未解决疑点'):lib.ingest(folder,tmp_path)
    record['items'][0]['verification_status']='unresolved'
    write_json(folder/'knowledge.json',record);lib.ingest(folder,tmp_path)
    result=lib.search('核验标准',tmp_path)
    assert result['matches'][0]['uncertainties'][0]['id']=='Q01'
    assert not lib.search('核验',tmp_path,verified_only=True)['matches']


def test_stale_sources_are_excluded_until_reingested(tmp_path):
    folder,_=video(tmp_path);lib.ingest(folder,tmp_path)
    (folder/'checks.md').write_text('新核对结果，旧索引失效',encoding='utf-8')
    result=lib.search('核验',tmp_path)
    assert result['matches']==[] and result['omitted_stale_videos']==['v1']
    assert lib.search('核验',tmp_path,include_stale=True)['matches'][0]['stale'] is True
    lib.ingest(folder,tmp_path)
    assert lib.search('核验',tmp_path)['matched_count']==1


def test_failed_rebuild_preserves_index_and_search_is_readonly(tmp_path):
    a,_=video(tmp_path,'v1');lib.ingest(a,tmp_path)
    db=tmp_path/'knowledge.sqlite3';before=lib.sha(db)
    assert lib.search('核验',tmp_path)['matched_count']==1
    assert lib.sha(db)==before
    b,r=video(tmp_path,'v2');r['items'][0]['evidence'][0]['start']=-1
    write_json(b/'knowledge.json',r)
    with pytest.raises(ValueError):lib.rebuild(tmp_path)
    assert lib.sha(db)==before


def test_unsupported_database_version_not_overwritten(tmp_path):
    folder,_=video(tmp_path)
    conn=sqlite3.connect(tmp_path/'knowledge.sqlite3');conn.execute('PRAGMA user_version=99');conn.close()
    before=lib.sha(tmp_path/'knowledge.sqlite3')
    with pytest.raises(ValueError,match='版本'):lib.ingest(folder,tmp_path)
    assert lib.sha(tmp_path/'knowledge.sqlite3')==before


def test_visual_only_point_keeps_instant_time_and_frame_changes_invalidate_index(tmp_path):
    folder,record=video(tmp_path,checked=True)
    record['items'][0]['evidence']=[{'start':5.0,'end':5.0,'segment_ids':[],'frames':['frame.jpg']}]
    write_json(folder/'knowledge.json',record);lib.ingest(folder,tmp_path)
    assert lib.search('核验',tmp_path,verified_only=True)['matched_count']==1
    (folder/'frame.jpg').write_bytes(b'different image')
    assert lib.search('核验',tmp_path)['omitted_stale_videos']==['v1']


def test_cli_roundtrip_two_videos_and_empty_read_does_not_create_database(tmp_path):
    missing=tmp_path/'empty';missing.mkdir()
    with pytest.raises(ValueError,match='不存在'):lib.search('核验',missing)
    assert not (missing/'knowledge.sqlite3').exists()
    a,_=video(tmp_path,'v1');b,_=video(tmp_path,'v2')
    script=Path(lib.__file__)
    def run(*args):
        return subprocess.run([sys.executable,'-X','utf8',str(script),'--library',str(tmp_path),*args],capture_output=True,text=True,encoding='utf-8')
    assert run('validate',str(a)).returncode==0
    assert run('ingest',str(a)).returncode==0 and run('ingest',str(b)).returncode==0
    result=run('search','如何确定核验标准')
    assert result.returncode==0 and json.loads(result.stdout)['matched_count']==2
    assert run('rebuild').returncode==0
