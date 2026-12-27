---
name: learned
description: 从 CLAW 项目中积累的教训和经验。每次踩坑后自动追加。用于避免重复犯错。
---

# Learned — 经验教训库

## 收录的教训

| # | 日期 | 主题 | 层级 | 文件 |
|---|------|------|:---:|------|
| 1 | 2026-06-23 | Bash `ln`/`cmd //c mklink` 静默失败 | 工程 | [bash-cmd-mklink-silent-failure.md](bash-cmd-mklink-silent-failure.md) |
| 2 | 2026-06-23 | PowerShell Junction 双重计数陷阱 | 工程 | [powershell-junction-double-count-trap.md](powershell-junction-double-count-trap.md) |
| 3 | 2026-06-24 | Python ML 依赖防御模式 | 工程 | [python-ml-dependency-defense.md](python-ml-dependency-defense.md) |
| 4 | 2026-06-24 | AI底图+文字分层抑制公式 | 工程 | [ai-bg-text-layering-formula.md](ai-bg-text-layering-formula.md) |
| 5 | 2026-06-24 | FFmpeg 静默崩溃诊断 — Command failed with no output | 工程 | [ffmpeg-silent-crash-diagnosis.md](ffmpeg-silent-crash-diagnosis.md) |

| 6 | 2026-06-26 | Windows HTML→PDF：Playwright 替代 WeasyPrint | 工程 | [windows-html-to-pdf-playwright.md](windows-html-to-pdf-playwright.md) |
| 7 | 2026-06-26 | 法律条款引用必须核实条款号与版本 | 工程 | [legal-article-verification-rule.md](legal-article-verification-rule.md) |
| 8 | 2026-06-27 | 法条引用须验证执行路径可行性——不能硬搬法条忽略实际落地难度 | 工程 | [legal-enforceability-gap-check.md](legal-enforceability-gap-check.md) |
| 9 | 2026-06-27 | Agent 自我修复→删除→再修复死循环——VS Code 终端关闭即终止 | 工程 | [agent-self-repair-deletion-loop.md](agent-self-repair-deletion-loop.md) |
| 10 | 2026-06-28 | 对抗性文书→和解导向改写：用逻辑滑梯框架转换劳动争议/投诉/律师函的框架 | 工程 | [adversarial-doc-settlement-rewrite.md](adversarial-doc-settlement-rewrite.md) |
| 11 | 2026-06-30 | ⚠️ CLAUDE.md 修改层次门禁——钱学森五层大厦审核，总体设计部只指路不执行 | 元规则 | [claude-md-layer-gate.md](claude-md-layer-gate.md) |
| 12 | 2026-06-30 | ⚠️ QSS 门禁模板——从 claude-md-layer-gate 提取的 7 元素复用框架 | 元规则 | [gate-template.md](gate-template.md) |
| 13 | 2026-06-30 | ⚠️ QSS 技能创建门禁——创建/修改 skill 前强制回答"最低三问" | 元规则 | [qss-skill-creation-gate.md](qss-skill-creation-gate.md) |
| 14 | 2026-06-30 | ⚠️ QSS 门禁反馈回路——30天回顾、成功指标、learned rule 生成 | 元规则 | [qss-gate-feedback-loop.md](qss-gate-feedback-loop.md) |
| 15 | 2026-06-30 | ⚠️ 框架采用率审计方法——grep引用→深度分级→差距分析→改进建议→HTML报告 | 元规则 | [framework-adoption-audit-method.md](framework-adoption-audit-method.md) |
| 16 | 2026-06-30 | ⚠️ 哨兵 P0 落地——异质循环+静默检测+自限，Hook 引擎层强制执行 | 元规则 | [sentinel-p0-hooks.md](sentinel-p0-hooks.md) |
| 17 | 2026-06-30 | ⚠️ 引擎先落地，数据驱动模型层设计——双层组件(Hook+Agent)先跑Hook收集数据再用数据指导Agent设计 | 元规则 | [engine-first-data-defers-model.md](engine-first-data-defers-model.md) |
| 18 | 2026-07-01 | ⚠️ 钱学森系统科学 ↔ ECC 对齐门禁——双向映射表+2个决策树+grep-able信号，焊接"最高指导思想"与"工程执行系统"之间的断裂 | 元规则 | [qss-ecc-alignment.md](qss-ecc-alignment.md) |
| 19 | 2026-07-01 | ⚠️ 门禁延期决策+观察期数据采集——设固定观察期+最小数据采集+决策矩阵，不提前拆分 | 元规则 | [gate-deferral-observation-period.md](gate-deferral-observation-period.md) |
| 20 | 2026-07-01 | ⚠️ 行为准则→Hook自动化三层管线——基础科学(违规分类)→技术科学(检测算法)→工程技术(Hookify+测试)，把纸面规则升级为机械执行 | 元规则 | [guideline-to-hook-pipeline.md](guideline-to-hook-pipeline.md) |
| 21 | 2026-07-01 | ⚠️ ECC 规则可执行性审计——~94条MUST义务仅5条(5.3%)有机械保障 | 元规则 | [ecc-rules-enforcement-audit.md](ecc-rules-enforcement-audit.md) |
| 22 | 2026-07-01 | ⚠️ ECC 操作系统合规——同一会话6次绕过ECC门禁的证据链 | 元规则 | [ecc-os-compliance.md](ecc-os-compliance.md) |
| 23 | 2026-07-03 | Agnes Video v2.0 管线约束——API 限制(5min/段, 429串行, 503), FFmpeg 延长方案(Bookend/Palindrome/Loop/Xfade), Style Anchor规则, MOSS-TTS 2.4x performance | 工程 | [agnes-video-pipeline-constraints.md](agnes-video-pipeline-constraints.md) |
| 24 | 2026-07-07 | ⚠️ 策略前提门禁——对话中给策略建议前列举事实前提+标注来源(✅/❓/⚠️)。2026.7.7"劳动监察受理"三种读法选错→整轮策略崩溃。配合 [[qss-skill-creation-gate]] 姊妹门禁 | 元规则 | [strategy-premise-gate.md](strategy-premise-gate.md) |
| 25 | 2026-12-12 | Chrome/Edge 长段朗读自停与 AI 音频断流的保活 / 回退 | 工程 | [speechsynthesis-media-stall-recovery.md](speechsynthesis-media-stall-recovery.md) |
| 26 | 2026-12-12 | Playwright 测游离 `new Audio` 回退；Git Bash 用 `export` 传浏览器路径并核对 skip | 工程 | [playwright-detached-media-testing.md](playwright-detached-media-testing.md) |
| 27 | 2026-12-12 | 中日素材语言：转写结果 `ingest_jobs.lang` 为准，AI 请求带 `src` 由服务端查库 | 工程 | [cjk-source-language-cache.md](cjk-source-language-cache.md) |
| 28 | 2026-12-12 | 流媒体站稳定性：媒体直连优先、代理只做地区锁兜底，超时按实测首字节定 | 工程 | [media-direct-first-proxy-fallback.md](media-direct-first-proxy-fallback.md) |
| 29 | 2026-12-13 | LLM 讲解校验：翻译方向 / 讲解语言双轴、逐字引用锚点、语言四态、降级不缓存 | 工程 | [explain-output-validation.md](explain-output-validation.md) |
| 30 | 2026-12-17 | iframe 视频懒加载 iOS/触屏失效：触屏必须预置 src，用 pointer:coarse 判断 | 工程 | [ios-iframe-video-lazy-src.md](ios-iframe-video-lazy-src.md) |
| 31 | 2026-12-20 | [hidden] 被作者 CSS display 覆盖：作用域 `[hidden]{display:none !important}` + Playwright `is_hidden()` 断言 | 工程 | [hidden-attr-display-override.md](hidden-attr-display-override.md) |
| 32 | 2026-12-21 | D1 / 缓存排查一次落盘本地筛（ai_cache 主键 `hash`、规则基线只改单条、CRLF、embed 测试宽度） | 工程 | [d1-cache-triage-dump-once.md](d1-cache-triage-dump-once.md) |
| 33 | 2026-12-24 | Node 26 `node --test` 遇 data:text/javascript 相对导入报 ERR_UNSUPPORTED_RESOLVE_REQUEST：记基线，temp file:// 副本验证 | 工程 | [node-test-data-url-relative-import.md](node-test-data-url-relative-import.md) |
| 34 | 2026-12-27 | WSL 跑 Linux-only 仓库：借 Windows 侧 gcloud ADC + 宿主机代理（192.168.80.1:10810）；ADC 不复制只引用；`core.autocrlf false` + `checkout-index -a -f` 修 CRLF；venv activate 钩子带环境 | 工程 | [wsl-gcloud-adc-windows-proxy.md](wsl-gcloud-adc-windows-proxy.md) |

> ⚠️ 元规则条目 = 关于"系统应该如何设计/我为什么犯错"的 methodology，无法用一行 shell 命令执行。
> 标注后保留至 **2026-07-30 观察期结束**，届时统一清理迁移到所属的正确位置（Hook/CLAUDE.md/qss-ecc-alignment/流程文件），不留在 learned 中。

## 使用方式

当遇到类似问题时，Agent 会自动查阅此目录下的经验文件。也可以在对话中直接说"看看 learned 里有没有类似的经验"来触发检索。
