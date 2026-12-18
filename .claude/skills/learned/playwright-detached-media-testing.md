---
name: playwright-detached-media-testing
description: "Playwright 测 new Audio 回退；Git Bash 用 export 传浏览器路径并核对 skip"
user-invocable: false
origin: auto-extracted
---

# Playwright 测游离音频与跨引擎覆盖

**Extracted:** 2026-12-12
**Context:** 测 AI 音频报错后切回浏览器语音；同时跑 Chromium / Firefox / WebKit。

## Problem

1. `new Audio(url)` 是游离元素，不 append 到 DOM。`document.querySelectorAll('audio')`
   找不到它，`wait_for_selector('audio[src^="blob:"]')` 会一直超时。
2. Git Bash 里 `set PLAYWRIGHT_BROWSERS_PATH=...` 只设 shell 变量，不会导出给子进程。
   Firefox / WebKit 启动失败后测试自动 skip，pytest 仍以 0 退出，看起来像全绿。
3. 只 dispatch `error` 到 DOM 里的 `audio`，测不到真正的回退路径。

## Solution

### 拦 Audio 构造函数拿到游离元素

```python
page.add_init_script("""
(() => {
  const Native = window.Audio;
  window.__audios = [];
  window.Audio = function (src) {
    const a = new Native(src);
    window.__audios.push(a);
    return a;
  };
  window.Audio.prototype = Native.prototype;
})();
""")
page.click("#play")
page.wait_for_function("() => window.__audios.some(a => a.src.startsWith('blob:'))")
page.evaluate("""() => {
  window.__audios.find(a => a.src.startsWith('blob:')).dispatchEvent(new Event('error'));
}""")
page.wait_for_function("() => window.__spoken.length >= 1")
```

### Git Bash 必须 export，并用 -rs 看 skip

```bash
export PLAYWRIGHT_BROWSERS_PATH=D:\\Tools\\ms-playwright
python -m pytest tests -q -rs
```

`set VAR=...` 留给 cmd；bash 里不导出。至少确认没有「引擎未安装」的 skip。

## When to Use

- 代码用 `new Audio()` / `new Image()` 创建游离对象，需要在测试里触发或断言。
- 跨引擎测试要判断「真跑过」还是「静默跳过」。
- Windows + Git Bash 下调用 Playwright。
