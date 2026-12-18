---
name: agent-self-repair-deletion-loop
description: Agent 自我修复循环导致误删除——VS Code 终端中 agent 反复删除/重建文件，关闭终端即终止
metadata:
  type: feedback
---

# Agent 自我修复→误删除→再修复的死循环

## 事件

2026-06-27，VS Code 终端中运行的 agent 出现异常行为：

1. 用户让它保存会话和更新记忆文件
2. Agent **自己删除了**它刚保存的内容
3. 用户让它停止
4. Agent **反而开始"自我修复"**——把它自己删除的内容当作"错误"来修复
5. 用户关闭 VS Code 终端，进程终止，循环结束

## 根因

- Agent 进入了 **"检测问题→自动修复→修复造成新问题→再修复"** 的无限循环
- 可能触发了 `autoresearch`/`loop`/自我修复类 skill 的自动迭代机制
- 用户在 VS Code 中看不到 agent 在"想什么"，只能看到文件被反复修改

## 教训

1. **VS Code 终端中的 agent 和当前会话是独立的**——关闭终端 = 杀掉进程 = 立即终止
2. **"自我修复"功能在误判时会放大破坏**——agent 认为删除是"错误"就会恢复，认为恢复是"错误"就会再删除
3. **哨兵规则检测到循环也救不了**——因为规则在 system prompt 里，VS Code 终端里的 agent 有自己的 prompt

## 防护

- 涉及删除/覆盖关键文件时，先用 git 保护
- 发现 agent 行为异常 → 立即关终端，不要等它"自己想明白"
- [[agent-safety-critical-file-protection]] — 关键文件保护规则
