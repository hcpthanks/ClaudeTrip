---
name: engine-first-data-defers-model
description: "双层系统组件（Hook+Agent）的设计顺序——先引擎层(P0)收集真实运行数据，用数据指导模型层(P1)设计，而非凭空写Agent prompt"
user-invocable: false
origin: auto-extracted
---

# 引擎先落地，数据驱动模型层设计

**Extracted:** 2026-06-30
**Context:** 哨兵系统 P0→P1 的决策——P0 先实现 Hook 层（引擎强制执行），运行观察积累真实异常数据，P1 的 Agent design 等 07/30 回顾时基于数据决定。避免闭门造车的 Agent prompt。

## Problem

当一个系统组件同时有引擎层（Hook脚本，PostToolUse 强制执行）和模型层（Agent/LLM，需显式调用）两个实现路径时，常见做法是**同时设计两层**——Hook 做机械检测，Agent 做语义分析。但模型层的设计（Agent system prompt、判定阈值、调用时机）如果没有真实运行数据支撑，很容易变成：
- 阈值全靠猜（"3次重试算异常？5次？"）
- Agent prompt 是凭空写的（不知道真实异常长什么样）
- 调用时机过于频繁或过疏（没有实际触发频率数据）

## Solution

**分层实施，引擎先行：**

```
P0: 引擎层（Hook）先落地
  ├── 机械可检测的信号 → Hook 实现
  ├── 收集真实运行数据 → sentinel-state.json + sentinel-log.jsonl
  ├── 阈值用保守值（宁可漏报，勿误报）
  └── 运行观察 N 天
         ↓
     基于真实数据回答：
     - 每种异常的实际触发频率？
     - 误报率？用户在哪些情况下说了"这次不用问"？
     - 哪些阈值需要调整？
         ↓
P1: 模型层（Agent）基于数据设计
  ├── Agent prompt 加入真实异常案例
  ├── 阈值用统计中位数而非猜测值
  └── 调用时机基于实际触发频率
```

## When to Use

- 任何需要同时有 Hook + Agent 的 Claude Code 系统组件
- 不确定"Agent 应该什么时候被调用"时
- 不确定"怎么判断 X 算异常"时（先用 Hook 收集数据，再用中位数/分位数定义阈值）
- 修 rules-passive-loading-trap 的新组件——先确保引擎层能强制运行，再考虑 LLM 辅助

## 反例：不应该分层实施的场景

- 纯语义任务（没有机械可检测的信号）→ 只能 Agent
- 纯机械任务（不需要语义理解）→ 只需 Hook
- 一次性脚本 → 不需要收集数据

## Related

- [[rules-passive-loading-trap]] — 被动规则失效的根因，本模式的动机
- `sentinel-p0-hooks.md` (project learned) — 哨兵 P0 的具体实现
- [[session-supervisor]] — 哨兵规则定义
