#!/usr/bin/env python3
"""Local structured video knowledge. No network, model service or third-party dependency."""
import argparse
import os
import hashlib
import json
import math
import re
import sqlite3
import unicodedata
from pathlib import Path
from urllib.parse import urlparse

DEFAULT_LIBRARY = Path(os.environ.get('BILINOTE_LIBRARY_DIR') or (Path.home() / 'VideoLearning'))
STATUSES = {'transcript_only', 'source_checked', 'unresolved'}


def read_json(path):
    return json.loads(path.read_text(encoding='utf-8-sig'))


def sha(path):
    digest = hashlib.sha256()
    with path.open('rb') as stream:
        for block in iter(lambda: stream.read(1024 * 1024), b''):
            digest.update(block)
    return digest.hexdigest()


def inside(base, relative):
    if not isinstance(relative, str):
        raise ValueError('来源路径必须是相对路径字符串')
    path = (base / relative).resolve()
    if not relative or Path(relative).is_absolute() or not path.is_relative_to(base.resolve()):
        raise ValueError(f'来源路径必须位于视频目录内: {relative}')
    if not path.is_file():
        raise ValueError(f'来源文件不存在: {relative}')
    return path


def number(value):
    return isinstance(value, (int, float)) and not isinstance(value, bool) and math.isfinite(value)


def time_range(item, duration, instant=False):
    start, end = item.get('start'), item.get('end')
    if not (number(start) and number(end) and 0 <= start <= end <= duration + 0.5
            and (instant or start < end)):
        raise ValueError(f'无效或超出视频范围的起止时间: {start}, {end}')


def text(value, field):
    if not isinstance(value, str) or not value.strip():
        raise ValueError(f'{field} 必须是非空字符串')


def string_list(value, field):
    if not isinstance(value, list) or any(not isinstance(x, str) or not x.strip() for x in value):
        raise ValueError(f'{field} 必须是字符串数组')


def normalized(value):
    return ' '.join(re.findall(r'[a-z0-9]+|[\u3400-\u9fff]+', unicodedata.normalize('NFKC', value).casefold()))


def query_terms(query):
    value = normalized(query)
    for word in ['如何', '什么', '怎么', '哪些', '一下', '关于', '请问']:
        value = value.replace(word, '')
    terms = set()
    for part in value.split():
        if re.fullmatch(r'[\u3400-\u9fff]+', part) and len(part) > 2:
            terms.add(part)
            terms.update(part[i:i+2] for i in range(len(part)-1))
        elif part:
            terms.add(part)
    return value.strip(), sorted(terms)


