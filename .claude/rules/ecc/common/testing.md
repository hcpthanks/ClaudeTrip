# Testing Requirements（核心）

> 完整版：`rules/ecc/reference/common/testing.full.md`

- **覆盖目标**：有单测的模块 80%；浏览器/子进程/CLI 管线以关键路径套件为门禁，新代码必须补测试。
- **测试类型**：单元 / 集成 / E2E（关键用户流）。
- **TDD**：先写测试 → 跑失败（RED）→ 最小实现 → 跑通过（GREEN）→ 重构 → 验覆盖率。
- **失败排查**：先查隔离性、mock 正确性；修实现不改测试（除非测试本身错）。
- **结构**：Arrange-Act-Assert；命名写清被测行为（如 `returns empty array when no markets match query`）。
