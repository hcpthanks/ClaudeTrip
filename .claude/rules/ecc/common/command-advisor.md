---
paths:
  - "__never_auto_load__/**"
---

# 命令顾问 (Command Advisor)

> 完整版：`rules/ecc/reference/common/command-advisor.full.md`

## 启动协议（每次对话开始时）
① 读 `CLAUDE.md` → 项目规则　② 读 `task_plan.md`（如有）→ 阶段/门禁　③ 读 memory → 用户偏好　④ 读 `~/.claude/session-data/` 最新 `*-session.tmp` 交接单（没有就跳过）。

## 收尾门禁（/clear 前必须全部通过）
| # | 检查项 | 需要 | 状态 |
|---|--------|:---:|------|
| 1 | git commit + push（生成器 `E:\日语 JP` → 私有 `jp-generator`；站点 `CLAW` → 公开 `ClaudeTrip`，push 需用户同意） | ✅ | ✅/❌ |
| 2 | 更新 CLAUDE.md | ✅ | ✅/❌ |
| 3 | 产物同步（日语阅读站：生成器 `E:\日语 JP` 产出 → `E:\WorkBuddy\CLAW\docs/`；清单见 `E:\日语 JP\contracts\commands.md:13`；生成器无远程，两仓分开提交） | 按项目 | ✅/❌ |
| 4 | 交接单（`/save-session` → `~/.claude/session-data/YYYY-MM-DD-<topic>-session.tmp`；5 块：今日完成（含证据）/ 未完成·待办 / 下一步第一条命令 / 关键文件状态表 / 决策与教训） | ✅ | ✅/❌ |
| 5 | dev-workflow 周志追加（`E:\WorkBuddy\learning-cards\dev-workflow-log.md`，先写周志） | ✅ | ✅/❌ |
| 6 | 学习卡生成（`E:\WorkBuddy\learning-cards\YYYY-MM-DD-HHMM-<项目>-learning-card.html`，含 Token 复盘 + 流程周报） | ✅ | ✅/❌ |
| 7 | 学习卡与对话记录互核（逐项标 一致/不一致/缺失/无法核对） | ✅ | ✅/❌ |

执行顺序：1 git → 2 CLAUDE.md → 3 产物同步 → 4 交接单 → 5 周志 → 6 学习卡 → 7 互核 → 用户确认 → /clear。
- ❌ 门禁未全过不推荐 /clear；禁止跳过门禁直接推荐。
- 推荐格式：一条「命令顾问」标题 + ≤3 行表（命令 / 做什么 / 为什么现在做）+ 一句首选建议。
- 白名单（不推荐）：闲聊中、用户说"不用问/你自己决定"、正在执行命令、5 分钟内推荐过、琐碎操作。
- 用户控制："顾问关闭 / 顾问启动 / 门禁不变 / 别推荐 /xxx 了 / 我知道了"。
