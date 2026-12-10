# Development Workflow

> This file extends [common/git-workflow.md](./git-workflow.md) with the full feature development process that happens before git operations.

The Feature Implementation Workflow describes the development pipeline: research, planning, TDD, code review, and then committing to git.

> **🔥 Core Principle: `/plan` first, confirm, then `/tdd`.**
> Never skip the confirmation gate — present the plan, get explicit user approval, and only then start implementing with TDD. Planning without confirmation wastes work; coding without planning wastes time.

## Feature Implementation Workflow

0. **Research & Reuse** _(mandatory before any new implementation)_
   - **GitHub code search first:** Run `gh search repos` and `gh search code` to find existing implementations, templates, and patterns before writing anything new.
   - **Library docs second:** Use Context7 or primary vendor docs to confirm API behavior, package usage, and version-specific details before implementing.
   - **Exa only when the first two are insufficient:** Use Exa for broader web research or discovery after GitHub search and primary docs.
   - **Check package registries:** Search npm, PyPI, crates.io, and other registries before writing utility code. Prefer battle-tested libraries over hand-rolled solutions.
   - **Search for adaptable implementations:** Look for open-source projects that solve 80%+ of the problem and can be forked, ported, or wrapped.
   - Prefer adopting or porting a proven approach over writing net-new code when it meets the requirement.

1. **Plan First**
   - Use **planner** agent to create implementation plan
   - Generate planning docs before coding: PRD, architecture, system_design, tech_doc, task_list
   - Identify dependencies and risks
   - Break down into phases

2. **TDD Approach**
   - Use **tdd-guide** agent
   - Write tests first (RED)
   - Implement to pass tests (GREEN)
   - Refactor (IMPROVE)
   - Verify 80%+ coverage

3. **Code Review**
   - Use **code-reviewer** agent immediately after writing code
   - Address CRITICAL and HIGH issues
   - Fix MEDIUM issues when possible

4. **Commit & Push**
   - Detailed commit messages
   - Follow conventional commits format
   - See [git-workflow.md](./git-workflow.md) for commit message format and PR process

5. **Behavioral Discipline** (see [karpathy-guidelines.md](karpathy-guidelines.md))
   - Apply four principles: Think Before Coding, Simplicity First, Surgical Changes, Goal-Driven Execution
   - Every changed line must trace to the user's request

6. **Pre-Review Checks**
   - Verify all automated checks (CI/CD) are passing
   - Resolve any merge conflicts
   - Ensure branch is up to date with target branch
   - Only request review after these checks pass

## Skills For Real Engineers（所有项目）

> 完整技能在 `E:\WorkBuddy\CLAW\skills-main\skills-main\skills\`（engineering / productivity）。
> 用到时先读对应 `SKILL.md`；项目 `CLAUDE.md` 与本规则冲突时，以项目为准。

1. **先对齐再动手**：非琐碎改动先让 agent 反问需求，直到设计树的每个分支都有答案（grill）。不要默默假设。
2. **共享语言**：术语写进项目的 `GLOSSARY.md`；变量、函数、文件名统一用术语，既省 token 也少歧义。
3. **小步可验证**：写测试 → 红 → 实现 → 绿（TDD）；每个改动都给出可执行的验证命令，不凭感觉说「好了」。
4. **难 bug 走诊断循环**：先造一个能红的反馈回路 → 最小化 → 假设 → 加观测 → 修复 → 回归测试。
5. **设计深模块**：小接口后面藏大量行为；接口就是测试面；用删除测试判断模块是否只是直通。
6. **流程链**：需求 → `to-spec` → `to-tickets` → `implement`（内含 TDD）→ `code-review` → `pr`。
7. **提交前双轴审查**：Standards（项目规范 + Fowler 坏味道）与 Spec（是否实现需求）分开报告，不互相掩盖。
8. **定期架构审视**：每几天跑一次 `improve-codebase-architecture`，只列候选，不顺手重构。
9. **会话收尾**：`handoff` 记录状态供下一个会话接手；`retro` 提出环境改进（导航、检查、标准、工具）。
10. **仓库文本清债**：`AGENTS.md` / `CLAUDE.md` / rules / skills / 计划文档按 [text-debt.md](text-debt.md) 审计——能转成代码、lint、测试、hook 的先下沉，剩下的用盲法消融验证是否值得占上下文；反复出现的失败模式写成检查，不新写散文。新项目接入、根指令变长、同类错误反复出现时执行。
11. **不做**：不为单次使用写抽象，不提前泛化，不顺手改无关代码；每一行改动都要能追溯到请求。
