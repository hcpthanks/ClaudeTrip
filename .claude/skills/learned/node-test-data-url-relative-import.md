---
name: node-test-data-url-relative-import
description: "Node 26 node --test 报 ERR_UNSUPPORTED_RESOLVE_REQUEST：测试把入口源码塞进 data:text/javascript 时相对导入无法解析"
user-invocable: false
origin: auto-extracted
---

# Node 26：`node --test` 里 data:text/javascript 相对导入失败

**Extracted:** 2026-12-24
**Context:** 删 Worker 代码前后在 `E:/WorkBuddy/CLAW/serverless/jp-auth` 跑 `node --test test-*.mjs`，4 个没碰过的测试（test-model-admin / test-model-config / test-pay-order / test-voice-registry）报错；其他测试全过。删改前就存在，不是回归。

## Problem

这些测试把 `src/index.js` 读成字符串再当模块导入：

```js
const src = fs.readFileSync(new URL('./src/index.js', import.meta.url), 'utf8');
const mod = await import('data:text/javascript;base64,' + Buffer.from(src).toString('base64'));
```

Node v26.13.1 从 `data:` URL 解析入口里的相对导入（`./media.js`、`./quality.js` …）直接报错：

```
TypeError [ERR_UNSUPPORTED_RESOLVE_REQUEST]: Failed to resolve module specifier "./media.js" from "data:text/javascript;base64,..."
```

`data:` URL 没有基准路径，相对说明符无法解析；老版本能跑过，Node 26 收紧后失败。报错里带着整段 base64，很长，别把整段当代码问题查。

## Solution

1. **先把这 4 条记为基线失败**：改动前跑一次
   ```bash
   cd E:/WorkBuddy/CLAW/serverless/jp-auth && node --test test-*.mjs 2>&1 | tail -25
   ```
   记下失败名单；之后只看新出现的失败。
2. **要证明规则代码没坏**，用仓库外临时副本把 data: 导入改成 `file://` 导入再跑（22/22 通过已验证）：
   ```bash
   # 在 D:/Cache/Temp 下建副本，把两行替换为：
   #   const src = fs.readFileSync(process.cwd() + '/src/index.js', 'utf8');
   #   import { pathToFileURL } from 'node:url';
   #   const mod = await import(pathToFileURL(process.cwd() + '/src/index.js').href);
   cd E:/WorkBuddy/CLAW/serverless/jp-auth
   node --test D:/Cache/Temp/jpa-fix/test-model-admin.mjs   # 9 pass
   node --test D:/Cache/Temp/jpa-fix/test-model-config.mjs  # 5 pass
   node --test D:/Cache/Temp/jpa-fix/test-pay-order.mjs     # 4 pass
   node --test D:/Cache/Temp/jpa-fix/test-voice-registry.mjs # 4 pass
   ```
   注意两个坑：副本里 `fs.readFileSync(new URL('./src/...', import.meta.url))` 也会因为副本目录没有 `src/` 报 ENOENT，要一起改成 `process.cwd()`；替换行必须用 ESM `import`，不能用 `require`。
3. 走 `file://` 导入的测试（test-chat / test-typing / test-quality / test-reading 等）是可靠门禁，改动后全绿即可。

## When to Use

- `node --test` 输出 `ERR_UNSUPPORTED_RESOLVE_REQUEST ... from "data:text/javascript;base64`。
- 删除或大改 Worker 后跑 Node 测试，看到与本改动无关的测试文件失败。
