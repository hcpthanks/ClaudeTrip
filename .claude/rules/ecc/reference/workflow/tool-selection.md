---
paths:
  - "__never_auto_load__/**"
---

# 工具选择原则

> 摘自 CLAUDE.md（2026-12-27 迁移）。

### 工具选择原则

1. **去商标化** — 基于实际质量对比选择，不基于来源标签（是 CLAW 还是 ECC）
2. **Meta 层不替代 Execution 层** — QSS/karpathy/哨兵/顾问 不替代任何执行工具，它们在关键节点施加约束
3. **场景决定工具** — 同一个功能领域（如规划），不同场景用不同工具，不存在"默认优先"
4. **互补优于排他** — 两套系统在同一领域有不同优势时（如 TDD），两者都用：CLAW 出纪律、ECC 出覆盖面
5. **精简优先** — 如果一个功能 ECC 有而 CLAW 无（如 eval-harness），直接用 ECC；反之亦然（如 systematic-debugging）。不因为"没有对应品"而凑合
6. **研究漏斗** — 先广度(agent-reach) → 再深度(browser-use/web-access) → 再分析(VideoDB)，不跳过任何一层
