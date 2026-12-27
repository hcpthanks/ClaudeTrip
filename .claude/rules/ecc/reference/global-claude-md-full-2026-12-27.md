---
paths:
  - "__never_auto_load__/**"
---

# 全局省 token 规则（所有项目生效）

## 读
- 先 Grep 定位；Read 必须带 offset/limit，单次 ≤250 行。超过 300 行的文件禁止整读，一次只读命中的一段。
- 不整份打印 JSON、日志、jsonl、CSS/HTML/JS、diff；先聚合或重定向到仓库外临时文件，只取需要的字段或片段。
- 任何单次工具输出控制在约 8k 字符内：大结果只输出「计数 + 前 3 条 + 例外 + 落盘路径」；`diff` 用 `--stat` 或只看关键 hunk，禁止 `diff -u | head -300` 这类大段灌入主会话。
- 图片 / 截图也按需读：一次只挑能证明问题的 1–2 张，不逐张扫描所有页面截图。
- 同一段内容不重复读；改完不重读验证（Edit 失败会报错）。

## 会话
- 一个任务 / 一个阶段一个会话，做完或结论落盘后立刻 /clear；不把无关任务堆进同一会话。一个会话出现 2–3 个独立任务或超过约 2 小时，主动收尾并提醒切分。
- 上下文过半先 /compact（200k 窗口约 100k；看到单轮输入里未命中缓存的 token 明显上涨也先 /compact）；阶段结论先写进文件，下一轮从文件读，不靠聊天记录。
- 同一会话内不改 CLAUDE.md（全局和项目版）、settings、hooks、MCP 工具列表，不切模型或供应商；规则 / 文档更新放到会话收尾后单独提交，必要时新开会话验证。

## 干活
- 调研、搜索、多文件排查默认交给子 agent / Workflow：主会话只收 ≤20 行摘要和链接，不把几十次 WebSearch、原始页面或整份文件结果灌进主会话。
- 批量、重复、可脚本化的任务写成脚本一次跑完；脚本自带摘要输出（默认只打计数、top 3 例外、输出文件路径），不 print 原始 JSON / 长表格，需要细节再 grep 临时文件。
- 全量测试 / 全量构建只在最终验收或跨模块改动时跑一次；先跑定向测试，失败就修，修完只重跑受影响文件，不连续两轮跑全量。
- 一轮里尽量把该做的做完，不为一个小问题反复试探。
- 清理 / 构建产物目录：删除前先做 containment 检查——不能是盘符根、源目录、发布目录（docs / dist / public）或任何 git 仓库内路径；测试输出只写仓库外临时目录。`shutil.rmtree`、`rm -rf`、`rimraf`、Node `fs.rm` 都没有根目录保护。
- 开发流程按 Skills For Real Engineers：先对齐 → TDD → 双轴审查；详见 `E:\WorkBuddy\CLAW\.claude\rules\ecc\common\development-workflow.md`。

## 省钱
- 高峰价翻倍：工作日 9–12 点、14–18 点只做轻活（问答、读代码、改小文件）；全量测试、批量生成、截图矩阵、大 Workflow、部署等重活排到工作日 18 点后或周末。跑任何预计超过 5 分钟的命令前先看当前时间；已在高峰就只做必要的小验证。
- 缓存命中价约为未命中的 1/50，靠前缀稳定：同一会话内不改 CLAUDE.md、settings、hooks、MCP 工具列表，不切模型或供应商，不在开头插入时间戳或每轮变化的内容。长任务前和跨阶段看一次 /cost 或 cc-switch；缓存未命中或上下文暴涨就停下 /compact。
- 一把 Key 只给一个用途，只从环境变量读；不写进代码、配置或仓库，不贴给第三方网站。怀疑泄露就换 Key，不要只删。
- 长任务开始前先看 /cost 或 cc-switch 的当日用量；日额度是兜底，不是目标。

## 输出
- 回复简短；不贴大段日志、整份文件、完整 diff，除非用户明确要求。工具输出和截图同样按此算：先给结论和数字，细节放文件或链接。

## 会话收尾自检（提交前 30 秒）
- [ ] 还有独立任务没拆出去？写进交接再 /clear。
- [ ] 今天高峰时段跑过重活？下次排到 18 点后 / 周末。
- [ ] 整读过大文件或打印过 >8k 的工具输出？改读片段 / 脚本摘要。
- [ ] 本次改过 CLAUDE.md / settings / 模型？下次留到会话结束再改。

## 环境踩坑
WSL / Docker / 代理 / 下载相关的问题，先读 `.claude/docs/pitfalls-windows.md`。

# graphify
- **graphify** (`~/.claude/skills/graphify/SKILL.md`) - any input to knowledge graph. Trigger: `/graphify`
When the user types `/graphify`, use the installed graphify skill or instructions before doing anything else.
