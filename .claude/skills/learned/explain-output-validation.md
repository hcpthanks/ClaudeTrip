---
name: explain-output-validation
description: "LLM 讲解校验：双轴语言、逐字引用锚点、四态判定、降级不缓存"
user-invocable: false
origin: auto-extracted
---

# LLM 讲解输出的确定性校验

**Extracted:** 2026-12-13（2026-12-15 更正第 1 节）
**Context:** 中日双语阅读 / 精听站。模型讲解会出现语言不符、用词典形冒充原句、坏缓存反复命中；12-13 曾把讲解语言改成跟读者 UI 语言，造成中文素材「中文翻中文」，12-15 改回按素材方向。

## Problem

1. 讲解语言判定权来回摇摆：服务端采信客户端 `explainLang`，而精听页把界面语言（恒为 `zh-CN`）当讲解语言发，中文素材得到中文讲解；模型还会写出「日语段名 + 中文正文」。
2. 语法讲解引用「だ」「です」「言う」这类词典形，原句没有逐字出现，无法回溯。
3. 不合格结果写进缓存后会一直命中，用户反复看到同一条坏讲解。

## Solution

### 1. 两条轴分开（2026-12-15 裁决：讲解语言由服务端按素材方向推导）

- 翻译方向 = 素材语言（`ingest_jobs.lang`，服务端为准）。
- 讲解语言 = 素材方向的反面：zh 素材 → `ja`，ja 素材 → `zh`。服务端统一推导，覆盖新页面 / 旧页面 / 未刷新客户端 / 其他入口。
- 请求里的 `explainLang` / `uiLang` 仅兼容接收，**冲突时忽略，不报错、不阻断**；客户端也按同一规则发送（精听页 `explainLangOf()`、阅读页 `explainLang()` 按 `data-reader-lang`，BYOK / 复制提问同规则）。
- 缓存键带推导出的讲解语言；提示词、段名、上下文标记随讲解语言切换。

```js
export function resolveExplainLang(from) {
  return from === 'zh' ? 'ja' : 'zh';
}
const explainLang = resolveExplainLang(from);
const hash = await sha256Hex('explainLang:' + explainLang + '|' + cacheBase + cacheText);
```

段名也要跟着切换：

```js
function explainSections(explainZh) {
  return explainZh
    ? ['【句意】', '【语法】', '【语气与语境】', '【生词】']
    : ['【意味】', '【文法】', '【語気と文脈】', '【新出単語】'];
}
```

### 2. 双轨引用

- 每条语法行的第一个「」是锚点，必须逐字来自原句；词典形、原形、口语形放〈〉。
- 只校验第一处引用，后面的引用允许词源 / 活用说明。
- 比较前归一化空白和标点（含中文逗号、引号、括号）。

```js
const anchors = grammar.split('\n')
  .filter(line => /[「『]/.test(line))
  .map(line => {
    const hit = line.match(/[「『](.*?)[」』]/);
    return hit ? hit[1] : '';
  })
  .filter(Boolean);
```

引用分类比单一 `quote_not_found` 更有用：引了译文（`object_mismatch`）、引了相邻句（`cue_boundary`）、纯编造（`fabricated`），三种修法不同。

### 3. 语言四态

| 状态 | 条件 | 处理 |
|---|---|---|
| short | 正文 < 20 字 | 不判失败，写进报告 |
| ok | 假名占比 ≥ 5% | 通过 |
| fail | 假名 < 5%，且有简体功能字 / `，；` | `not_japanese` |
| uncertain | 假名 < 5%，但无中文信号 | 不判失败，避免误杀正式日语 |

`：` 不算中文信号，日语也用；只保留中文专用的 `，` `；`。正文统计要排除「」引用、〈〉注解和生词段。

### 4. 降级不缓存

- 锚点全错不重试（多半是输入 / cue 问题），删掉核不上的语法行；全删给一句提示。
- `degraded: true` 的结果不写缓存。
- 重试只给模型能改的问题：语言、四段、空引用。

### 5. 版本与旧缓存

- 提示词和校验器各自升版，都进缓存键。
- 旧缓存只在语言口径一致时回落；已知坏数据（中文素材的旧日语讲解）一律重新生成。

## When to Use

- 模型输出需要可回溯、可判定语言的讲解 / 教学场景。
- 双语应用里讲解语言由服务端按素材推导，客户端传值不可信（旧页面 / 多入口）。
- AI 结果有缓存，且讲解语言进缓存键。
- 出现「段名是日语、正文是中文」这类混合输出时，先查提示词语言和缓存键，再查模型。
