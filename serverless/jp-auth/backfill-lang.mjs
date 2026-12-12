// 回填 ingest_jobs.lang（W33）：规则与 Worker 的 langOfTranscript 兜底一致。
// 默认只试算（dry-run），不改库；--apply 才执行生成的 SQL。
//   用法：node backfill-lang.mjs            # 试算，看会改多少行
//         node backfill-lang.mjs --apply    # 真正写库
import { execFileSync } from 'node:child_process';
import { writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const APPLY = process.argv.includes('--apply');
const DB = 'jp-auth';

/* 与 src/index.js 的 guessLangFromText 保持一致：
   假名 / 日式引号 → 日语；有简体专用字 → 中文；都没有按日语。 */
function langOf(sample) {
  const s = String(sample || '');
  if (/[぀-ヿ「」]/.test(s)) return 'ja';
  return /[的了是我你他这那吗呢吧们个很没什怎说时爱听电话语习汉对么过还让]/.test(s) ? 'zh' : 'ja';
}

function d1(command) {
  /* Windows 下 npx 只能经 shell 起；SQL 里有空格，整段用双引号包住 */
  const out = execFileSync(
    `npx wrangler d1 execute ${DB} --remote --json --command "${command}"`,
    { encoding: 'utf8', shell: true, stdio: ['ignore', 'pipe', 'pipe'], maxBuffer: 64 * 1024 * 1024 }
  );
  const start = out.indexOf('[');
  const parsed = JSON.parse(out.slice(start));
  const first = Array.isArray(parsed) ? parsed[0] : parsed;
  return (first && first.results) || [];
}

const rows = d1(
  "SELECT j.id AS id, j.name AS name, substr(group_concat(c.text, ''), 1, 2000) AS sample " +
  "FROM ingest_jobs j JOIN ingest_cues c ON c.job_id = j.id " +
  "WHERE j.lang IS NULL OR j.lang = '' GROUP BY j.id"
);

const byLang = { ja: 0, zh: 0 };
const lines = [];
for (const r of rows) {
  const lang = langOf(r.sample);
  byLang[lang] = (byLang[lang] || 0) + 1;
  const id = String(r.id).replace(/'/g, "''");
  lines.push(
    `UPDATE ingest_jobs SET lang = '${lang}' WHERE id = '${id}' AND (lang IS NULL OR lang = '');`
  );
}

console.log('待回填任务：' + rows.length + ' 条');
console.log('  判为日语 ja：' + byLang.ja);
console.log('  判为中文 zh：' + byLang.zh);
for (const r of rows.slice(0, 10)) {
  console.log('  - ' + (r.name || '(未命名)') + ' → ' + langOf(r.sample));
}
if (!APPLY) {
  console.log('\n这是试算，没有改库。确认后加 --apply 执行。');
  process.exit(0);
}
if (!lines.length) {
  console.log('没有要改的行。');
  process.exit(0);
}

const file = join(tmpdir(), 'backfill-lang.sql');
writeFileSync(file, lines.join('\n') + '\n', 'utf8');
execFileSync(`npx wrangler d1 execute ${DB} --remote --file "${file}"`,
  { encoding: 'utf8', shell: true, stdio: 'inherit' });
console.log('已写入 ' + lines.length + ' 条 lang。');
