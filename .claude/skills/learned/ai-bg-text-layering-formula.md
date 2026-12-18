---
name: ai-bg-text-layering-formula
description: "AI 图片做视频背景时，确保文字清晰可读的分层抑制公式：prompt 留黑约束 + CSS brightness/saturate 降暗 + radial-gradient 文字垫板"
user-invocable: false
origin: auto-extracted
---

# AI 底图 + 文字视频的分层抑制公式

**提取:** 2026-06-24 | **适用:** CLAW 品质轨（Agnes Image / Wan2.7 / 任何AI生图做视频背景）

## 问题

AI 生成的图片默认倾向"画面中心放最精彩的东西"，但视频文字层也在中心。直接叠加 → 前景背景频谱打架，文字不可读。

## 三层抑制公式（按优先级）

### Layer A: Prompt 约束——从源头让 AI 把中心留黑

```
必须包含:
  "Negative space in center 60% of frame"
  "No focal object, bright element, or text in middle third"
  "Dark gradient or soft texture in center area for text overlay"
  "Visual interest only at frame edges"

必须避免:
  - 具象物体（塔楼、人物、建筑）在画面中心
  - "golden light" / "brilliant" / "bright center" 等中心高亮词
  - 任何文字/UI元素

尺寸: 1792×1024 (16:9), 不裁切
```

### Layer B: CSS 滤镜——全局降暗降饱和

```css
.bg-layer img, .bg-layer video {
  width: 1920px; height: 1080px;
  object-fit: cover;
  filter: brightness(0.35) saturate(0.3);  /* 底图降到35%亮度 */
}
```

### Layer C: 径向渐变遮罩——中心最暗保护文字

```css
.text-mat {
  position: absolute; inset: 0; z-index: 2;
  pointer-events: none;
  background: radial-gradient(ellipse at center,
    rgba(6,6,16,0.65) 35%,   /* 中心: 65%不透明暗色 */
    rgba(6,6,16,0.85) 70%,   /* 过渡: 85%不透明 */
    rgba(6,6,16,1) 100%);    /* 边缘: 完全覆盖 */
}
```

## 内容类型→底图强度速查

| 内容 | 底图强度 | 滤镜 | 是否需要 AI Image |
|------|:---:|------|:---:|
| 技术/代码/数据 | 0% | 不用底图，纯 CSS | ❌ |
| 教程/知识 | 10-20% | `brightness(0.25) saturate(0.2)` | ⚠️ 可选 |
| 品牌/产品 | 30-50% | `brightness(0.4) saturate(0.35)` | ✅ |
| 故事/情感 | 50-70% | `brightness(0.5) saturate(0.4)` | ✅ |

## 自检清单

- [ ] 底图 prompt 是否包含 "negative space in center"？
- [ ] 底图尺寸是否为 1792×1024？
- [ ] CSS 是否过滤镜 `brightness() saturate()`？
- [ ] 是否有 radial-gradient 遮罩层？
- [ ] 文字颜色和叠加后背景的 WCAG 对比度 ≥ 4.5:1？

## 来源

- v3.2 demo 初版失败（赛博塔楼霓虹 vs 白色文字 → 不可读）
- v3.2-final 修正版（降暗35% + 中心遮罩 → 文字清晰但底图不可见）
- 未来迭代：根据内容类型查表选底图强度，不要一刀切全暗或全亮
