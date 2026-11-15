"""Prepare one Douyin video for source review; never mark learning complete.

Run through run_local.py. Existing signed metadata adapter -> yt-dlp HTTP
download -> full media validation -> local strict large-v3 -> review handoff.
"""
import argparse
import hashlib
import json
import math
import os
from pathlib import Path
import re
import subprocess
import sys
import time

import douyin_fetch as fetch
from _hints import HintError, run_cli

ROOT = Path(__file__).resolve().parent.parent


def write_json(path, data):
    temp = path.with_name(path.name + '.tmp')
    temp.write_text(json.dumps(data, ensure_ascii=False, indent=2), encoding='utf-8')
    os.replace(temp, path)


def sha256(path):
    digest = hashlib.sha256()
    with path.open('rb') as stream:
        for chunk in iter(lambda: stream.read(1024 * 1024), b''):
            digest.update(chunk)
    return digest.hexdigest()


def inspect_media(path):
    import av
    with av.open(str(path)) as container:
        duration = container.duration / av.time_base if container.duration else 0
        streams = [{'type': s.type, 'codec': s.codec_context.name} for s in container.streams]
    if not any(s['type'] == 'video' for s in streams) or not any(s['type'] == 'audio' for s in streams):
        raise ValueError('Expected both video and audio tracks')
    with av.open(str(path)) as container:
        video_frames = sum(1 for _ in container.decode(video=0))
    with av.open(str(path)) as container:
        audio_frames = sum(1 for _ in container.decode(audio=0))
    if duration <= 0 or not video_frames or not audio_frames:
        raise ValueError('Media has no usable duration or decoded audio/video')
    return {'sha256': sha256(path), 'bytes': path.stat().st_size,
            'duration_seconds': duration, 'streams': streams,
            'decoded_video_frames': video_frames, 'decoded_audio_frames': audio_frames}


def download_media(url, destination, video_id):
    import yt_dlp
    from yt_dlp.version import __version__

    class Logger:
        def debug(self, message):
            pass
        def warning(self, message):
            pass
        def error(self, message):
            pass

    started = time.monotonic()
    options = {'logger': Logger(), 'noplaylist': True, 'cachedir': False,
               'socket_timeout': 30, 'retries': 0, 'extractor_retries': 0,
               'outtmpl': str(destination), 'noprogress': True,
               'continuedl': False, 'overwrites': True,
               'http_headers': {'User-Agent': fetch.UA, 'Referer': 'https://www.douyin.com/'}}
    try:
        with yt_dlp.YoutubeDL(options) as downloader:
            downloader.process_info({'id': video_id, 'title': video_id, 'url': url,
                                     'ext': 'mp4', 'protocol': 'https',
                                     'extractor': 'douyin_signed_metadata_adapter'})
    except Exception as exc:
        # Signed CDN URLs may contain temporary access parameters: never print them.
        safe_error = re.sub(r'https?://\S+', '[media URL]', str(exc))[:800]
        raise HintError('yt-dlp下载失败：' + safe_error, '没有进入转写或学习完成状态',
                        '检查网络或稍后重新运行；脚本会重新获取媒体地址') from exc
    return {'route': 'signed_metadata_then_yt-dlp_http', 'yt_dlp_version': __version__,
            'elapsed_seconds': round(time.monotonic() - started, 3)}


def transcript_paths(outdir, meta):
    name = fetch.safe_name(meta['pages'][0]['part'])
    txt = outdir / f'01_{name}.txt'
    return txt, txt.with_suffix('.segments.json'), txt.with_name(txt.name + '.done')


def transcript_valid(outdir, meta, media):
    txt, sidecar, done = transcript_paths(outdir, meta)
    try:
        data = json.loads(sidecar.read_text(encoding='utf-8'))
        asr = data['asr']
        duration = data['duration_seconds']
        segments = data['segments']
        txt_content = txt.read_text(encoding='utf-8')
        txt_plain = re.sub(r'\[\d+:\d+(?::\d+)?\]\s*', '', txt_content)
        segment_plain = ' '.join(s['text'] for s in segments)
        normalize = lambda value: re.sub(r'\s+', '', value)
        return (bool(txt_content.strip()) and done.is_file()
                and normalize(txt_plain) == normalize(segment_plain)
                and str(data['video_id']) == str(meta['video_id'])
                and data['source_media'] == 'media_p01.mp4'
                and data['media_sha256'] == media['sha256']
                and asr['model_used'] == 'large-v3' and asr['device_used'] == 'cpu'
                and not asr.get('fallback_reasons')
                and data['verification_status'] == 'machine_transcribed'
                and data['direct_listening'] is False
                and math.isfinite(duration) and duration > 0
                and abs(duration - media['duration_seconds']) <= 1.0
                and bool(segments)
                and all(math.isfinite(s['start']) and math.isfinite(s['end'])
                        and 0 <= s['start'] < s['end'] <= duration and bool(s['text'].strip())
                        for s in segments))
    except (OSError, ValueError, KeyError, TypeError):
        return False


def run_asr(metadata_path, outdir):
    env = dict(os.environ, HF_HUB_OFFLINE='1', TRANSFORMERS_OFFLINE='1')
    argv = [sys.executable, str(ROOT / 'run_local.py'), 'bili_transcribe.py', str(metadata_path),
            '--page', '1', '--model', 'large-v3', '--device', 'cpu', '--strict-model']
    proc = subprocess.run(argv, env=env, capture_output=True, text=True, encoding='utf-8', errors='replace')
    (outdir / 'prepare-asr.log').write_text(proc.stdout + '\n' + proc.stderr, encoding='utf-8')
    receipts = []
    for line in proc.stdout.splitlines():
        try:
            value = json.loads(line)
            if isinstance(value, dict):
                receipts.append(value)
        except ValueError:
            pass
    if proc.returncode or not any(r.get('status') == 'ok' for r in receipts):
        raise HintError('本地large-v3转写未成功', '没有进入内容核对或学习完成状态',
                        f'检查 {outdir / "prepare-asr.log"}；保留原文件，不自动降级或下载模型')
    return receipts


