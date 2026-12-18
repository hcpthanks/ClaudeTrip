---
name: media-direct-first-proxy-fallback
description: "流媒体站稳定性：媒体直连优先，代理只做地区锁兜底；超时按实测首字节定，别让单进程 Node 扛分片"
user-invocable: false
origin: auto-extracted
---

# 流媒体站稳定性：直连优先 + 代理兜底

**Extracted:** 2026-12-12
**Context:** 搭建/改造带点播与直播的网站（HLS/FLV + 第三方源 + 本地或上游代理）

## Problem

为了"提升画质"把全部媒体流（直播、点播、下载）改道代理，结果原本稳定的站直接不可用：
国内源慢十几倍、分片超时被掐断、下载无响应。而画质其实并没有因此变好。

## 根因（先认清，再动手）

1. **画质由出口 IP 决定，不由代码决定。** CDN 按访客 IP 下发不同档位；换代理只换
   "CDN 愿意给你哪一档"，拿不到它本来就不下发的 variant。
2. **服务端转发的超时是硬死线。** 代理兜底路径通常有全局超时（本项目 8s），
   而国内 CMS 源首字节实测 10–15s，每个分片都贴着死线断。
3. **m3u8 重写成同源代理 = 所有分片经过单进程 Node。** 1080p≈5Mbps，
   几个并发就吃满；540p 能跑不代表 1080p 能跑。
4. **直连路径没有中间跳**，ABR + 几十秒缓冲能把低码率源"撑"成不卡。

## Solution

### 1. 架构：默认直连，代理是例外

- 播放器直接用源的 m3u8/分片 URL；服务端代理只在
  **fatal error / 地区锁 / 必须带 Referer** 时介入，且要有人数或域名白名单收口。
- 地区锁源单独跑一个本地 relay（如 8899），不要塞进主站 Node 进程。
- 绝不做"全站媒体默认走代理"这种全局开关；要开关就给环境变量 + 空名单回滚。

### 2. 代理超时必须按实测首字节定，不拍脑袋

```bash
# 同一 URL：直连 vs 代理，各测 3 次看 p95
curl -o /dev/null -s -w 'direct %{time_starttransfer}s %{http_code}\n' --max-time 20 "$URL"
curl -o /dev/null -s -w 'proxy  %{time_starttransfer}s %{http_code}\n' --max-time 20 -x http://127.0.0.1:10808 "$URL"
```

代理超时 ≥ 目标源实测 p95 的 2 倍；不同源类型（国内 CMS / 海外 CDN）分开设，
不要共用一个值。分片下载应流式透传，不要整体 buffer 后再返回。

### 3. 画质问题先取证，再决定改不改代码

```bash
# master playlist 的档位表，直连与代理各拉一次对比
curl -s "$M3U8_URL" | grep -E 'STREAM-INF|RESOLUTION|BANDWIDTH'
```

- 两边的 variant 集合不同 → 是出口 IP 决定的，改代码无用，改网络分流。
- 集合相同只是播放器选了低档 → 调 ABR：`startLevel: -1`（别写死高档）、
  `capLevelToPlayerSize: false`、`abrEwmaDefaultEstimate` 给到实测带宽量级。
- 只有单档 540p，或高档位是 AES-128 DRM + 账号授权（如 ABEMA 1080p）→ 无解，如实告知。

### 4. 让"低画质但不卡"成为稳定基线

hls.js 参考值：`maxBufferLength: 30–40`、`maxMaxBufferLength: 120`、
`maxBufferSize: 100–120MB`。缓冲够厚，弱源也能连续播放；这比强行拔高档位更能留住用户。

### 5. 验证清单必须覆盖非目标场景

改动媒体链路后，至少验证：
- 一个国内源（搜索 + 详情 + 播放）
- 一个海外/地区锁源
- 下载一集完整内容
- 原本就稳定的频道仍稳定

只测"这次想优化的那个源"是最常见的漏检方式。

## When to Use

- 新建或改造视频站/直播站，准备接代理或服务端转发
- 用户反馈"开了代理画质变好/关了变差"，想用代码解决
- 任何"把媒体请求改道到服务端或代理"的改动之前
