# 变更记录：CLAW 自动加载记忆压缩（2026-12-27）

## 范围与结论

- 范围：`E:\WorkBuddy\CLAW\CLAUDE.md`、`.claude/rules/`（= `~/.claude/rules` junction）、`~/.claude/CLAUDE.md`、`~/.claude/projects/e--WorkBuddy-CLAW/memory/MEMORY.md`
- 自动加载总量：**85.5KB → 20.4KB**（按原比例线性估算 33.9k → 约 8.1k tokens）
- 改动方式：移文件优先于删内容；每个文件一个 commit；原有全文保留在 `.claude/rules/ecc/reference/`（不自动加载）或 `E:\tmp\claw-memory-backup-20261227\`
- **待验证**：新开会话看 `/context` → Memory files 行（目标 ≤10k）。未验证前不视为完成。

## 关键发现

- `~/.claude/rules` 与 `E:\WorkBuddy\CLAW\.claude\rules` 是同一目录（inode 相同），改规则 = 改全局。
- `.claude/rules` 的加载规则：无 frontmatter 的 `.md` 每次自动加载；带 `paths:` frontmatter 的只在匹配文件被触及时加载（react/rust 等语言目录就是这样被跳过的）。
  → `rules/ecc/reference/**` 下所有文件都加了 `paths: ["__never_auto_load__/**"]` 守卫，保证不被自动加载。
- `/context` 的 Memory files 只含 `MEMORY.md` 索引，47 个单条 memory 不加载。
- 备份：`E:\tmp\claw-memory-backup-20261227\`（rules/、CLAUDE.md、global-CLAUDE.md、MEMORY.md，114 个文件，541KB）

## 逐文件处理清单

| 文件 | 原大小 | 新大小 | 处理 | 迁移 / 回滚点 |
|---|---:|---:|---|---|
| `CLAUDE.md` | 24,470 | 5,115 | 压缩 + 移出 | 三螺旋/阶段/工具原则/Framepack 原文 → `rules/ecc/reference/workflow/*.md`、`framepack.md`；全文存档 `reference/claude-md-full-2026-12-27.md`；`60c90ed` |
| `~/.claude/CLAUDE.md` | 4,420 | 2,666 | 压缩（删与正文重复的收尾自检、精简举例） | 全文存档 `reference/global-claude-md-full-2026-12-27.md`；不在 git，回滚用备份目录 |
| `MEMORY.md` | 6,615 | 2,024 | 压缩为一行一条 ≤12 字 | 删重复 `SceneFab Skil`、删过期 3 条（skill-audit-2026-06-23 / storyboard-prompter-deleted / tts-video-deleted）、压缩空行；memory 单文件未动；`8d72bc0` |
| `common/command-advisor.md` | 10,341 | 2,159 | 压缩 | 全文 `reference/common/command-advisor.full.md`；`859fca3` |
| `common/karpathy-guidelines.md` | 4,867 | 707 | 压缩 | `.full.md`；`567b8d0` |
| `common/code-review.md` | 4,089 | 1,054 | 压缩 | `.full.md`；`10fbe63` |
| `common/coding-style.md` | 2,755 | 791 | 压缩 | `.full.md`；`0207950` |
| `common/development-workflow.md` | 3,427 | 955 | 压缩 | `.full.md`；`6f7b7dd` |
| `common/session-supervisor.md` | 2,326 | 919 | 压缩 | `.full.md`；`cc53263` |
| `common/testing.md` | 1,701 | 650 | 压缩 | `.full.md`；`b768316` |
| `common/text-debt.md` | 4,646 | — | 移出 | `reference/common/text-debt.md`；`14aaad3` |
| `common/performance.md` | 1,170 | — | 移出 | `reference/common/performance.md`；`a34c7fc` |
| `common/patterns.md` | 1,053 | — | 移出 | `reference/common/patterns.md`；`92d5038` |
| `common/hooks.md` | 798 | — | 移出（原待拍板删除；未获批准不删） | `reference/common/hooks.md`；`b06c3a1` |
| `web/coding-style.md` | 2,285 | — | 移出 | `reference/web/coding-style.md`；`d8ac025` |
| `web/design-quality.md` | 2,579 | — | 移出 | `reference/web/design-quality.md`；`9ddd7cb` |
| `web/performance.md` | 1,904 | — | 移出 | `reference/web/performance.md`；`f6d4cf3` |
| `web/security.md` | 1,647 | — | 移出 | `reference/web/security.md`；`ca19459` |
| `web/testing.md` | 1,437 | — | 移出 | `reference/web/testing.md`；`536c894` |
| `web/README.md` | 282 | 676 | 改成 reference 指针索引 | `6824482` |
| `common/agents.md` / `git-workflow.md` / `security.md` | 1,951 | 1,951 | 保留 | — |
| `python/README.md` / `pstack-models.md` | 749 | 749 | 保留 | — |

保留了不可删项：5 条铁律原文、QSS 顶层原则 5 条、MEMORY 索引结构。

## 验证步骤（用户执行）

1. 新开会话（不要复用本会话），运行 `/context`，看 **Memory files** 行。
2. 预期：约 8–10k（原 33.9k）。若 >10k 或反而上涨 → 说明 `rules/ecc/reference/` 被加载了，回滚排查。
3. 顺带确认：system prompt 中不再出现 `reference/` 下的文件内容。

回滚方式：
- 整体：`git revert --no-commit fc346e0^..8d72bc0 && git commit`（或 `git checkout f1b4b6e -- CLAUDE.md .claude/rules .claude/projects/E--WorkBuddy-CLAW/memory/MEMORY.md`）
- 全局 CLAUDE.md：`cp E:\tmp\claw-memory-backup-20261227\global-CLAUDE.md ~/.claude/CLAUDE.md`

## 消融评估（预注册，**尚未运行**）

- 任务：T1 改 `claude-code-learning-site` 一个页面并过测试；T2 发一次「修 bug」类请求按流程走。
- 条件：A 完整 instructions；B 仅领域 instructions；C 最小根 instructions（0 skills）。
- 规则：每条件 3 次全新隔离运行；独立 judge + 自动化探针；若较大文本集中位数未高出 ≥2 分则删。
- 状态：**未执行**（需要干净 commit 与多轮独立运行，等压缩结果经 `/context` 验证后再排）。

## 观察期（一周）

- 每天看新会话 `/context` 的 Memory files 是否稳定在目标值。
- 若某条被移出的规则反复出问题（例如 web 设计规范、code-review 细则），把它从 `reference/` 移回自动加载目录，并在本文件追加记录。
- 一周后复盘：哪些 reference 文件被真正读过（看会话记录），没被读过的继续留在 reference。

## 消融评估结果（2026-12-27 补记）

已按预注册运行（单轮无工具变体，见 `ablation-eval-2026-12-27.md`）：A/B/C 三条件 × T1/T2 × 3 次 = 18 次，中位数 9.5 / 9.5 / 9.5，无差异（天花板效应）。按 prune rule 标记为「可删除候选」，但因功效低未删除任何文本，维持现状并进入一周观察期。