def prepare(source, outdir=None):
    video_id = fetch.extract_video_id(source)
    outdir = Path(outdir) if outdir else Path(os.environ.get('BILINOTE_LIBRARY_DIR') or (Path.home() / 'VideoLearning')) / video_id
    metadata_path = outdir / 'metadata.json'
    media_path = outdir / 'media_p01.mp4'
    state_path = outdir / 'prepare-state.json'
    previous = {}
    if state_path.exists():
        try:
            previous = json.loads(state_path.read_text(encoding='utf-8'))
        except ValueError:
            pass
    if metadata_path.exists():
        meta = json.loads(metadata_path.read_text(encoding='utf-8'))
        if (str(meta.get('video_id')) != video_id or meta.get('platform') != 'douyin'
                or len(meta.get('pages', [])) != 1
                or meta['pages'][0].get('media_path') != 'media_p01.mp4'):
            raise HintError('现有目录的作品ID或内容类型不匹配', '未修改旧材料',
                            '改用匹配的作品目录；图文按图片页码处理，不运行视频ASR')
        if not media_path.is_file():
            raise HintError('已有元数据但缺少视频文件', '未覆盖旧元数据或笔记',
                            '在独立目录重新获取并核对，再按需要修复原记录')
        media_hash = sha256(media_path)
        cached_media = previous.get('media', {})
        if (cached_media.get('sha256') == media_hash
                and cached_media.get('decoded_video_frames', 0) > 0
                and cached_media.get('decoded_audio_frames', 0) > 0):
            media = cached_media
        else:
            media = inspect_media(media_path)
        download = {'route': 'reuse_existing_media', 'new_download': False}
    else:
        if media_path.exists():
            raise HintError('目录中有视频但缺少对应元数据', '未覆盖未确认来源的媒体', '选择空目录或先核实原媒体来源')
        detail = fetch.fetch_aweme_detail(video_id)
        fetch.check_not_album(detail)
        outdir.mkdir(parents=True, exist_ok=True)
        incoming = outdir / 'media_p01.incoming.mp4'
        url, kind = fetch.pick_video_url(detail)
        download = download_media(url, incoming, video_id)
        media = inspect_media(incoming)
        os.replace(incoming, media_path)
        title = (detail.get('desc') or detail.get('item_title') or '抖音视频').strip()
        duration = round(media['duration_seconds'])
        meta = {'platform': 'douyin', 'video_id': video_id, 'title': title,
                'owner': detail.get('author', {}).get('nickname', ''),
                'desc': detail.get('desc', ''), 'duration': duration,
                'source_url': 'https://www.douyin.com/video/' + video_id,
                'suggested_note_type': 'short' if duration <= 600 else 'lecture',
                'pages': [{'page': 1, 'part': fetch.safe_name(title) or '正片',
                           'duration': duration, 'media_path': media_path.name, 'subtitle': False, 'asr_lang': 'zh'}]}
        write_json(metadata_path, meta)
        download.update(new_download=True, address_field=kind)
    state = {'video_id': video_id, 'status': 'media_ready', 'download': download, 'media': media,
             'learning_complete': False, 'direct_listening': False}
    write_json(state_path, state)
    if transcript_valid(outdir, meta, media):
        state['asr'] = {'route': 'reuse_valid_large_v3', 'rerun': False}
    else:
        if any(p.exists() for p in transcript_paths(outdir, meta)):
            state['status'] = 'blocked_existing_transcript_mismatch'
            write_json(state_path, state)
            raise HintError('已有转写与当前媒体、模型或分段校验不一致', '保留旧转写，未把它当作本轮有效结果',
                            '查看prepare-state.json；在独立目录重建转写并比较，不能删除旧记录来掩盖差异')
        state['status'] = 'transcribing'
        write_json(state_path, state)
        try:
            receipts = run_asr(metadata_path, outdir)
        except Exception:
            state['status'] = 'asr_failed'
            write_json(state_path, state)
            raise
        state['asr'] = {'route': 'local_large_v3_cpu_int8', 'rerun': True, 'receipts': receipts}
        if not transcript_valid(outdir, meta, media):
            state['status'] = 'asr_validation_failed'
            write_json(state_path, state)
            raise HintError('转写产物校验失败', '未进入学习完成状态', '查看分段JSON、媒体哈希和prepare-asr.log')
    state['status'] = 'ready_for_content_review'
    state['source_files'] = {'metadata': metadata_path.name,
                             'transcript': transcript_paths(outdir, meta)[0].name,
                             'segments': transcript_paths(outdir, meta)[1].name}
    state['pending'] = ['完整读取转写；关键动词、否定、数字和指代回查原材料',
                        '检查知识相关场景，记录截图时间与实际视听范围；未直接回听如实注明',
                        '区分作者说法、笔记解释和外部核验；保留具体疑点及状态',
                        '整理笔记、知识卡、核对记录；格式校验和知识入库通过后交付']
    write_json(state_path, state)
    return state


def main():
    fetch._reconfigure_stdout()
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('source', help='一个抖音普通视频链接、分享文本或作品ID')
    parser.add_argument('outdir', nargs='?', help='默认 BILINOTE_LIBRARY_DIR/<ID> 或用户目录 VideoLearning/<ID>')
    args = parser.parse_args()
    state = prepare(args.source, args.outdir)
    print(json.dumps(state, ensure_ascii=False))


if __name__ == '__main__':
    run_cli(main)
