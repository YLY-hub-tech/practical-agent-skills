# 抖音精学：本地视频学习与检索

支持按作者或主题发现视频，完成转写后由助手核对原内容、整理笔记并保留疑点；已有知识可在本地检索。B站、YouTube、小红书视频和课程复习保留上游入口，按平台配置依赖。

## 单条视频的评论区

明确指定单条抖音视频并要求读取评论时，可用本机 Chrome、Node.js 和 Playwright 直接请求一级列表与 V2 楼中楼，逐页保存，按评论 ID 去重并支持断点续采。可按同一视频历史记录和当前回复中的明确引用查找缺失的父楼与回复，逐项核对后列出新增和剩余差额。经授权可分开读取专用和访客会话的一级列表，核对两路共有及独有的评论。增量模式可复用回复数相符的历史楼层。如需分时补采，可指定轮次、间隔及每路页数，区分顺序变化与历史净增。访客列表遇到特定空响应时可以在原页面恢复，收到拒绝或验证提示即停止。仅发送视频链接不会触发采集。网页列表读到末页仍可能与标示数不符。首次登录由用户完成，专用配置仅在用户同意后复用。

页面采集器作为单独选项保留。要求仅使用 API 时不自动回退到点击和滚动。参见[命令、数据范围与验收](references/douyin-comments.md)。

## 配置

使用 Python 3.10+。纯知识检索只需要标准库。复制 `config.example.json` 为 `config.json`，按需填写；真实配置已被 Git 忽略。精确学习示例使用 large-v3 / CPU、严格模型模式。模型未就绪时先完成模型准备，普通视频流程不自动下载或降级模型。

```powershell
python -m venv .venv
# 以下命令在本技能目录运行；Windows示例
.venv/Scripts/python -m pip install -r requirements.txt
Copy-Item config.example.json config.json
# 设置为你选择的实际目录，保存在技能目录外
$env:BILINOTE_LIBRARY_DIR = Join-Path $HOME 'VideoLearning'
$env:BILINOTE_CACHE_DIR = Join-Path $HOME '.cache/bilibili-douyin-notes'
.venv/Scripts/python run_local.py knowledge_library.py search '关键词'
```

首次检索尚无索引时会提示先执行 `ingest`；完成真实材料核对后，按知识库契约先 validate、再 ingest。发布包的冒烟链接清单为空，需在本地填写；带访问令牌的链接不提交到仓库。

`requirements.txt` 包含全部平台依赖；只做检索可跳过安装。转写使用 faster-whisper / ctranslate2 / av，下载抖音还需 gmssl / yt-dlp；截图需 numpy / pillow。可选 truststore 使用操作系统证书信任。已有 Hugging Face 缓存环境变量优先。

## 抖音普通视频

签名组件是单独取得的第三方代码，带 GPLv3 / Apache-2.0 冲突声明。本仓库不附带它，也不把它纳入 MIT。先阅读 [来源清单](THIRD_PARTY_NOTICES.md#可选抖音签名组件)，确认自己的使用条件；未开启下载时，缺少组件会停止并给出提示。

```powershell
# 阅读来源清单并决定使用可选组件后，才设置本次进程环境变量
$env:BILINOTE_ALLOW_SIGNATURE_DOWNLOAD = '1'
.venv/Scripts/python run_local.py douyin_prepare.py '<链接或完整分享文本>'
```

组件下载固定到上游提交并检查 SHA-256。不要设置上游 revision 覆盖变量来绕过固定哈希。采集会访问对应平台；账号配置和上传功能仅在明确需要时配置。准备脚本返回 `ready_for_content_review` 后，继续按 [精确学习流程](references/local-precision-learning.md) 核对内容，再按 [知识库契约](references/local-knowledge-library.md) 入库。学习素材保存在库内，不提交到 Git。

## 验证范围

本候选只复用历史功能依据并运行离线回归，未重新下载真实视频、转写真实音频或做跨机器测试。具体结果以 [发布检查](../../docs/RELEASE_REVIEW.md) 为准。更多执行细节见 [SKILL.md](SKILL.md)。
