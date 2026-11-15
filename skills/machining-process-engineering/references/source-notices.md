# 来源身份、吸收范围与许可

本框架为按用户专业目标组织的适配稿。下列SHA是SKILL.md的Git blob内容身份，不是仓库commit，也不表示主分支永远保持该内容。

| 来源 | SKILL.md blob SHA | 采用方式 |
|---|---|---|
| [lennney/stop-that-shit：stop-that-shit](https://github.com/lennney/stop-that-shit/blob/main/skills/stop-that-shit/SKILL.md) | a98a87d73ceccd7137f392cb0e97221e0a0f983c | 当前责任、直接方案、具体缺口、必要验证与停止 |
| [lennney/stop-that-shit：stss](https://github.com/lennney/stop-that-shit/blob/main/skills/stss/SKILL.md) | dab60b69a9c8890385ff4b3c4f1fb8cca91e9f32 | 句子用途、事实与条件保留、rewrite/audit范围 |
| [Kiterlin/anti-defensive-writing](https://github.com/Kiterlin/anti-defensive-writing/blob/main/SKILL.md) | c756be063b4cdc344394a5e7d4e9ae95d839e5f8 | 技术表达、论证组织、不利证据与SOP条件保留 |
| [hyfdev/skills：hyfdev-adversarial-review](https://github.com/hyfdev/skills/blob/main/skills/hyfdev-adversarial-review/SKILL.md) | f9938f0439ce15a758d6612068c0131a3f1fd7cd | 三个审查方向；执行方式改为授权约束下的有界自检 |

前三份使用工作台已保存并核对的原始快照，未作“最新版本”承诺。hyfdev来源于2026-10-31本轮读取的原文，Git blob身份与此前catalog.json记录一致，快照及许可证保存在工作台upstreams；这些数据不自动启用。

其他已有技能仅按职责引用，未复制其实现或替换其维护来源。日后部署时本目录内的通用框架与许可可整体携带，课程与具体零件仍由项目按需提供。后续更新先比对规则、依赖及权限变化，再复核相关用例，不自动追随主分支。

内容自检、结构校验、合成用例、真实材料分析、宿主发现和实际工程操作分别记录，不能相互替代。专业能力声明限定于实际验证范围，不能从合成用例推广为真实工程能力。本技能不自动启动代理、调用外部模型API或安装上游候选。

## 本次专业补强与资源类依据（2026-10-31）

- [Carr Lane：Locating & Clamping Principles](https://www.carrlane.com/engineering-resources/fixture-design-principles/locating-clamping-principles)：已读Referencing and Repeatability、Determining Locator Size and Tolerances及装夹相关段落。支持将工装精度/可制造能力联系到工件要求，并检查装夹与防错。本框架据此补充检查接口，未导入网页中的固定公差比例、成本估计或自由度计数口径。
- [Sandvik Coromant：Silent Tools Turning Application Guide](https://www.sandvik.coromant.com/en-gb/tools/silent-tools/what-is-silent-tools/application-guide-silent-tools/turning-appl-guide)：已读Main considerations与力/变形相关段落，支持把实际刀具、夹持和变形条件联系到尺寸及表面要求。其产品具体尺寸和参数不作为通用默认。
- [context-optimization公开原文](https://github.com/muratcankoylan/Agent-Skills-for-Context-Engineering/blob/main/skills/context-optimization/SKILL.md)：本机完整原文已读，本轮公开源逐字节相同；Git blob为6b63196315aeab99c37c37d2cfea4891ecb2b23f，本机SHA-256为96fbd47c16d163857b92d477ba5c7ec3ae947127772e327b8236d05d64d5b123。只采用缩小范围、保留可回查信息和实测原则，未采用固定阈值/收益、默认代理及缓存控制假设。
- execution-optimization：已完整读取本机1.3.1版，沿用其模式、授权、验证及不虚构收益规则。context-compression、filesystem-context本次只核对已有文件与元数据，未执行或完整评估其流程；调用前需读取实际版本。

以上新增资料用于定位框架缺口与职责；不复制网页或技能脚本，不作本机工程能力通过或资源收益声明。它们不改变下方三份原始许可通知。

## lennney/stop-that-shit（同时覆盖stss）

MIT License

Copyright (c) 2026 Stop That Shit contributors

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.

## Kiterlin/anti-defensive-writing

MIT License

Copyright (c) 2026 Kiterlin

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.

## hyfdev/skills

MIT License

Copyright (c) 2026 Yunfei He

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
