---
name: agnes-video-pipeline-constraints
description: "Agnes Video v2.0 pipeline constraints — API limits (5min/seg, 429 serial-only, 503), FFmpeg extension options (Bookend/Palindrome/Loop), and time-budget rules. Extension method is per-segment creative decision, not default."
user-invocable: false
origin: auto-extracted
---

# Agnes Video v2.0 Pipeline Constraints

**Extracted:** 2026-07-03
**Context:** AI Video Factory 混合管线实测 — prompt-optimizer + Agnes Image/Video + MOSS-TTS + FFmpeg 全链路跑通，产出 111.9s 成品 (60分基准)

## Problem: Agnes Video API 的限制

2026-07-03 实测数据 (3 段 Video 并行提交):

| 指标 | 实测值 |
|------|--------|
| 排队 + 生成 | **~5 分钟/段** (V1=199s/32polls, V2=260s/42polls) |
| 并发限制 | **串行 — 并行提交 = HTTP 429** |
| 上游稳定性 | 偶尔 503 (`ServiceUnavailableError: no available server`) |
| 单段产出 | 2.04s, 49 frames @24fps, 1088×832 H.264+AAC |
| 原生音频 | 有 (AAC stereo 48kHz)，但视频配音应用独立 TTS 替换 |

**结论**: 一段 Video = 5 分钟等待。1 分钟视频最多 3 段 Video (15min 总等待)。

## 2s → 更长: FFmpeg 延长方案（测试结论，非默认）

2026-07-03 实测了 4 种方案，**效果取决于具体视频内容 — 无统一"推荐方案"**:

| 方案 | 命令 | 成品 | 接缝 | 适用范围 |
|------|------|:---:|:---:|------|
| Stream Loop 三段 | `-stream_loop 2` | 6s | 可见(硬切) | 仅抽象运动(粒子/星云/雾) |
| Palindrome 来回 | `split→reverse→concat` | 6s | 自然 | 匀速运镜(camera push/pull) |
| Bookend Freeze 定格 | `trim+loop+concat` | 5s | 无缝 | 标题留白，静止→运动→静止 |
| Xfade 慢速叠化 | `xfade=fade` | 4.2s | 完美 | 抽象场景，接缝完全不可见 |

**是否延长、用哪个方案、延长到几秒，是每段 Video 独立的创意决策，不是流水线默认行为。**

## 时间预算公式（1 分钟视频）

```
max_video_segments = 3  (串行: 3 × 5min = 15min)
segment_raw         = 2s (49f/24fps)
extension_method    = 创意决策 (不延长 / Loop×3 / Palindrome / Bookend)
video_coverage      = 取决于决策 (最大 3×6s=18s, 最小 3×2s=6s)
image_coverage      = 60s - video_coverage → Image × N 段
```

如果 Video 选了 2 段且都延长到 6s: Video=12s, Image=48s (6 段 × 8s)
如果 Video 选了 3 段且都不延长: Video=6s, Image=54s (7 段 × 8s)

## Style Anchor 规则（风格统一保证）

实测验证: 将 `visual_style` + `color_palette` **逐字复制**到每个 Image prompt 和 Video prompt 的头部，2 个不同模型 (Agnes Image/Video) 的输出色调一致。

```
# 在每个 prompt 开头重复:
"deep space cyber-minimal — dark backgrounds,
 neon accent lines (#00E5FF cyan, #7C3AED violet),
 subtle particle drift, clean geometric overlays"
```

## MOSS-TTS 性能数据

| 指标 | 实测值 |
|------|--------|
| 文案长度 | 309 chars (中文, 含标点) |
| API 耗时 | 44.6s |
| 产出音频 | 109.2s, 24kHz mono, 5.2MB |
| 倍速 | ~2.4x realtime (44.6s → 109.2s audio) |

**音频/视频时长匹配**: 配音时长 (109s) 远超 60s 视频目标。需要裁剪文案或将视频延长到 ~110s。这是本次测试的已知问题 — 未经校验直接合成。

## 管线评分: 60/100 — 不足项

| # | 问题 | 状态 |
|---|------|:---:|
| 1 | V3 Video 503 失败 | API 波动，非可控 |
| 2 | 音频 109s / 视频 60s 不匹配 | 文案未按目标时长裁剪 |
| 3 | HyperFrames HTML 动效层未跑 | 文字层只用了 FFmpeg drawtext |
| 4 | 字幕按段对齐，非按词时间戳 | TTS 未生成 word-level timestamps |
| 5 | Video↔Image 过渡无 xfade | FFmpeg concat 用了硬切 |
| 6 | 品质轨 HyperFrames 编排未自动化 | 手工写了 FFmpeg filter_complex |
| 7 | 未用 HyperFrames registry block/component | 缺失 registry 集成 |

## When to Use

- 规划 Agnes Video API 调用次数和时间预算
- 决定 Video 段的延长策略时 (参考 4 种方案的表)
- 写 Image/Video prompt 时 (Style Anchor 规则)
- 预算 1 分钟视频的 Video/Image 比例
- MOSS-TTS 性能预估 (2.4x realtime)
