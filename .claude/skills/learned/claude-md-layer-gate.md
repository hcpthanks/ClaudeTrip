---
name: claude-md-layer-gate
description: "修改 CLAUDE.md 前须通过钱学森五层大厦层次审核——总体设计部只指路不执行"
user-invocable: false
origin: auto-extracted
---

# CLAUDE.md 修改层次门禁

**Extracted:** 2026-06-30
**Context:** 将 HTML→PDF 经验写入 CLAUDE.md 时，未经系统论审核直接加入具体工具禁令，导致工程技术层规则污染了总体设计部层，被系统论框架打回修正。

## Problem

每次 learned 踩坑后，自然的冲动是把规则写入 CLAUDE.md——因为它是每次会话自动加载的最显眼位置。但 CLAUDE.md 在钱学森五层大厦中处于 **总体设计部层**，它的职责是"项目是什么、去哪找答案"，不是"用什么工具、避开什么坑"。

把工程技术层的具体工具选择规则直接写入 CLAUDE.md，造成：
1. **层次污染**：总体设计部层塞满了具体 CLI 命令、工具名、错误消息
2. **封闭系统**：写死禁令（"永远不要用X"）堵死了降级路径
3. **维护膨胀**：每个 learned 经验都往 CLAUDE.md 塞，几个月后 CLAUDE.md 变成垃圾桶

## Solution

**每次要修改 CLAUDE.md 时，先用钱学森五层大厦做层次审核：**

| 层级 | 对应文件 | 允许的内容 | 不允许的内容 |
|------|---------|-----------|------------|
| **总体设计部** | CLAUDE.md | 指路：指向哪个 skill/wiki/文件 | 具体工具名、CLI 命令、错误消息、禁令列表 |
| **基础科学** | rules/ 目录 | 通用原则和标准 | 特定语言/工具的实现细节 |
| **技术科学** | language-specific rules | 框架模式、惯用法 | 一次性的 bug workaround |
| **工程技术** | learned skills、项目 SKILL.md | 具体工具选择、命令、错误修复 | — |

**门禁流程：**

```
要写入 CLAUDE.md 的规则
  ↓
问：这条规则包含具体工具名/CLI 命令/错误消息吗？
  ├── 是 → 不应该放 CLAUDE.md → 放入 learned skill，CLAUDE.md 只写一句指路
  └── 否 → 问：这是"项目是什么/去哪找"还是"怎么做"？
           ├── 是什么/去哪找 → ✅ 可以放 CLAUDE.md
           └── 怎么做 → ❌ 应该放 learned skill 或 SKILL.md
```

**正确格式对比：**

```markdown
# ❌ 错误：CLAUDE.md 塞了工程技术层规则
## HTML → PDF 转换（铁律）
在 Windows 上将 HTML 转为 PDF 时，禁止依次试探 WeasyPrint / wkhtmltopdf。
直接使用 Playwright：python -m law_ai.pdf input.html

# ✅ 正确：CLAUDE.md 只指路
## HTML → PDF 转换
在 Windows 上将 HTML 转为 PDF 时，不要逐一试探不同工具。直接查 learned skill：
[windows-html-to-pdf-playwright](路径)
（已覆盖 WeasyPrint/wkhtmltopdf/Edge CLI 在 Windows 上的全部已知坑）
```

**决策信号：CLAUDE.md 里出现具体工具名（WeasyPrint/Playwright/Edge）、具体命令（`python -m law_ai.pdf`）、或"禁止/永远不要"等禁令 → 层次污染。**

## When to Use

- 任何往 CLAUDE.md 添加规则/铁律/约束时
- 任何往 CLAUDE.md 添加来自 learned 经验的"教训"时
- 怀疑某个 CLAUDE.md 已有规则是否层次错乱时（回查诊断）
- 跨项目通用——不限于 LAW-AI
