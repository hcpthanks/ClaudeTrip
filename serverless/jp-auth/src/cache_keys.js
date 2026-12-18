'use strict';

/* Track Q 缓存键：v2 统一命名空间；旧键原样保留，供 cache.v2 开关回退。
   v2：translate-v2|to|model|promptVersion|genre:<genre>|termsTag?|cues:<cues_hash>|text
   - srcTag 不进键，只写 ai_cache.src 列做来源统计；
   - cues_hash 对所有来源生效（书 / 单元 / 资料池 / 上传任务同一口径）。 */

import { cacheCuesHash, sha256Hex } from './stable_hash.js';

export { cacheCuesHash };

export async function termsTagOf(matched) {
  const text = String(matched || '');
  return text ? (await sha256Hex('terms|' + text)).slice(0, 16) : '';
}

export async function translateCacheKey(o) {
  const x = o || {};
  const parts = x.v2
    ? ['translate-v2', x.to, x.model, x.promptVersion, 'genre:' + x.genre]
      .concat(x.termsTag ? [x.termsTag] : [])
      .concat(['cues:' + x.cuesHash, x.text])
    : ['translate', x.to, x.model, x.promptVersion]
      .concat(x.genre === 'speech' ? [] : ['genre:' + x.genre])
      .concat(x.srcTag ? ['src:' + x.srcTag] : [])
      .concat(x.termsTag ? [x.termsTag] : [])
      .concat([x.text]);
  return sha256Hex(parts.join('|'));
}