def validate_record(video_dir, library):
    video_dir, library = Path(video_dir).resolve(), Path(library).resolve()
    if video_dir.parent != library:
        raise ValueError('视频目录必须是学习库的直接子目录')
    record_path = video_dir / 'knowledge.json'
    record = read_json(record_path)
    if not isinstance(record, dict):
        raise ValueError('knowledge.json必须是JSON对象')
    video_id = record.get('video_id')
    if record.get('schema_version') != 1 or not isinstance(video_id, str) or not re.fullmatch(r'[\w-]+', video_id):
        raise ValueError('不支持的schema_version或video_id')
    if video_id != video_dir.name:
        raise ValueError('video_id必须等于视频目录名，防止同名覆盖其他视频')
    text(record.get('title'), 'title')
    if urlparse(record.get('source_url', '')).scheme not in {'https', 'http'}:
        raise ValueError('source_url必须为来源视频的HTTP(S)地址')
    sources = record.get('source_files', {})
    if not isinstance(sources, dict) or not {'metadata','transcript','notes','checks','cards'} <= sources.keys():
        raise ValueError('source_files必须包含metadata/transcript/notes/checks/cards')
    paths = {name: inside(video_dir, relative) for name,relative in sources.items()}
    meta = read_json(paths['metadata'])
    if str(meta.get('video_id') or meta.get('bvid') or '') != video_id:
        raise ValueError('元数据与知识记录的视频ID不一致')
    transcript = read_json(paths['transcript'])
    if transcript.get('schema_version') != 1 or transcript.get('video_id') != video_id:
        raise ValueError('分段转写的版本或视频ID不一致')
    if transcript.get('verification_status') != 'machine_transcribed' or transcript.get('direct_listening') is not False:
        raise ValueError('原始ASR分段必须保留机器转写身份；听音状态另记知识记录')
    duration = transcript.get('duration_seconds')
    if not number(duration) or duration <= 0:
        raise ValueError('分段转写缺少可信的媒体时长')
    media = inside(video_dir, transcript.get('source_media', ''))
    if transcript.get('media_sha256') != sha(media):
        raise ValueError('分段JSON与当前媒体哈希不符，需要重新核查')
    segments = {}
    last = -1
    for segment in transcript.get('segments', []):
        time_range(segment, duration)
        text(segment.get('id'), 'segment.id')
        text(segment.get('text'), 'segment.text')
        if segment['id'] in segments or segment['start'] < last:
            raise ValueError('分段ID重复或时间未按顺序排列')
        segments[segment['id']] = segment
        last = segment['start']
    if not segments:
        raise ValueError('没有可溯源的ASR分段')
    verification = record.get('verification', {})
    if verification.get('audio') not in {'not_listened', 'partial_listening', 'full_listening'}:
        raise ValueError('必须明确记录实际听音范围')
    if verification.get('visual') not in {'not_checked', 'partial_checked', 'keyframes_checked'}:
        raise ValueError('必须明确记录实际画面检查范围')
    doubts = {}
    for doubt in record.get('uncertainties', []):
        text(doubt.get('id'), 'uncertainty.id')
        text(doubt.get('description'), 'uncertainty.description')
        time_range(doubt, duration)
        if doubt['id'] in doubts or doubt.get('status') not in {'open', 'resolved'}:
            raise ValueError('疑点ID重复或状态无效')
        if doubt['status'] == 'resolved':
            text(doubt.get('resolution'), '已解决疑点的resolution')
        doubts[doubt['id']] = doubt
    ids = set()
    items = record.get('items')
    if not isinstance(items, list) or not items:
        raise ValueError('items必须包含至少一条知识')
    for item in items:
        for key in ['id', 'title', 'content']:
            text(item.get(key), f'item.{key}')
        if item['id'] in ids or item.get('verification_status') not in STATUSES:
            raise ValueError('知识ID重复或验证状态无效')
        ids.add(item['id'])
        for key in ['tags', 'conditions', 'steps', 'uncertainty_ids']:
            string_list(item.get(key, []), f'item.{key}')
        if any(key not in doubts for key in item.get('uncertainty_ids', [])):
            raise ValueError('知识引用了不存在的疑点')
        open_doubts = [doubts[key] for key in item.get('uncertainty_ids', []) if doubts[key]['status'] == 'open']
        status = item['verification_status']
        if status == 'source_checked' and open_doubts:
            raise ValueError('存在关联的未解决疑点，不能标为source_checked')
        if status == 'unresolved' and not open_doubts:
            raise ValueError('unresolved知识必须关联具体未解决疑点')
        evidence = item.get('evidence')
        if not isinstance(evidence, list) or not evidence:
            raise ValueError('知识必须提供来源时间和分段引用')
        frames = []
        for source in evidence:
            refs = source.get('segment_ids')
            if not isinstance(refs, list) or any(key not in segments for key in refs) or (not refs and not source.get('frames')):
                raise ValueError('证据必须引用实际ASR分段或具体画面文件')
            time_range(source, duration, instant=not refs and bool(source.get('frames')))
            for key in refs:
                segment = segments[key]
                if segment['end'] <= source['start'] or segment['start'] >= source['end']:
                    raise ValueError('证据时间与引用分段不相交')
            for relative in source.get('frames', []):
                paths['frame:'+relative] = inside(video_dir, relative)
                frames.append(relative)
        basis = item.get('verification_basis', {})
        if status == 'source_checked':
            listened = basis.get('audio') == 'listened' and verification['audio'] != 'not_listened'
            visual = basis.get('visual') == 'checked' and verification['visual'] != 'not_checked' and bool(frames)
            if not (listened or visual):
                raise ValueError('source_checked须有实际听音或带画面文件的核对依据')
    source_hashes = {str(p.relative_to(video_dir)): sha(p) for p in paths.values()}
    source_hashes['knowledge.json'] = sha(record_path)
    media_stat = media.stat()
    fingerprint = {'files': source_hashes, 'media': {'path':str(media.relative_to(video_dir)),
                   'size':media_stat.st_size, 'mtime_ns':media_stat.st_mtime_ns}}
    return record, fingerprint


