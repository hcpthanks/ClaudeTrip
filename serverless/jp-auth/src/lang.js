/* 素材语言：转写时写进 ingest_jobs.lang，AI 请求再按 src 查库复核。
   文本判断只给没有任务行的老任务 / 池材料 / 无转写语种的兜底。

   2026-12-17 修正（中文配音被 0.6 秒「うん。」判成日语的事故）：
   - 整任务判定按「有效句」加权，短句（<1.5 秒）或去标点后不足 4 字的不参与；
   - 有效句里按字符算假名占比：≥ 0.2 判日语，否则判中文；
   - 没有有效句时退回整段文本规则（假名占比很低时仍按中文）。
   前端 listen_page.py 的 srcLangOf 与本文件保持同一口径。 */

const KANA_ONE = /[぀-ヿ「」]/;
const KANA_ALL = /[぀-ヿ]/g;
const HAN_ALL = /[一-鿿]/g;
const CN_FUNC = /[的了是我你他这那吗呢吧们个很没什怎说时爱听电话语习汉对么过还让]/;
const PUNCT = /[\s、。，．！？!?.,「」『』（）()：:；;…―\-~〜"'“”‘’]/g;
const MIN_CUE_MS = 1500;
const MIN_CUE_CHARS = 4;
const MIN_SAMPLE_CHARS = 12;
const JA_RATIO = 0.2;

export function guessLangFromText(sample) {
  const s = String(sample || '');
  const kana = (s.match(KANA_ALL) || []).length;
  const han = (s.match(HAN_ALL) || []).length;
  if (kana > 0 && (!han || kana / (kana + han) >= JA_RATIO)) return 'ja';
  if (CN_FUNC.test(s)) return 'zh';
  if (kana > 0 && han > 0) return 'zh';
  return 'ja';
}

/* 逐句累计：撇开短句和碎片，按有效字符算假名占比。 */
export function guessLangFromCues(cues) {
  let kana = 0;
  let han = 0;
  let sample = '';
  for (const c of (Array.isArray(cues) ? cues : [])) {
    const text = String((c && c.text) || '');
    if (sample.length < 2000) sample += text;
    const dur = Number(c && c.end_ms) - Number(c && c.start_ms);
    const bare = text.replace(PUNCT, '');
    if (!(dur >= MIN_CUE_MS) || bare.length < MIN_CUE_CHARS) continue;
    kana += (text.match(KANA_ALL) || []).length;
    han += (text.match(HAN_ALL) || []).length;
  }
  if (kana + han >= MIN_SAMPLE_CHARS) return kana / (kana + han) >= JA_RATIO ? 'ja' : 'zh';
  return guessLangFromText(sample);
}

/* 单句与任务语种明显相反（只做提示，不改 lang）：中文任务里的假名句，
   日语任务里没有假名且成串中文常用字的句子。 */
export function cueConflictsLang(text, lang) {
  const s = String(text || '');
  const kana = (s.match(KANA_ALL) || []).length;
  if (lang === 'zh') return kana > 0 || KANA_ONE.test(s);
  if (lang === 'ja') {
    if (kana > 0) return false;
    const func = (s.match(new RegExp(CN_FUNC.source, 'g')) || []).length;
    return func >= 2;
  }
  return false;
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
