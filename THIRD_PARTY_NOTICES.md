# 来源与第三方许可

本清单在2026-11-16按本次公开候选的实际内容整理。仓库原创及适配贡献采用根目录 MIT；上游版权和条款继续保留，工具成功或代码可运行均不替代来源核对。

| 范围 | 来源与许可 | 本仓库处理 |
| --- | --- | --- |
| 视频技能主体、脚本、模板和测试 | [lucky-Luor/bilibili-douyin-notes](https://github.com/lucky-Luor/bilibili-douyin-notes/tree/59fadaae2eea040bfeb578c541e27782115cb1fb)，MIT | 保留[原始LICENSE](skills/bilibili-douyin-notes/LICENSE)；明确是本地适配版，未沿用上游CI徽章或发布身份 |
| 视频技能的评论读取、导出和流程 | [douyin-comments-local](https://github.com/dxl13735922117-eng/douyin-comments-local/tree/1fabdd21a2409bfa36172bd39df4e6aa2a1a5502)，MIT | 保留[原许可](skills/bilibili-douyin-notes/references/douyin-comments-LICENSE.txt)，调整父楼识别与未展开统计 |
| 机械技能的执行范围及表达规则参考 | [lennney/stop-that-shit](https://github.com/lennney/stop-that-shit)、[Kiterlin/anti-defensive-writing](https://github.com/Kiterlin/anti-defensive-writing)、[hyfdev/skills](https://github.com/hyfdev/skills)，均为MIT | 原通知在[机械技能来源说明](skills/machining-process-engineering/references/source-notices.md)；另保留 LICENSES 内副本 |
| 上下文效率原则参考 | [Agent-Skills-for-Context-Engineering](https://github.com/muratcankoylan/Agent-Skills-for-Context-Engineering)，MIT | 保留[许可](LICENSES/context-engineering.txt)；不附带其脚本 |
| 执行范围控制的附加参考 | [athola/claude-night-market](https://github.com/athola/claude-night-market)，MIT | 保留[许可](LICENSES/athola.txt)；仅参考原则，未附带插件实现 |
| 工程知识参考 | Carr Lane、Sandvik Coromant 官方工程资料 | 仅保留来源链接与自行组织的检查接口，不附带网页全文、图片或产品手册；参考链接不授予这些资料的再分发许可 |

机械技能保留了所参考 SKILL.md 的 Git blob 身份；blob 不等同于仓库提交。视频技能以表中提交作为上游快照身份，本地新增内容包括精确学习、结构化知识库、学习应用验证和作者发现参考。此次公开适配还修改了路径配置、缓存包装器、可选组件获取门槛及使用文档。文件级源/候选哈希保存在发布准备的本地审计记录，未携带私人维护历史。

## 可选抖音签名组件

`scripts/abogus.py` 不在本仓库、Git历史或发布包内。上游文件同时声明 GPLv3 和 Apache-2.0，溯源至 JoeanAmier/TikTokDownloader，经 Evil0ctal/Douyin_TikTok_Download_API 和 JefferyHcool/BiliNote 移植。声明冲突尚未取得原作者澄清，因此本仓库不把该文件认定为 MIT，也不宣称冲突已解决。

可选获取器的来源固定为 [BiliNote 04dad3b72aa13e1550a241bc0318348f2a665ce7](https://github.com/JefferyHcool/BiliNote/blob/04dad3b72aa13e1550a241bc0318348f2a665ce7/backend/app/downloaders/douyin_helper/abogus.py)，预期 SHA-256 为 `848733908c7ae97b91f9569784cf22255cff90a8c426787cee350c692011fe4e`。默认缺失时停止，不自动下载；使用者阅读上游声明并决定采用后，可为本次进程设置 `BILINOTE_ALLOW_SIGNATURE_DOWNLOAD=1`。这只表示允许本地取得组件，不代表上游授予其他许可。组合使用、修改和再分发仍须评估适用条款；若要发布含该组件的整合版本，应先解决冲突并满足对应义务。

## 外部依赖与用户资料

Python依赖、模型权重、FFmpeg、平台内容和外部技能不随本仓库分发，各自条款分别适用。依赖由使用者安装；模型由使用者选择和准备。课程、客户图纸、真实笔记、截图、账号配置和媒体均不包含在本候选中。

MIT通知的保留依据已对照 [GitHub许可证说明](https://docs.github.com/en/repositories/managing-your-repositorys-settings-and-features/customizing-your-repository/licensing-a-repository)及各上游原文；来源清单的结论限于当前仓库内容，不替代未来新增文件的检查。