def connect(library, readonly=False):
    path = Path(library) / 'knowledge.sqlite3'
    if readonly:
        if not path.is_file():
            raise ValueError('本地知识索引不存在，请先执行ingest')
        conn = sqlite3.connect(path.resolve().as_uri()+'?mode=ro', uri=True)
    else:
        existed = path.is_file() and path.stat().st_size > 0
        conn = sqlite3.connect(path)
        if existed and conn.execute('PRAGMA user_version').fetchone()[0] != 1:
            conn.close()
            raise ValueError('不支持的索引数据库版本；保留原文件')
        conn.executescript('''
        CREATE TABLE IF NOT EXISTS videos (
            video_id TEXT PRIMARY KEY, record TEXT NOT NULL, fingerprint TEXT NOT NULL);
        CREATE TABLE IF NOT EXISTS entries (
            video_id TEXT NOT NULL, entry_id TEXT NOT NULL, kind TEXT NOT NULL,
            status TEXT NOT NULL, title TEXT NOT NULL, search_text TEXT NOT NULL,
            entry TEXT NOT NULL, PRIMARY KEY(video_id,kind,entry_id));
        CREATE INDEX IF NOT EXISTS entry_status ON entries(status);
        PRAGMA user_version=1;
        ''')
    if conn.execute('PRAGMA user_version').fetchone()[0] != 1:
        conn.close()
        raise ValueError('不支持的索引数据库版本')
    conn.row_factory = sqlite3.Row
    return conn


def put_record(conn, record, fingerprint):
    video_id = record['video_id']
    conn.execute('INSERT INTO videos VALUES(?,?,?) ON CONFLICT(video_id) DO UPDATE SET record=excluded.record,fingerprint=excluded.fingerprint',
                 (video_id, json.dumps(record, ensure_ascii=False), json.dumps(fingerprint, ensure_ascii=False)))
    conn.execute('DELETE FROM entries WHERE video_id=?', (video_id,))
    doubts = {d['id']:d for d in record.get('uncertainties', [])}
    for item in record['items']:
        searchable = [item['title'],item['content'],*item.get('tags', []),*item.get('conditions', []),*item.get('steps', [])]
        searchable.extend(doubts[key]['description'] for key in item.get('uncertainty_ids', []))
        conn.execute('INSERT INTO entries VALUES(?,?,?,?,?,?,?)',
                     (video_id,item['id'],'knowledge',item['verification_status'],item['title'],
                      normalized(' '.join(searchable)),json.dumps(item,ensure_ascii=False)))
    for doubt in doubts.values():
        title = doubt.get('title', doubt['description'])
        conn.execute('INSERT INTO entries VALUES(?,?,?,?,?,?,?)',
                     (video_id,doubt['id'],'uncertainty','unresolved' if doubt['status']=='open' else 'resolved',title,
                      normalized(title+' '+doubt['description']+' '+doubt.get('handling','')),
                      json.dumps(doubt,ensure_ascii=False)))


def ingest(video_dir, library=DEFAULT_LIBRARY):
    record, fingerprint = validate_record(video_dir, library)
    conn = connect(library)
    try:
        with conn:
            put_record(conn,record,fingerprint)
    finally:
        conn.close()
    return {'status':'indexed','video_id':record['video_id'],'items':len(record['items']),
            'uncertainties':len(record.get('uncertainties',[]))}


def rebuild(library=DEFAULT_LIBRARY):
    library = Path(library)
    prepared = [validate_record(p.parent,library) for p in sorted(library.glob('*/knowledge.json'))]
    conn = connect(library)
    try:
        with conn:
            conn.execute('DELETE FROM entries')
            conn.execute('DELETE FROM videos')
            for record,fingerprint in prepared:
                put_record(conn,record,fingerprint)
    finally:
        conn.close()
    return {'status':'rebuilt','videos':len(prepared)}


