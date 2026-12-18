---
name: ios-iframe-video-lazy-src
description: "iframe 内视频懒加载在 iOS/触屏失效：原生控件绕过自定义播放按钮，触屏必须预置 src"
user-invocable: false
origin: auto-extracted
---

# iframe 嵌入视频懒加载：iOS / 触屏必须预置 `src`

**Extracted:** 2026-12-17
**Context:** 页面里用 `<iframe>` 嵌入播放器（如 `listen.html?demo=host&embed=1`），为省流量把 `<video>` 的 `src` 延后到点自定义播放按钮再赋值；桌面测通后在 iPad / iPhone 上无法播放。

## Problem

懒加载写法只在点击自定义 `#lsPlay` 时执行 `media.src = dataset.lazySrc`。桌面用户点自定义按钮没问题；iOS / 触屏上用户直接点原生视频控件，原生控件不触发自定义按钮，视频仍没有 `src`，表现为「点了没反应 / 一直缓冲」。

只用 `'ontouchstart' in window` 或 `maxTouchPoints` 判断触屏会把带触摸屏的 Windows 桌面也排进非懒加载——判断错；`matchMedia('(pointer: coarse)').matches` 更准。

## Solution

```js
var embedLazy = DEMO && qs.get('embed') === '1'
  && !isIOS()
  && !(window.matchMedia && matchMedia('(pointer: coarse)').matches);

media.preload = DEMO ? (embedLazy ? 'none' : 'metadata') : 'auto';
if (embedLazy) media.dataset.lazySrc = DEMO.src;   // 桌面懒加载，点播放时 ensureLazyMedia() 再赋值
else media.src = DEMO.src;                          // 触屏 / iOS 立即有 src
```

- `playMedia()` 开头仍调 `ensureLazyMedia()` 兜底。
- 桌面 hover / focus / touchstart 时父页给 iframe 发 `{jpWarmMedia:true}`，子页 `warmLazyMedia()` 把 `preload` 设 `metadata` 并填入 `src`，抵消点击后的缓冲。
- 验证：桌面 UA `src` 为空 / 有 `lazySrc`；iPhone UA 与 `hasTouch` 移动端上下文 `src` 立即有值；同时跑 Firefox / WebKit，别只测 Chromium。

## When to Use

- 在 iframe 内嵌 `<video>`，并计划做「点击再加载」省流量时。
- 测试环境只覆盖桌面 Chromium，但线上有 iPad / iPhone / 触屏用户时。
