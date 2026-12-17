# 视频技能来源与许可

主体改编自 [lucky-Luor/bilibili-douyin-notes](https://github.com/lucky-Luor/bilibili-douyin-notes/tree/59fadaae2eea040bfeb578c541e27782115cb1fb)，原 MIT 版权及条款保留在本目录 LICENSE。公开适配新增或调整了本地精确学习、结构化入库与检索、学习验证、作者发现、可配置路径和缓存，以及可选组件的获取门槛。独立复制本技能时保留本说明和 LICENSE。

## 可选抖音签名组件

本包不附带 `scripts/abogus.py`。该文件的原始声明同时包含 GPLv3 和 Apache-2.0，尚未取得原作者澄清；本包不将它纳入 MIT，也不宣称冲突已解决。溯源为 JoeanAmier/TikTokDownloader → Evil0ctal/Douyin_TikTok_Download_API → JefferyHcool/BiliNote。

获取器固定到 [BiliNote 04dad3b72aa13e1550a241bc0318348f2a665ce7](https://github.com/JefferyHcool/BiliNote/blob/04dad3b72aa13e1550a241bc0318348f2a665ce7/backend/app/downloaders/douyin_helper/abogus.py)，SHA-256 为 `848733908c7ae97b91f9569784cf22255cff90a8c426787cee350c692011fe4e`。组件缺失时默认停止；使用者阅读上游声明并决定采用后，可设置本次进程的 `BILINOTE_ALLOW_SIGNATURE_DOWNLOAD=1`。此选项只允许本地下载，不授予其他许可。发布含该组件的组合版本前，应先解决声明冲突并核对适用义务。

依赖包、模型及平台内容各自适用其条款，本包不附带这些内容。账号凭据、原始视频、学习笔记和真实访问令牌保存在本地。

## 评论 API 接口资料

新增的 Node.js 采集器和测试独立编写。网页请求路径与参数对照了 [dy-note](https://github.com/Rimagination/dy-note/blob/9a65f0d069cacdf5b0d7529f2ce1139d38072b47/scripts/fetch_douyin_comments.py#L172-L214) 和 [DouDuo](https://github.com/81199000/DouDuo/blob/8b75c76a6fc11df30b26bfd3985dafca8430c10c/DouDuo/DouyinExtras.swift#L831-L834) 的公开接口用例。没有分发上述项目的实现、运行环境或数据。Playwright 与 Chrome 由使用者提供。
