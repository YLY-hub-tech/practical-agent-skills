# 本地结构化入库与跨视频检索

学习库由 BILINOTE_LIBRARY_DIR 设置，未设置时为用户目录下 VideoLearning；下文 `<学习库>` 替换为实际路径。本流程不调用外部API、不上传音视频，不启动服务或定时任务。当前结构化入库核验范围为保留本地媒体的抖音ASR流程；其他平台的既有笔记和复习流程保持原用法。

## 查询已有知识

用户问“以前学过什么”“找相关方法”“跨视频比较”时，先运行只读检索：

```powershell
python "<技能目录>/run_local.py" knowledge_library.py search '核验标准'
```

使用短关键词效果更稳定。实现为本地关键词和中文二元字匹配，不是向量或语义检索。需要时用 `--verified-only` 只看已核对原内容的知识，`--video-id <ID>` 限定视频，`--limit 20` 限定返回数。`--verified-only`不代表作者的技术主张已获外部证实。

结果包含视频链接、来源文件、知识条目、分段起止时间及ID、疑点、实际视听检查范围和验证状态。查到重要细节后回查来源；不把相似关键词当作同一方法。没有命中就说明未找到，不以标题或常识补造“以前学过”。

检索只读数据库，不自动更新笔记或重建。笔记、知识记录、核对记录或ASR来源变化时，旧索引默认不返回，`omitted_stale_videos`列出受影响视频。`--include-stale`仅供排查，并明确标出`stale:true`；不能把过期结果作为当前已核实知识。

## 新视频学习后入库

1. 完成完整内容读取、关键画面检查和笔记核对，保留实际疑点。机器转写和OCR不替代直接回听。
2. ASR正常生成与TXT同名的 `.segments.json`，字段包含 `video_id`、`duration_seconds`、`source_media`、`media_sha256`、`asr`、`segments[{id,start,end,text}]`。小数时间直接来自本地faster-whisper。
3. 旧视频只有TXT时，用下列命令补分段。该命令需要重新运行本地ASR，不覆盖旧TXT、完成标记、元数据或人工校对稿；已有有效分段时复用。因媒体变化或分段损坏而需要重建JSON时，先把旧分段保存到视频目录的`asr-history/`。分段未覆盖原音全部时长的静音段不等于内容漏读，按音轨实际情况判断。

```powershell
python "<技能目录>/run_local.py" bili_transcribe.py '<学习库>/<视频ID>/metadata.json' --page 1 --model large-v3 --device cpu --segments-only --strict-model
```

4. 根据核对后的笔记和知识卡编写视频目录内的 `knowledge.json`。不调用额外LLM服务自动蒸馏，不把新一轮ASR的差异自动改成人工结论。
5. 先校验，再入库。失败时修正具体记录，原索引不被坏记录覆盖。

```powershell
python "<技能目录>/run_local.py" knowledge_library.py validate '<学习库>/<视频ID>'
python "<技能目录>/run_local.py" knowledge_library.py ingest '<学习库>/<视频ID>'
```

每视频的知识记录为源数据，根目录 `knowledge.sqlite3` 为派生索引。同一视频重新ingest会替换该视频的索引条目，保留其他视频。仅在明确维护索引时执行 `rebuild`：它先验证全部 `*/knowledge.json`，通过后一次事务重建；不要把历史备份、测试夹具或未核对样例放进正式库。

## knowledge.json契约

根字段：

- `schema_version: 1`；`video_id`为字符串，须与视频目录名、metadata和ASR分段一致。
- `title`、`source_url`、`author`按实际来源填写。来源URL为HTTP(S)。
- `source_files`必须含 `metadata/transcript/notes/checks/cards`，值为视频目录内真实存在的相对路径。`transcript`指分段JSON；可增加其他来源文件。
- `verification.audio`：`not_listened / partial_listening / full_listening`；`verification.visual`：`not_checked / partial_checked / keyframes_checked`。需要时另记原核对记录的范围，不把历史处理写成本次新执行。
- `items`为知识条目数组；`uncertainties`为具体疑点数组，保留已解决疑点及解决依据。

每条知识包含：

```json
{
  "id": "K01",
  "title": "先明确核验标准",
  "content": "按已核对笔记写具体结论，区分作者主张与整理解释。",
  "tags": ["核验", "技能封装"],
  "conditions": ["准备重复执行任务"],
  "steps": ["写出合格条件", "列出失败情形", "用实际样例核查"],
  "verification_status": "transcript_only",
  "verification_basis": {"audio": "not_listened", "visual": "not_checked"},
  "evidence": [{"start": 16.125, "end": 29.875, "segment_ids": ["s000003"], "frames": []}],
  "uncertainty_ids": []
}
```

示例时间和分段ID仅说明格式，不能复制进实际记录；真实起止时间和ID必须从该视频的分段JSON及原笔记定位。ASR证据范围须落在视频内，与引用分段相交。纯画面证据可令`segment_ids:[]`，但必须提供真实`frames`路径；单帧引用可用相同`start/end`表示截图时刻，不能伪造ASR结束时间。`conditions`、`steps`和`tags`可为空数组，不为凑字段扩写原视频。

验证状态：

- `transcript_only`：内容已有ASR或整理依据，具体知识尚未完成原音/对应画面核对；可以检索，但不能据此宣称已核实。
- `source_checked`：有实际听音或具体画面文件支持，且关联疑点已解决。`verification_basis.audio:listened`须与总体实际听音范围一致；或`visual:checked`并提供真实`frames`路径。此状态只说明对原内容的核对，不证明作者主张适用于所有情况。
- `unresolved`：该知识依赖未解决疑点，必须在`uncertainty_ids`引用具体疑点。检索时连同疑点返回，不作为确定结论。

疑点字段：`id`、`title`、`start`、`end`、`description`、`status:open/resolved`；可附`handling`说明使用限制。已解决时必须填写`resolution`记录解决依据。疑点本身也能单独被搜索，不因没有挂到某条知识而丢失。

脚本检查路径、媒体哈希、时间、分段引用、状态一致性及来源变化；无法自动证明知识表述准确。提交前仍须对照笔记检查重要内容是否覆盖、疑点是否保留、整理解释是否被误写成作者原话。
