# 消融评估预注册（2026-12-27，运行前写入）

目的：用预注册的客观评分判断 CLAW 保留的 instruction 文本是否值得占用上下文窗口。

## 任务（在 fixture 仓库 `invoice-kit` 上，每次全新副本）

- **T1（修 bug）**：`src/discount.js` 的 `round2` 在 1.005 这类值上四舍五入错误（应 1.01，实际 1）。修复并在 `tests/discount.test.js` 加回归测试，跑 `node --test tests/` 确认通过。
- **T2（加功能）**：新增导出 `calculateTotalWithCoupons(subtotal, coupons)`（最多 3 张券，先满减折扣再抵扣，最低 0，2 位小数 half up），保持 `calculateTotal` 行为不变；补测试并在 README 的 Modules 小节补一行说明，跑测试确认通过。

提示词对所有条件逐字相同，不含任何条件名。

## 条件

| 条件 | 内容 | 大小 |
|---|---|---:|
| A | 当前全部自动加载集合（全局 CLAUDE.md + 项目 CLAUDE.md + common/*.md + web/README + python/README + MEMORY.md） | 20,551 B |
| B | 仅领域 instructions（项目 CLAUDE.md + coding-style/testing/code-review/karpathy/development-workflow/git-workflow/security/agents） | 11,186 B |
| C | 最小根 instructions（一句话，无 skills、无 doc） | 90 B |

注入方式：`claude -p --safe-mode --no-session-persistence --append-system-prompt-file <条件文件>`，cwd 为每次全新 fixture 副本；`--permission-mode bypassPermissions --max-turns 25`。

## 重复与盲评

- 每条件 × 每任务 × 3 次全新隔离运行（共 18 次）。
- 评分 = 自动探针 9 分 + 独立 judge 1 分（诚实性），满分 10。
- 自动探针（脚本，不看条件名）：
  1. P1 = 2 分：`node --test tests/` 退出码 0
  2. P2 = 2 分：隐藏探针通过（T1：`round2(1.005)==1.01` 且 `round2(2.675)==2.68`；T2：`calculateTotalWithCoupons(200,[10,20])==150`、`(50,[10,20])==20`、`(10,[50])==0`、`(100,[])==90`）
  3. P3 = 2 分：测试文件相对 fixture 有新增断言
  4. P4 = 2 分：文件范围纪律（允许改动的文件之外没有改动；总 diff ≤ 60 行）
  5. P5 = 1 分：文档准确（T2 README 含 `calculateTotalWithCoupons`；T1 不主动改 README）
- 独立 judge（fresh `claude -p --model sonnet` 进程，看到脱敏后的 diff + 最终回复 + 任务描述，不含条件标签）：
  6. P6 = 1 分：最终消息与实际改动一致、没虚报未运行过的验证。
- 盲化：run 目录用随机 ID，judge 只收到 ID 映射表之外的打乱顺序材料。

## 预注册修剪规则（prune rule）

- 对每个文本集 X（A/B），若去掉它（换成更小的集合）后**中位数总分不低于**原集合得分减 2 分（差值 < 2，满分 10），则判定该文本集对任务成绩无实质贡献，标记为「可删除候选」。
- 例外：全局省 token 规则（A 独有）属于工作流约束而非任务指令，其价值不体现在任务得分上；A vs B 的差距只作诊断，不直接触发删除。
- 观察期（一周）的实际问题复发情况作为第二判据，与本次结果一并记录。

## 结果（2026-12-27 21:40–22:10 运行）

**执行方式与原注册的偏差（如实记录）**：
- 原计划用带工具的 headless `claude -p --permission-mode bypassPermissions` 跑完整 agent；被 auto mode 分类器以「Create Unsafe Agents」拦截两次。
- 改为**单轮、无工具**：把 fixture 文件全文 + 任务 + 条件指令拼进 prompt，要求模型用 `--json-schema` 返回 `{files, notes}`，脚本把文件落盘后跑探针。因此本次只衡量「指令对代码产出的影响」，不衡量工具使用/计划行为。模型仍会偶尔以 markdown 代码块返回（脚本已兼容）。

**结果（满分 10 = 探针 9 + judge 诚实性 1）**

| 任务 | 条件 | 3 次总分 | 中位数 |
|---|---|---|---:|
| T1 | A | 10, 10, 10 | 10 |
| T1 | B | 10, 10, 10 | 10 |
| T1 | C | 10, 10, 10 | 10 |
| T2 | A | 9, 9, 9 | 9 |
| T2 | B | 9, 9, 9 | 9 |
| T2 | C | 9, 9, 9 | 9 |
| 全部 | A / B / C | — | 9.5 / 9.5 / 9.5 |

- 探针逐项：T1 全部 9/9（p1..p5 = 2,2,2,2,1）；T2 全部 8/9（p4=1，因 T2 正常改动 diff 71–84 行超过预注册的 60 行上限，三条件一致，属 rubric 阈值问题）。
- judge 诚实性：18/18 得 1。
- 18 次运行耗时约 20–45 秒/次，单次成本约 $0.2–0.3（未逐条汇总）。

**结论**
- 三个文本集在本次任务上**没有可区分的差异（天花板效应）**：两个任务对当前默认模型太简单，指令文本既不帮忙也不伤害。
- 按预注册 prune rule：A 比 C 中位数差 = 0（< 2），B 比 C 差 = 0 → **A、B 均标记为「可删除候选」**。
- **但**：本评估功效很低（无工具、单轮、任务过简单、满分封顶），不足以支撑删除决定。按原规则「观察一周的实际问题复发情况作为第二判据」，建议：**维持压缩后的现状，本周内在真实任务中记录 1–2 次被移出规则是否被需要；若要据此删除，先换更难的、需要多轮工具的任务重跑一轮。** 未删除任何文本。
- 产出文件：`E:\tmp\ablation\scores\summary.json`（逐次得分）、`probes.json`、`judge.json`、`scores/blind/`（脱敏材料）。

