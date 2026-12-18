---
name: guideline-to-hook-pipeline
description: "三层落地管线：行为准则(基础科学)→检测信号(技术科学)→Hookify+测试(工程技术)，把纸面规则升级为机械执行"
user-invocable: false
origin: auto-extracted
---

# 行为准则 → Hook 自动化管线

**Extracted:** 2026-07-01
**Context:** 将 karpathy-guidelines 的 EXAMPLES.md 从纸面反面案例转化为 4 条 Hookify 规则 + 33 个测试用例。管线本身可复用于任何行为准则文档。

## Problem

行为准则文档（如 karpathy-guidelines、coding-style、security rules）定义了什么该做、什么不该做，但执行完全依赖 LLM 自觉。规则在 system prompt 里 ≠ 规则被执行（[[rules-passive-loading-trap]]）。

直接跳到"写个 Hook"也有问题——不知道检测什么信号、不知道误报率多高、不知道 regex 是否覆盖了边界情况。

## Solution

**三层落地管线**：每一层有不同的产出物和验收标准。

```
基础科学层                      技术科学层                    工程技术层
(违规分类学)                    (检测算法)                    (Hook+测试)
─────────────────────────────────────────────────────────────────────
EXAMPLES.md           →       detection-patterns.md    →     4 条 hookify 规则
定性描述                       定量检测信号                    机械执行
"什么是违规"                   "怎么检测违规"                  "违规时做什么"
                              + 误报率估计                    + 33 个测试用例
                              + 决策树                        + regex 验证脚本
```

## When to Use

触发条件：
- 你有一个行为准则文档，想把它从"被动文本"升级为"主动检查"
- 你发现某条规则反复被违反，想加自动化拦截
- 你要判断某个检测信号应该放 Hookify 还是 JS Hook 还是 System Prompt

## 管线步骤

### Step 1: 基础科学层 — 违规分类

输入：行为准则文档（如 EXAMPLES.md）
输出：每条规则的违规信号清单，标注"可检/不可检"

关键问题：
- 这个违规是什么样的？（从反面案例中提炼信号）
- 它在真实 LLM 行为中频率多高？（决定优先级）
- 它能不能被机械检测？（决定放哪一层）

### Step 2: 技术科学层 — 检测算法

输入：违规信号清单
输出：detection-patterns.md，包含：
- 每个信号的 regex pattern / JS 伪代码
- 误报率估计（TP / TN / EC 分析）
- 综合决策树（哪个信号放 Hookify、哪个放 JS Hook、哪个只能放 System Prompt）
- 信号优先级（P0 block / P1 warn / P2 info）

### Step 3: 工程技术层 — Hook + 测试

输入：detection-patterns.md 中的高可行性信号
输出：
- Hookify `.local.md` 规则（轻量、regex、即时反馈）
- 测试用例（每个信号至少 2 TP + 2 TN + 2 EC）
- Regex 验证脚本（确保 pattern 正确匹配目标信号）

## 关键技术决策

### Hookify vs JS Hook vs System Prompt 的分界线

| 检测能力 | 放哪里 | 理由 |
|---------|--------|------|
| 单字段 regex 匹配 | Hookify | 零成本，即时生效 |
| 多字段逻辑组合 | Hookify conditions | 如 old_text 无 X 且 new_text 有 X |
| 需要 diff 算法 | JS Hook | Hookify 只能对 old/new 分别做 regex |
| 需要跨调用状态追踪 | JS Hook | 如"本轮改过实现但没改测试" |
| 需要理解用户意图 | System Prompt | 如"模糊需求不追问"——AI-hard 问题 |

### 误报率驱动的动作选择

| 误报率 | 动作 | 理由 |
|:---:|------|------|
| < 5% | block | 几乎不会误拦，可以硬拦截 |
| 5-15% | warn | 有噪音但可接受 |
| 15-40% | warn + 预期用户经常跳过 | 告诉用户为什么可能误报 |
| > 40% | 考虑不放 Hook，或接受纯提醒角色 | Docstring creep 就属于这一类 |

## 完整案例：karpathy-guidelines 管线

| 原则 | 违规信号 | 检测方式 | 误报率 | 动作 |
|------|---------|---------|:---:|------|
| Simplicity First | 策略模式/ABC/Protocol 滥用 | Hookify regex | 20-30% | warn |
| Surgical Changes | 顺路加返回类型标注 | Hookify regex (old vs new) | 15-25% | warn |
| Surgical Changes | 顺路加 docstring | Hookify regex (old vs new) | 40-60% | warn |
| Goal-Driven | 修改实现但没改测试 | Stop hook (全量提醒) | 30-50% | warn |
| Think Before Coding | 未读文件即写 | 已有 gateguard-fact-force | — | block |
| Surgical Changes | 引号风格漂移 | 需要 JS diff 分析 | — | Phase 2 |

## 与 QSS 五层大厦的对应

此管线本身就是钱学森"从定性到定量综合集成法"在代码质量自动化中的具体应用：
- 基础科学层 = "定性"（违规分类学）
- 技术科学层 = "定性定量相结合"（检测算法设计）
- 工程技术层 = "定量"（Hook 机械化执行 + 测试验证）
