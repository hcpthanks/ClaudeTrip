/* 素材语言：转写时写进 ingest_jobs.lang，AI 请求再按 src 查库复核。
   文本判断只给没有任务行的老任务 / 池材料兜底。 */

export function guessLangFromText(sample) {
  const s = String(sample || '');
  if (/[぀-ヿ「」]/.test(s)) return 'ja';
  return /[的了是我你他这那吗呢吧们个很没什怎说时爱听电话语习汉对么过还让]/.test(s) ? 'zh' : 'ja';
}

export async function langOfSource(env, uid, src) {
  const id = String(src || '').trim().slice(0, 80);
  if (!id) return '';
  const row = await env.DB.prepare(
    'SELECT lang FROM ingest_jobs WHERE id = ? AND user_id = ?'
  ).bind(id, uid).first();
  return row && (row.lang === 'ja' || row.lang === 'zh') ? row.lang : '';
}

/* 任务语言优先；没有任务行时才看前端 from，最后按文本兜底。 */
export function fromOf(srcLang, body, sample) {
  if (srcLang === 'zh') return 'zh';
  if (srcLang === 'ja') return '';
  return (body && body.from === 'zh') || guessLangFromText(sample) === 'zh' ? 'zh' : '';
}