def stale_record(library, video_id, fingerprint):
    folder = Path(library) / video_id
    try:
        for relative, expected in fingerprint['files'].items():
            if sha(inside(folder,relative)) != expected:
                return True
        media = inside(folder,fingerprint['media']['path']).stat()
        return media.st_size != fingerprint['media']['size'] or media.st_mtime_ns != fingerprint['media']['mtime_ns']
    except (OSError, ValueError):
        return True


def search(query, library=DEFAULT_LIBRARY, verified_only=False, video_id=None, limit=10, include_stale=False):
    if not 1 <= limit <= 100:
        raise ValueError('limit必须在1到100之间')
    phrase, terms = query_terms(query)
    if not terms or len(query) > 200:
        raise ValueError('请输入1到200字符的有效关键词')
    conn = connect(library,readonly=True)
    try:
        sql = 'SELECT e.*,v.record,v.fingerprint FROM entries e JOIN videos v USING(video_id) WHERE ('
        sql += ' OR '.join('e.search_text LIKE ?' for _ in terms)+')'
        args = ['%'+term+'%' for term in terms]
        if verified_only:
            sql += " AND e.kind='knowledge' AND e.status='source_checked'"
        if video_id:
            sql += ' AND e.video_id=?';args.append(video_id)
        rows = conn.execute(sql,args).fetchall()
        freshness, found, omitted = {}, [], set()
        for row in rows:
            vid = row['video_id']
            hits = [term for term in terms if term in row['search_text']]
            # A long Chinese question needs more than one incidental bigram.
            if len(terms) >= 4 and phrase not in row['search_text'] and len(hits) < 2:
                continue
            if vid not in freshness:
                freshness[vid] = stale_record(library,vid,json.loads(row['fingerprint']))
            if freshness[vid] and not include_stale:
                omitted.add(vid);continue
            record, item = json.loads(row['record']), json.loads(row['entry'])
            score = (20 if phrase in row['search_text'] else 0) + sum(
                (4 if term in normalized(row['title']) else 1) for term in hits)
            doubts = [d for d in record.get('uncertainties',[]) if d['id'] in item.get('uncertainty_ids',[])]
            found.append({'video_id':vid,'video_title':record['title'],'id':row['entry_id'],
                          'kind':row['kind'],'verification_status':row['status'],'score':score,
                          'source_url':record['source_url'],'source_files':{k:str(Path(library)/vid/v) for k,v in record['source_files'].items()},
                          'verification':record['verification'],'item':item,'uncertainties':doubts,
                          'stale':freshness[vid]})
        found.sort(key=lambda row:(-row['score'],row['video_id'],row['kind'],row['id']))
        return {'retrieval':'local_keyword_ngram','query':query,'matches':found[:limit],
                'matched_count':len(found),'omitted_stale_videos':sorted(omitted)}
    finally:
        conn.close()


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--library', type=Path, default=DEFAULT_LIBRARY)
    sub = parser.add_subparsers(dest='command',required=True)
    sub.add_parser('ingest').add_argument('video_dir',type=Path)
    sub.add_parser('validate').add_argument('video_dir',type=Path)
    sub.add_parser('rebuild')
    query = sub.add_parser('search')
    query.add_argument('query')
    query.add_argument('--verified-only',action='store_true')
    query.add_argument('--video-id')
    query.add_argument('--limit',type=int,default=10)
    query.add_argument('--include-stale',action='store_true')
    args = parser.parse_args()
    try:
        if args.command == 'validate':
            record,_ = validate_record(args.video_dir,args.library)
            result = {'status':'valid','video_id':record['video_id'],'items':len(record['items'])}
        elif args.command == 'ingest': result = ingest(args.video_dir,args.library)
        elif args.command == 'rebuild': result = rebuild(args.library)
        else: result = search(args.query,args.library,args.verified_only,args.video_id,args.limit,args.include_stale)
        print(json.dumps(result,ensure_ascii=False,indent=2))
    except (ValueError,KeyError,TypeError,OSError,sqlite3.Error) as exc:
        parser.exit(1,json.dumps({'status':'error','error':str(exc)},ensure_ascii=False)+'\n')


if __name__ == '__main__':
    main()
