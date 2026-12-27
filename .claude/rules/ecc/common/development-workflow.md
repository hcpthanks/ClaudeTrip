# Development Workflow（核心）

> 完整版：`rules/ecc/reference/common/development-workflow.full.md`
> 核心原则：先 `/plan`，确认后再 `/tdd`，永不跳过确认门槛。

1. **调研复用**：先找现有实现/库（`gh search`、Context7、包仓库），优先复用。
2. **规划**：planner 出计划，用户确认后才写代码。
3. **TDD**：先写测试（RED）→ 最小实现（GREEN）→ 重构；单测模块覆盖 80%。
4. **审查**：code-reviewer 立即审，修 CRITICAL/HIGH。
5. **提交**：conventional commits（见 git-workflow.md）。
6. **行为纪律**：见 karpathy-guidelines.md——精准变更，每行可追溯到需求。

日常强制三条（Skills For Real Engineers）：非琐碎改动先对齐（grill）；写测试 → 红 → 实现 → 绿；提交前按 Standards / Spec 双轴审查。
其余流程（to-spec / to-tickets / implement / pr / retro / text-debt）按需读技能。
