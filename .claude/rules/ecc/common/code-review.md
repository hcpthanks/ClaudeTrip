# Code Review Standards（核心）

> 完整版：`rules/ecc/reference/common/code-review.full.md`

**强制触发**：写完/改完代码、提交共享分支前、安全敏感改动（认证/支付/用户数据）、架构改动、合并 PR 前。
提交前先跑项目自带规则检查（如 `python build\check_rules.py`）；脚本能覆盖的不手工重复。

**Checklist**：可读命名 / 函数 <50 行 / 文件 <800 行 / 嵌套 ≤4 层 / 显式错误处理 / 无硬编码密钥 / 无 console.log / 无顺路改动 / 新功能有测试 / 单测模块覆盖 ≥80%。
**安全触发**（认证、输入处理、DB 查询、文件系统、外部 API、加密、支付）→ 用 security-reviewer agent。

| 级别 | 含义 | 动作 |
|---|---|---|
| CRITICAL | 安全漏洞或数据丢失 | BLOCK，必修 |
| HIGH | bug 或重大质量问题 | 合并前修 |
| MEDIUM | 可维护性 | 考虑修 |
| LOW | 风格 | 可选 |

通过标准：无 CRITICAL/HIGH。相关：testing.md、security.md、git-workflow.md、karpathy-guidelines.md。
