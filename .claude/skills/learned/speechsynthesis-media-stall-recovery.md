---
name: speechsynthesis-media-stall-recovery
description: "Chrome/Edge 长段朗读自停、网页音频断流时的保活与回退写法"
user-invocable: false
origin: auto-extracted
---

# 长时朗读 / 音频断流的兜底

**Extracted:** 2026-12-12
**Context:** 阅读页连续朗读几十分钟；浏览器语音会自己停，AI 音色音频会卡在 buffering。

## Problem

1. Chrome / Edge 的 `speechSynthesis` 长段朗读会自己 `paused`，或静默停住且不触发 `onend`。
   只监听 `paused` 再 `resume()` 不够，静默停住时 `paused` 仍是 false。
2. `new Audio(blob)` 播 AI 音频时，断流常常只触发 `error` 或 `stalled` / `waiting`，
   一直停在 buffering；只挂 `onerror` 覆盖不到。
3. 切句或清理后，旧 audio 的迟到事件会再次触发回退，把已经翻页的文本重新读出来。

## Solution

### 浏览器语音：周期性保活

```js
setInterval(function () {
  if (aiAudio || getState() !== 'playing') return;  // 用户暂停时状态是 paused
  try {
    if (synth.paused) { synth.resume(); return; }
    if (synth.speaking) { synth.pause(); synth.resume(); }  // 重置 Chrome 内部计时
  } catch (e) { }
}, 9000);
```

### AI 音频：error + stalled 统一回退

```js
let stallTimer = 0;
const aiDrop = function () {
  if (aiAudio !== a) return;          // 旧元素迟到事件，丢掉
  clearTimeout(stallTimer);
  cleanupAiAudio();
  aiFailed = true;
  browserSpeak(text, g, onend, onerror);  // 从本句接着读
};
a.onerror = aiDrop;
a.onstalled = a.onwaiting = function () {
  clearTimeout(stallTimer);
  stallTimer = setTimeout(function () {
    if (g === gen && aiAudio === a) aiDrop();
  }, 8000);
};
a.onplaying = function () { clearTimeout(stallTimer); };
```

## When to Use

- 页面连续朗读超过几分钟，用户反馈「读着读着自己停」。
- 用 `new Audio()` 播远程 TTS / 流媒体，需要失败后换引擎继续。
- 任何「播放器空了但页面状态还是 playing」的场景。
