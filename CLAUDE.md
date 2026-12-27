# CLAUDE.md — CLAW 项目

## 项目概述

工作台项目，包含多个子项目/站点，以及 AI 工具集成。

## 🧠 最高指导思想：钱学森系统科学

CLAW 项目的所有技能、Agent 编排、架构决策，遵循**钱学森系统科学体系**。详见 `/qian-system-science`；QSS 与 ECC 的对齐见 learned: qss-ecc-alignment。

- **系统工程 = 组织管理的技术** → Agent 编排本身就是系统工程
- **综合集成方法** → 人机结合、以人为主，从定性到定量
- **开放的复杂巨系统** → CLAW 是复杂的 Agent-工具-知识集成系统，需要整体观
- **总体设计部** → 顶层 orchestration 把控全局，避免局部最优
- **五层大厦** → skills(工程技术) → rules(技术科学) → 元技能(基础科学) → 系统论(桥梁) → 哲学

## 🔧 统一工作流

一条流水线，不是两套系统。CLAW meta 层（QSS、karpathy、哨兵/顾问、learned）不替代 ECC 执行层，只在各阶段关键节点插桩。

六阶段：**规划 → 执行(TDD) → 验证 → 审查 → 交付 → 学习**。
- 各阶段工具、Meta 插桩、阶段触发条件：详见 `rules/ecc/reference/workflow/stages.md`
- 视频生产三螺旋流水线：详见 `rules/ecc/reference/workflow/video-pipeline.md`
- 工具选择原则：详见 `rules/ecc/reference/workflow/tool-selection.md`

## ⚠️ 铁律

1. **Bash→PowerShell 转义**：写 .ps1 文件 → `-File` 执行。绝不在 `-Command` 中直写含 `$_` / `foreach` / `%` 的代码。详见 [[bash-powershell-escape-rule]]
2. **规则被动加载陷阱**：规则在 system prompt 里 ≠ 会执行。94条MUST义务仅5条机械保障（5.3%）。详见 [[rules-passive-loading-trap]] + learned: ecc-rules-enforcement-audit
3. **双目录同步**：`claude-code-learning-site/` ⇄ `docs/` 必须双向同步，commit 前校验。详见 [[dual-directory-sync-rule]]
4. **C盘最小化**：所有AI模型/缓存/下载/临时文件必须落在 E 盘或 D 盘。`E:\WorkBuddy\cache\`（HF_HOME/TORCH_HOME/PIP_CACHE_DIR/XDG_CACHE_HOME/PYTHONPYCACHEPREFIX）+ `D:\Cache\`（TEMP/TMP/npm）+ `D:\CrashComp\`（UV_CACHE_DIR/PLAYWRIGHT_BROWSERS_PATH/PUPPETEER_CACHE_DIR/YARN_CACHE_FOLDER/GOMODCACHE/GOCACHE）。本地模型实体在 `D:\CrashComp\models\`（tts/LocModelData/Strata/whisper-models），C 盘原路径是 junction；删这类目录必须用 `cmd /c rmdir`，不能用 `Remove-Item -Recurse`。新装工具时检查默认下载路径。详见 [[c-drive-minimization-policy]]
5. **学习卡存E盘**：所有 `*-learning-card.html` / 操作手册 HTML 统一存 `E:\WorkBuddy\learning-cards\`，不在项目目录或 C 盘散落。详见 [[learning-card-storage-location]]

## 子项目与关键路径

- `claude-code-learning-site/` — 日文小说阅读站（主项目，hcpthanks.com）
- `docs/` — GitHub Pages 发布目录（需与 learning-site 双向同步）
- `everything-claude-code/` — ECC 工具集
- `biaohe/` — 标合项目

## Git

- 分支: `main`
- 远程: `https://github.com/hcpthanks/ClaudeTrip.git`（不含 token）
- 认证: GitHub CLI 凭证助手（已 `gh auth setup-git`，token 在系统钥匙串自动续期）
- Push: `git push origin main`（推送前开 v2rayN；没开代理时用 `git -c http.proxy= -c https.proxy= push origin main`）
- 不要再用 `-c credential.helper=`，会禁用 gh 助手导致认证失败

## 核心工具速查

| 工具 | 用途 | 入口 | 详情 |
|------|------|------|------|
| Agnes AI | 文本/图片/视频生成 | MCP: `agnes_chat/image/video` | [[agnes-ai-integration]] |
| AI 视频工厂 v3.7 | 品质(Agnes Image/Video + HyperFrames + MOSS-TTS) / 解说(scenefab) | `/ai-video-factory` | [[video-pipeline-evolution]] |
| HyperFrames | HTML→MP4 确定性视频渲染 | `npx hyperframes` + 17 skills | [[hyperframes-integration]] |
| SceneFab | AI 影视解说 | `/scenefab` | [[scenefab-skill]] |
| Edge 修复 | 浏览器异常处理 | `~/.claude/scripts/edge-auto-repair.ps1` | [[edge-browser-permanent-fix]] |
| QSS Skill Gate | 技能创建门禁 | `/qss-audit` + Hook `pre:skill:qss-gate` | learned: [[qss-skill-creation-gate]] |
| skill-creator | 技能创建工程流水线 | Skill tool 自动触发 | `~/.claude/skills/skill-creator/` |

## 硬件

- AMD RX 580 4GB + Philips 34" 3440×1440@100Hz + 200% DPI。详见 [[dev-machine-hardware]]

## 关键教训

- **上下文超限**：长会话（>200条）及时 `/clear`。详见 [[context-overload-prevention]]
- **被动规则可能同时失效**，需主动检查。详见 [[rules-passive-loading-trap]]
- **哨兵 P0 已部署**：ecc-context-monitor Hook（异质循环 + 静默检测 + 自限），状态在 `~/.claude/sentinel-state.json`。
- **Agent 失控立即关终端**：发现反复修改/删除/重建文件 → 直接关闭 VS Code 终端。详见 [[agent-self-repair-deletion-loop]]

## Framepack

Framepack MCP 可用，项目 skills 在 `.claude/skills`（framepack-director / template-fuser / hyperframes-builder / reference-miner）。用法详见 `rules/ecc/reference/framepack.md`。
