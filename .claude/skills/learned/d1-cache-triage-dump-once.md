---
name: d1-cache-triage-dump-once
description: "排查 D1 缓存 / 静态站数据：一次落盘本地筛；ai_cache 主键 hash、规则基线单条改、CRLF、iframe 宽度"
user-invocable: false
origin: auto-extracted
---

# D1 / 缓存 / 静态站排查：一次落盘、本地筛，别把大输出塞进对话

**Extracted:** 2026-12-21
**Context:** 排查首页精听演示「译文措辞变了 / 有字幕没译文」：要查 D1 `ai_cache` 缓存行、复算缓存键哈希、用 Playwright 复现。反复远程查询 + 把大段 JSON / 日志贴进对话 + 整文件读取，20 分钟把上下文吃到 90%；其中很多时间花在重复取同样的数。

## Problem

一次小问题需要看 D1 表、缓存键和页面行为时，默认做法容易变成：

- 一次次 `wrangler d1 execute ... SELECT ...`，每次把整段结果打印到对话里；
- 把 700KB JSON、整份文件读进上下文；
- 每改一个猜测就重跑一次 Playwright 复现，报告又全量回传；
- 同一份数据反复重新查 / 重算哈希。

结果是问题还没收敛，上下文先满，后面真正改代码时已经没空间。可复用的规则不是「少查」，而是**一次取全、本地筛、只报摘要**。

## Solution

### 1. 先设定调查预算，再动手

- 先 Grep 定位 2–3 个关键入口（≤3 分钟），用 3–5 行白话给出「是什么 / 为什么 / 怎么办」，问一句要不要继续深挖。
- 中间证据随手写进 `D:/Cache/Temp/*.json` 或临时笔记文件，对话里只留结论。
- 同步的常驻记录：memory `investigation-budget.md`（跨会话自动加载的索引）+ 项目 `CLAUDE.md` 沟通偏好里的「排查预算」条。

### 2. D1 一次落盘 + 本地脚本筛

```bash
cd E:/WorkBuddy/CLAW/serverless/jp-auth
npx wrangler d1 execute jp-auth --remote --json \
  --command "SELECT hash, kind, model, updated_at FROM ai_cache WHERE src='demo' ORDER BY updated_at" \
  > D:/Cache/Temp/d1-demo.json
```

```python
import json, collections
rows = json.load(open('D:/Cache/Temp/d1-demo.json', encoding='utf-8'))[0]['results']
print(len(rows), collections.Counter(r['kind'] for r in rows))
print([r['updated_at'] for r in rows][:5])
```

- `--json` 输出是数组 `[{"success":true,"results":[...],"meta":{...}}]`，取 `[0]['results']`。
- **`ai_cache` 的主键列叫 `hash`，没有 `key` 列**；写 `SELECT key ...` 会报 `no such column: key`。
- 只打印计数、时间分布、前几个样本；需要看全文时再按行 `Read` 片段，不要把整份 JSON 输出到对话。

### 3. `check_rules.py` 行数基线只改单条

`build/rule_baseline.json` 的容差是 `lines + 50`。超基线时：

- ❌ 不要跑 `python build/check_rules.py --update-baseline`（会重写全部条目，产生几百行无关 diff）；
- ✅ 只手工改报错的那一个文件的 `lines`（例如 `build/listen_page.py`、`E:/WorkBuddy/CLAW/serverless/jp-auth/src/index.js`），重跑确认通过。

### 4. 改 CRLF 文件要用二进制往返

`build/listen_page.py` 等工作副本是 `\r\n`。用 Python 改写时：

```python
raw = open(p, 'rb').read().decode('utf-8')
crlf = '\r\n' in raw
s = raw.replace('\r\n', '\n')
# ... replace ...
open(p, 'wb').write((s.replace('\n', '\r\n') if crlf else s).encode('utf-8'))
```

否则写回 LF，`git diff` 整个文件都变，原有行号基线也乱。

### 5. 首页 iframe 演示的测试宽度

- 首页两个演示 iframe 的宽度 = 卡片宽度（桌面约 430px、手机约 302px），高度由子页 `jpListenHeight` 回传自动撑开；直接以 1280px 宽打开 `listen.html?embed=1` 会命中 `@media (max-height:760px) and (min-width:821px)` 给 `.ls-stage` 的 `max-height`，16:9 比例测试会假失败。测 embed 版式用桌面/手机卡片宽度，或直接截首页 `#listen-promo`。
- pytest 的 `http_base` 服务的是 `D:\Cache\Temp\w6-build`，里面 `listen.html` 可能是旧的；测试要用 `page.route("**/listen.html*", lambda r: r.fulfill(..., body=build_listen_html()))` 上线最新模板（`build_listen_html` 来自 `test_w32_listen.py`）。

### 6. 改实现前先 grep 静态接线测试的旧令牌

项目里有测试直接断言源码字符串，例如 `tests/test_worker_quality.py::test_worker_w77_wiring` 检查 `index.js` 里的 `cacheCuesHash(items)`。把整块哈希改成按句哈希后，这条静态测试会挂；改实现前先 `grep -n "<旧片段>" tests/`，同步更新断言，别把「接线测试挂了」当成产品 bug。

## When to Use

- 需要查 Cloudflare D1 / `ai_cache` / Worker 日志或缓存键来定位线上问题。
- 排查一个 bug 时已经感觉「开了很多次查询 / 复现」「上下文开始满」——立刻停，改用一次落盘 + 本地筛。
- 改了 `build/` 或 Worker 源码后 `check_rules.py` 报行数超基线。
- 在 `music bofang/tests` 里给首页 iframe 演示做布局断言。
