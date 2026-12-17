// 回填 / 校正 ingest_jobs.lang：规则与服务端 src/lang.js 的 guessLangFromCues 一致
// （短句不参与、按有效字符算假名占比）。
// 默认只试算（dry-run），不改库；--apply 才执行生成的 SQL。
//   用法：node backfill-lang.mjs            # 试算：lang 为空或与逐句投票不一致的任务
//         node backfill-lang.mjs --apply    # 真正写库
import { execFileSync } from 'node:child_process';
import { writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { guessLangFromCues } from './src/lang.js';

const APPLY = process.argv.includes('--apply');
const DB = 'jp-auth';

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
  "SELECT j.id AS id, j.name AS name, j.lang AS lang, c.start_ms AS s, c.end_ms AS e, c.text AS text " +
  "FROM ingest_jobs j JOIN ingest_cues c ON c.job_id = j.id WHERE j.status != 'deleted' ORDER BY j.id, c.idx"
);

const jobs = new Map();
for (const r of rows) {
  if (!jobs.has(r.id)) jobs.set(r.id, { id: r.id, name: r.name, lang: r.lang || '', cues: [] });
  jobs.get(r.id).cues.push({ start_ms: r.s, end_ms: r.e, text: r.text });
}

const lines = [];
const byLang = { ja: 0, zh: 0 };
for (const j of jobs.values()) {
  if (j.lang && j.cues.length <= 0) continue;
  const lang = guessLangFromCues(j.cues);
  if (j.lang === lang) continue;
  byLang[lang] = (byLang[lang] || 0) + 1;
  const id = String(j.id).replace(/'/g, "''");
  lines.push(`UPDATE ingest_jobs SET lang = '${lang}' WHERE id = '${id}';`);
  console.log('  - ' + (j.name || '(未命名)') + ' [' + (j.lang || '空') + ' → ' + lang + '] ' + j.id);
}

console.log('待校正任务：' + lines.length + ' 条');
console.log('  判为日语 ja：' + byLang.ja);
console.log('  判为中文 zh：' + byLang.zh);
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
