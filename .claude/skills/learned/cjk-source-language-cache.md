---
name: cjk-source-language-cache
description: "中日素材语言：服务端唯一真相源，按有效句加权判定，短句假名不算"
user-invocable: false
origin: auto-extracted
---

# 中日素材语言以转写结果为准

**Extracted:** 2026-12-12
**Context:** 中文视频的字幕被当成日语，讲解 / 翻译方向反了；前端按文本猜语言又会误判。

## Problem

1. 只用「的了是我你他这那吗呢吧们个很没什怎」判中文，中文歌词常常一个都没有，
   于是回落到日语，`from=ja`，中文被译成中文。
2. 前端按文本猜语言不可靠：纯汉字短句可能是日语，也可能是中文；同一段字幕
   第一次猜 ja、第二次猜 zh，就会出现「第一次中文、第二次日语」。
3. 讲解 / 翻译缓存键不带源语言时，第一次的错误结果会一直命中。

## Solution

语言只在一个地方定：转写完成时写 `ingest_jobs.lang`。

- Worker 转写：优先用 fun-asr 返回的 `transcript.language`；没有才按整条字幕兜底。
- `/ingest-cues` 把 `lang` 返回给前端；前端有 `lang` 就照用，只有老任务 / 池材料
  没有 `lang` 时才看文本（假名 → ja，简体专用字 → zh，默认 ja）。
- `/explain`、`/translate`、`/translate-track` 都接收 `src`（上传任务 id），服务端查库：

```js
async function langOfSource(env, uid, src) {
  const id = String(src || '').trim().slice(0, 80);
  if (!id) return '';
  const row = await env.DB.prepare(
    'SELECT lang FROM ingest_jobs WHERE id = ? AND user_id = ?'
  ).bind(id, uid).first();
  return row && (row.lang === 'ja' || row.lang === 'zh') ? row.lang : '';
}

const srcLang = await langOfSource(env, uid, body.src);
const from = srcLang === 'zh' ? 'zh'
  : srcLang === 'ja' ? ''
  : (body.from === 'zh' || guessLangFromText(text) === 'zh' ? 'zh' : '');
```

- 任务语言优先于前端 `from`，前端不拿文本覆盖服务端结果；池 / 单元 / 演示没有任务行，
  才回落到 `from` / 文本。
- 缓存键带上解析后的语言并升版本：`tr5:${lang}|...`、`ex3:${lang}|...`；
  升级时清掉旧前缀（`tr4:`、`ex2:`）。
- 回填脚本的判定规则要与 Worker 一致（`backfill-lang.mjs` 直接 import `guessLangFromCues`）；
  校正 `status != 'deleted'` 且与逐句投票不一致的任务，deleted 不碰。

### 2026-12-17 增补：真相源的值也会判错

**现象**：中文配音被写成 `lang='ja'`，翻译/术语/讲解/核对全链路一致错。
**根因**：fun-asr 原始返回只有 `channel_id / content_duration_in_milliseconds / text / sentences`，
**没有 `language` 字段**；旧 `guessLangFromText` 是「文本里有任一假名或「」→ ja」，
一句 0.6 秒的 `うん。` 就把 182 秒中文任务判成 ja。

**新规则**（`serverless/jp-auth/src/lang.js` 与 `build/listen_page.py` 的 `srcLangOf()` 同口径）：
- `guessLangFromCues(cues)`：剔除时长 <1500ms 或去标点后 <4 字的句子；
  按字符算 `kana / (kana + han)`，≥ 0.2 判 ja，否则 zh；有效字符 <12 退回整段文本规则
  （整段同样按 0.2，低占比混合文本判 zh）。
- 阈值依据（2026-12-17 线上 16 个 ready 任务）：真 ja 0.68–0.79，误判任务 0–0.010；
  改后只翻转两条 015 任务（`e928dbdc…`、`33f7c794…` → zh），其余 14 条不变。
- `tagLangConflict`：有 ASR language 时与 `guessLangFromCues` 交叉校验；
  没有时只给与任务语种相反的句子打 `lang_conflict`（zh 任务里的假名句等）。
- `/translate-track` 在 `from === 'zh'` 时清空 `terms`：错判期自动生成的 ja→zh
  术语表不能带偏 zh→ja。
- 线上校正：`cd E:\WorkBuddy\CLAW\serverless\jp-auth && node backfill-lang.mjs`（试算）→ `--apply`。
- 取证：用 `.dev.vars` 的 `DASHSCOPE_API_KEY` 查
  `GET https://dashscope.aliyuncs.com/api/v1/tasks/<asr_task_id>` → `transcription_url`
  （任务结果会过期返回 `UNKNOWN`）；Windows 下解析 `wrangler --json` 输出用
  `sys.stdin.buffer.read().decode('utf-8')`，否则 cp936 会把中文读成乱码。

## When to Use

- 上传媒体的转写结果已有 `lang`，但下游 AI 仍按前端猜测决定译 / 解方向。
- 中日双语应用里做翻译 / 讲解 / 搜索，需要判断源语言。
- 文本以歌词、短句为主，缺少「的、了、是」这类统计特征。
- AI 结果有缓存，且提示词随语言变化时必须分键。
