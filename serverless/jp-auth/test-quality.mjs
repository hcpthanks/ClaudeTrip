'use strict';

/* Worker 质量门自测：node test-quality.mjs
 *
 * 只测确定性规则，不联网、不调模型。和 build/quality_cues.py、
 * build/quality_pipeline.py 的用例同口径；改阈值时两边一起改。
 */

import assert from 'node:assert/strict';
import fs from 'node:fs';
import {
  applyAsrFix, classifyTranslationIssues, collectCueFlags, cuesFromTranscript,
  explainGenreRule, explainSections, genreRule, hotwordsFromTerms, lineIssues, mergeAsrFix,
  mergeGlossary, normalizeCues, normalizeExplainLang, parseTerms, qwenFiletransTranscript,
  qwenTranscript, resolveExplainLang, sanitizeCueFlags, sanitizeExplanation,
  TRANSLATION_RETRY_BUDGET, validateExplanation, validateTranslations
} from './src/quality.js';

let passed = 0;
function test(name, fn) {
  fn();
  passed += 1;
  console.log('ok ' + name);
}

test('句内 words 参与长句拆分，碎片与长句不重叠', () => {
  const t0 = {
    sentences: [
      { begin_time: 0, end_time: 600, text: 'うん。', words: [] },
      {
        begin_time: 700, end_time: 9700,
        text: '今日はとてもいい天気ですね。散歩します。一緒に行きましょう。',
        words: [
          { begin_time: 700, end_time: 2400, text: '今日はとてもいい天気ですね。' },
          { begin_time: 2400, end_time: 4300, text: '散歩します。' },
          { begin_time: 4300, end_time: 9700, text: '一緒に行きましょう。' }
        ]
      }
    ]
  };
  const cues = cuesFromTranscript(t0);
  assert.ok(cues.length >= 2);
  const joined = cues.map(c => c.text).join('').replace(/\s/g, '');
  assert.ok(joined.indexOf('うん。') === 0, '第一个碎片不能丢');
  assert.ok(joined.indexOf('一緒に行きましょう。') > 0);
  for (const c of cues) assert.ok(c.end_ms - c.start_ms <= 7000, c.text);
  for (let i = 1; i < cues.length; i++) assert.ok(cues[i].start_ms - cues[i - 1].end_ms >= 120);
  assert.equal(cues.map(c => c.idx).join(','), cues.map((_, i) => i).join(','));
});

test('独立应答保留，不并进下一句', () => {
  const out = normalizeCues([
    { start_ms: 0, end_ms: 600, text: 'うん。' },
    { start_ms: 1000, end_ms: 3000, text: 'そうですね。' }
  ]);
  assert.equal(out.length, 2);
  assert.equal(out[0].text, 'うん。');
});

test('紧邻碎片合并成一句', () => {
  const out = normalizeCues([
    { start_ms: 0, end_ms: 600, text: '嗯。' },
    { start_ms: 750, end_ms: 3000, text: '今天去学校。' }
  ]);
  assert.equal(out.length, 1);
  assert.equal(out[0].text, '嗯。今天去学校。');
});

test('没有词边界时长句按标点切', () => {
  const text = '今日はとてもいい天気ですね。散歩します。一緒に行きましょう。';
  const out = normalizeCues([{ start_ms: 0, end_ms: 9000, text }]);
  assert.ok(out.length > 1);
  assert.equal(out.map(c => c.text).join(''), text);
  for (const c of out) assert.ok(c.end_ms - c.start_ms <= 7000);
});

test('切不开的长句标 long_unfixed，不丢内容', () => {
  const out = normalizeCues([{ start_ms: 0, end_ms: 9000, text: 'あ'.repeat(30) }]);
  assert.equal(out.length, 1);
  assert.ok(out[0].flags.includes('long_unfixed'));
});

test('译文校验：假名残留、照抄、术语', () => {
  assert.deepEqual(lineIssues('先生が来た。', '老师来了。', 'ja2zh', { 先生: '老师' }), []);
  assert.ok(lineIssues('先生が来た。', '先生が来た。', 'ja2zh', {}).includes('copy'));
  assert.ok(lineIssues('先生が来た。', '先生が来了。', 'ja2zh', {}).includes('kana'));
  assert.deepEqual(lineIssues('先生が来た。', '老师先生来了。', 'ja2zh', { 先生: '老师先生' }), []);
  assert.ok(lineIssues('先生が来た。', '他来了。', 'ja2zh', { 先生: '老师' }).includes('term:先生'));
});

test('译文校验：带括号注释的译名，写完整串或只写名字都算命中', () => {
  const terms = { ガッキー: '新垣结衣（昵称）', ゆいちゃん: '小由（昵称）' };
  assert.deepEqual(lineIssues('ガッキーのCM。', '新垣结衣的广告。', 'ja2zh', terms), []);
  assert.deepEqual(lineIssues('ガッキーのCM。', '新垣结衣（昵称）的广告。', 'ja2zh', terms), []);
  assert.deepEqual(lineIssues('ゆいちゃん、こんばんは。', '小由，晚上好。', 'ja2zh', terms), []);
  assert.ok(lineIssues('ガッキーのCM。', '某个演员的广告。', 'ja2zh', terms).includes('term:ガッキー'));
  assert.ok(lineIssues('ガッキーのCM。', '结衣的广告。', 'ja2zh', terms).includes('term:ガッキー'));
});

test('中文残留只认简体专用字，京都 / 以上不误报', () => {
  assert.deepEqual(lineIssues('去京都。', '京都へ行きます。', 'zh2ja', {}), []);
  assert.deepEqual(lineIssues('就这些。', '以上です。', 'zh2ja', {}), []);
  assert.ok(lineIssues('你好。', '哎呀、你好。', 'zh2ja', {}).includes('chinese'));
});

test('译文校验：阿拉伯数字保留，千分位与汉数字等价，不误伤「十分」', () => {
  assert.deepEqual(lineIssues('2026年に3人来た。', '2026年来了三个人。', 'ja2zh', {}), []);
  assert.ok(lineIssues('3人来了。', '人来了。', 'zh2ja', {}).includes('number'));
  assert.deepEqual(lineIssues('2,000円です。', '2000日元。', 'ja2zh', {}), []);
  assert.deepEqual(lineIssues('１０時に会う。', '十点见。', 'ja2zh', {}), []);
  assert.deepEqual(lineIssues('今日も1日お疲れ様でした。', '今天一天也辛苦大家了。', 'ja2zh', {}), []);
  assert.deepEqual(lineIssues('十分です。', '足够了。', 'ja2zh', {}), []);
});

test('讲解校验：四段、引用、残留', () => {
  const good = '【句意】老师来了。\n【语法】「先生」—— 名词；「来た」—— 过去式。\n' +
    '【语气与语境】陈述。\n【生词】先生（せんせい）名词 —— 老师。';
  const check = validateExplanation(good, '先生が来た。', true);
  assert.equal(check.fourSections, true);
  assert.equal(check.quotesInSource, 2);
  assert.deepEqual(check.issues, []);
  const bad = '【句意】老师来了。\n【语法】先生是名词。\n【语气与语境】陈述。\n【生词】无。';
  assert.ok(validateExplanation(bad, '先生が来た。', true).issues.includes('no_quotes'));
  /* 语法段本来就在讨论日文，未加引号的术语不算残留；只有句意 / 语气里夹原文才算 */
  const termOnly = '【句意】老师来了。\n【语法】「先生」—— 名词；である 是断定助词。\n' +
    '【语气与语境】陈述。\n【生词】无。';
  assert.ok(!validateExplanation(termOnly, '先生が来た。', true).issues.includes('residue'));
  const zh = '【意味】京都へ行きます。\n【文法】「京都」—— 地名。\n【語気と文脈】以上。\n【新出単語】なし';
  assert.ok(!validateExplanation(zh, '去京都。', false).issues.includes('residue'));
  /* 双轨：〈〉里的辞書形不参与子串校验 */
  const lemma = '【句意】他吃了。\n【语法】「食べた」—— 一段動詞の連用形＋「た」；辞書形〈食べる〉。\n' +
    '【语气与语境】陈述。\n【生词】无。';
  const lemmaCheck = validateExplanation(lemma, 'ご飯を食べた。', true);
  assert.equal(lemmaCheck.quotesInSource, 2);
  assert.ok(!lemmaCheck.issues.includes('quote_not_found'));
  assert.ok(!lemmaCheck.issues.includes('residue'));
  /* 中文素材教程正文必须是日语 */
  const chineseBody = '【意味】没必要啦，但是说不定会发生那种情况呢。\n' +
    '【文法】不必 —— 副词；表示不需要。可是 —— 连词，表示转折。\n' +
    '【語気と文脈】说话人否定了对方的提议。\n【新出単語】不必（bù bì）副词 —— 不要';
  assert.ok(validateExplanation(chineseBody, '不必啦，可是说不定会发生那种状况啊。', false)
    .issues.includes('not_japanese'));
  /* 不足 20 字只记 short，不判失败 */
  const short = '【意味】不必。\n【文法】「不必」—— 副詞。\n【語気と文脈】不要。\n【新出単語】なし';
  const shortCheck = validateExplanation(short, '不必。', false);
  assert.equal(shortCheck.langState, 'short');
  assert.ok(!shortCheck.issues.includes('not_japanese'));
  /* 中文词很多但正文是日语的合法讲解，不能被误杀 */
  const japaneseBody = '【意味】「不必啦」は「必要ないよ」という意味で、相手の提案をやんわり断る表現です。\n' +
    '【文法】「不必」は副詞で、「啦」は語気を和らげる終助詞です。\n' +
    '【語気と文脈】話し手は相手の提案を否定しつつ、柔らかく伝えています。\n' +
    '【新出単語】不必（bù bì）副詞 —— 不要';
  const jpCheck = validateExplanation(japaneseBody, '不必啦，可是说不定会发生那种状况啊。', false);
  assert.notEqual(jpCheck.langState, 'fail');
  assert.ok(!jpCheck.issues.includes('not_japanese'));
  /* 引译文而不是原文：标成 objectMismatch */
  const translated = '【句意】x\n【语法】「老师」—— 名词。\n【语气与语境】y\n【生词】无';
  const transCheck = validateExplanation(translated, '先生が来た。', true, { translation: '老师来了。' });
  assert.equal(transCheck.quoteKinds.objectMismatch, 1);
  const boundaryReply = '【句意】x\n【语法】「先生」—— 名词。\n【语气与语境】y\n【生词】无';
  const boundaryCheck = validateExplanation(boundaryReply, '来た。', true, { others: ['先生は来なかった。'] });
  assert.equal(boundaryCheck.quoteKinds.cueBoundary, 1);
  /* 降级：删掉引用不到原文的语法行 */
  const dirty = '【句意】x\n【语法】「先生」—— 名词。\n「老师」—— 编造。\n【语气与语境】y\n【生词】无';
  const cleaned = sanitizeExplanation(dirty, '先生が来た。', true);
  assert.equal(cleaned.dropped, 1);
  assert.ok(cleaned.reply.includes('「先生」'));
  assert.ok(!cleaned.reply.includes('「老师」'));
});

test('讲解语言独立于素材语言', () => {
  assert.equal(normalizeExplainLang('zh-CN'), 'zh');
  assert.equal(normalizeExplainLang('ja'), 'ja');
  assert.equal(normalizeExplainLang('JA-JP'), 'ja');
  assert.equal(normalizeExplainLang(''), '');
  assert.equal(normalizeExplainLang('en'), '');
  assert.deepEqual(explainSections(true), ['【句意】', '【语法】', '【语气与语境】', '【生词】']);
  assert.deepEqual(explainSections(false), ['【意味】', '【文法】', '【語気と文脈】', '【新出単語】']);
  /* 体裁提示：内容看素材，措辞看讲解语言 */
  assert.match(explainGenreRule('book', false, true), /文学书籍/);
  assert.match(explainGenreRule('book', false, false), /文学作品/);
  assert.match(explainGenreRule('book', true, true), /中文文学作品/);
  assert.match(explainGenreRule('book', true, false), /中国語の文学作品/);
  assert.equal(explainGenreRule('speech', false, true), '');
});

test('讲解语言以素材方向为准，忽略客户端错误方向', () => {
  /* 中文素材 + 客户端传中文：纠正为日文讲解 */
  assert.equal(resolveExplainLang('zh', 'zh'), 'ja');
  assert.equal(resolveExplainLang('zh', 'zh-CN'), 'ja');
  /* 日文素材 + 客户端传日文：纠正为中文讲解 */
  assert.equal(resolveExplainLang('ja', 'ja'), 'zh');
  assert.equal(resolveExplainLang('', 'ja-JP'), 'zh');
  /* 与素材一致时保持原样，无副作用 */
  assert.equal(resolveExplainLang('zh', 'ja'), 'ja');
  assert.equal(resolveExplainLang('ja', 'zh'), 'zh');
  assert.equal(resolveExplainLang('ja', ''), 'zh');
  /* 旧客户端 / 其他入口：缺省、非法值、遗漏字段都按素材方向兜底 */
  assert.equal(resolveExplainLang('zh', ''), 'ja');
  assert.equal(resolveExplainLang('zh', 'en'), 'ja');
  assert.equal(resolveExplainLang('zh', undefined), 'ja');
});

test('Worker /explain 不再采信请求里的 explainLang', () => {
  const src = fs.readFileSync(new URL('./src/index.js', import.meta.url), 'utf8');
  assert.match(src, /const explainLang = resolveExplainLang\(from\);/);
  assert.ok(!src.includes('explainLang || body.uiLang'), 'aiExplain 不应再读取请求里的 explainLang');
});

test('体裁规则与术语解析', () => {
  assert.match(genreRule('book', false), /文学书籍/);
  assert.match(genreRule('speech', true), /口语/);
  assert.equal(genreRule('unknown', false), genreRule('speech', false));
  assert.deepEqual(parseTerms('先生=老师\n太郎|太郎|男\n\n没把握='), { 先生: '老师' });
});

test('validateTranslations 汇总失败句', () => {
  const result = validateTranslations(['先生が来た。', 'それは違う。'],
    ['老师来了。', 'それは違う。'], 'ja2zh', { 先生: '老师' });
  assert.deepEqual(result.bad, [1]);
  assert.deepEqual(result.details[0].issues.sort(), ['copy', 'kana'].sort());
});

test('W76 门 3 失败分类与重试预算', () => {
  assert.equal(TRANSLATION_RETRY_BUDGET, 1);
  assert.equal(classifyTranslationIssues(['number'], []), 'retryable');
  assert.equal(classifyTranslationIssues(['kana', 'term:先生'], []), 'retryable');
  assert.equal(classifyTranslationIssues([], []), '');
  assert.equal(classifyTranslationIssues(['number'], ['lang_conflict']), 'human');
  assert.equal(classifyTranslationIssues(['number'], ['low_conf']), 'human');
  assert.equal(classifyTranslationIssues(['copy'], ['long_unfixed']), 'cue_error');
  assert.equal(classifyTranslationIssues(['empty'], ['no_words']), 'cue_error');
});

test('W71 分句风险标记：tiny_text / dup_text / no_words', () => {
  const t0 = {
    sentences: [
      { begin_time: 0, end_time: 400, text: 'うん。', words: [] },
      { begin_time: 900, end_time: 4000, text: '今日はいい天気ですね。', words: [] },
      { begin_time: 4100, end_time: 6500, text: '今日はいい天気ですね。', words: [] },
      { begin_time: 7000, end_time: 7400, text: 'あ。', words: [] }
    ]
  };
  const cues = cuesFromTranscript(t0);
  const reply = cues.find(c => c.text.indexOf('うん') >= 0);
  assert.ok(reply && !reply.flags.includes('tiny_text'), '应答词不算漏识');
  const tiny = cues.find(c => c.text === 'あ。');
  assert.ok(tiny && tiny.flags.includes('tiny_text'));
  const dup = cues.filter(c => c.text === '今日はいい天気ですね。');
  assert.equal(dup.length, 2);
  assert.ok(!dup[0].flags.includes('dup_text') && dup[1].flags.includes('dup_text'));
  assert.ok(dup[0].flags.includes('no_words'), '无词级时间轴且超过 3 秒');
});

test('W71 sanitizeCueFlags 只留白名单并去重', () => {
  assert.deepEqual(sanitizeCueFlags('["long_unfixed","bogus","long_unfixed"]'), ['long_unfixed']);
  assert.deepEqual(sanitizeCueFlags(['low_conf', 3, null, 'dup_text']), ['low_conf', 'dup_text']);
  assert.deepEqual(sanitizeCueFlags('not json'), []);
  assert.deepEqual(sanitizeCueFlags(null), []);
});

test('W71 applyAsrFix 精确替换并标 term_fixed', () => {
  const cues = [
    { text: 'ゲイトウェイを使う', flags: [] },
    { text: 'warp を使う。warped は残す', flags: [] },
    { text: '関係ない', flags: [] }
  ];
  applyAsrFix(cues, 'ゲイトウェイ=ゲートウェイ\nwarp=WARP\n\n空=  ');
  assert.equal(cues[0].text, 'ゲートウェイを使う');
  assert.equal(cues[0].flags[0], 'term_fixed');
  assert.equal(cues[1].text, 'WARP を使う。warped は残す');
  assert.ok(cues[1].flags.includes('term_fixed'));
  assert.deepEqual(cues[2], { text: '関係ない', flags: [] });
  /* 没有可用行时原样返回 */
  const same = [{ text: 'warp', flags: [] }];
  applyAsrFix(same, 'warp=warp\n=正\n');
  assert.equal(same[0].text, 'warp');
  assert.deepEqual(same[0].flags, []);
});

test('W71 collectCueFlags 可重复调用不重复加标记', () => {
  const cues = [{ text: 'あ。', start_ms: 0, end_ms: 100, words: [], flags: ['tiny_text'] }];
  collectCueFlags(cues);
  assert.deepEqual(cues[0].flags, ['tiny_text']);
});

test('W72 low_conf 用词级 confidence 按字数加权，低置信长句才标', () => {
  const t0 = {
    sentences: [
      { begin_time: 0, end_time: 3000, text: '转来转去，转来转去。', words: [
        { begin_time: 0, end_time: 1500, text: '转来转去', confidence: 0.12 },
        { begin_time: 1500, end_time: 3000, text: '转来转去', confidence: 0.12 }
      ] },
      { begin_time: 3100, end_time: 6000, text: '今日はいい天気ですね。', words: [
        { begin_time: 3100, end_time: 6000, text: '今日はいい天気ですね', confidence: 0.97 }
      ] },
      { begin_time: 6100, end_time: 8500, text: '嗯。', words: [
        { begin_time: 6100, end_time: 8500, text: '嗯', confidence: 0.2 }
      ] },
      { begin_time: 8600, end_time: 11000, text: 'おはようございます。', words: [
        { begin_time: 8600, end_time: 11000, text: 'おはよう', confidence: 0.62 },
        { begin_time: 11000, end_time: 11000, text: 'ございます', confidence: 0.62 }
      ] }
    ]
  };
  const cues = cuesFromTranscript(t0);
  const low = cues.find(c => c.text.indexOf('转来转去') >= 0);
  assert.ok(low && low.flags.includes('low_conf'), '低置信句子要标 low_conf');
  const ok = cues.find(c => c.text.indexOf('天気') >= 0);
  assert.ok(ok && !ok.flags.includes('low_conf'), '高置信句子不标');
  const short = cues.find(c => c.text.indexOf('嗯') >= 0);
  assert.ok(short && !short.flags.includes('low_conf'), '≤2 字不标 low_conf');
  const mid = cues.find(c => c.text.indexOf('おはよう') >= 0);
  assert.ok(mid && !mid.flags.includes('low_conf'), '高于阈值不标');
  /* 没有 confidence 字段的老结果不标 */
  const plain = cuesFromTranscript({ sentences: [
    { begin_time: 0, end_time: 3000, text: '今日はいい天気ですね。', words: [] }
  ] });
  assert.ok(!plain[0].flags.includes('low_conf'));
});

test('W72 hotwordsFromTerms 从术语表与纠错表抽源语词', () => {
  const vocab = hotwordsFromTerms(
    '术语（原文=译文）：\nゲートウェイ=网关\n人物（名字|译名|性别）：\n主人公|主角|男|朋友|俺|你|他\n长すぎる名前の言葉は入れないでください=太长',
    'ゲイトウェイ=ゲートウェイ\nwarp=WARP\n坏行');
  assert.deepEqual(vocab, { 'ゲートウェイ': 4, '主人公': 4, 'WARP': 4 });
  assert.deepEqual(hotwordsFromTerms('', ''), {});
  /* 重复词只留一个；全是分隔符 / 超长词不进词表 */
  assert.deepEqual(hotwordsFromTerms('东京=东京\n东京=京城', 'a=东京'), { '东京': 4 });
  /* 用户纠错里的误写不再当热词，正写进热词 */
  assert.deepEqual(hotwordsFromTerms('美人妈妈=美伢妈妈', '美人妈妈=美伢妈妈'), { '美伢妈妈': 4 });
});

test('W73 mergeGlossary / mergeAsrFix 账号级术语并入任务，同键以任务为准', () => {
  const mine = '术语（原文=译文）：\n神=神\n魔女=魔女';
  const job = '术语（原文=译文）：\n神=神様\n新=新译';
  const merged = mergeGlossary(mine, job);
  assert.equal(merged, '术语（原文=译文）：\n神=神様\n魔女=魔女\n新=新译');
  assert.equal(mergeGlossary('', ''), '');
  assert.equal(mergeGlossary(mine, ''), mine);
  /* 人物行按 '|' 左侧为键 */
  assert.equal(
    mergeGlossary('主人公|主角|男', '主人公|主角|女'),
    '主人公|主角|女'
  );
  /* 纠错按「误写=正写」的误写去重，任务覆盖账号；两边不同的都保留 */
  const fix = mergeAsrFix('越て=超えて\nフリー=フリー', 'フリー=フリース\n新=新');
  assert.equal(fix, '越て=超えて\nフリー=フリース\n新=新');
  /* 并入后抽热词：正写进词表，已纠正的误写不进 */
  assert.deepEqual(hotwordsFromTerms(merged, 'フリー=フリース'), { '神': 4, '魔女': 4, '新': 4, 'フリース': 4 });
});

test('W73 qwenTranscript 按句末标点分句并换算时长', () => {
  const payload = {
    usage: { duration: 12 },
    output: {
      sentence: {
        begin_time: 1000, end_time: 11500,
        text: '熱い涙や恋の叫びも。Oh baby no maybe。',
        words: [
          { begin_time: 1000, end_time: 2000, text: '熱い', punctuation: '' },
          { begin_time: 2000, end_time: 3000, text: '涙', punctuation: '。' },
          { begin_time: 3500, end_time: 4000, text: 'Oh', punctuation: '' },
          { begin_time: 4000, end_time: 4500, text: ' baby', punctuation: '' },
          { begin_time: 4500, end_time: 5000, text: ' no', punctuation: '' },
          { begin_time: 5000, end_time: 5500, text: ' maybe', punctuation: '。' }
        ]
      }
    }
  };
  const t0 = qwenTranscript(payload);
  assert.ok(t0 && t0.sentences.length === 2);
  assert.equal(t0.sentences[0].text, '熱い涙。');
  assert.equal(t0.sentences[0].begin_time, 1000);
  assert.equal(t0.sentences[0].end_time, 3000);
  assert.equal(t0.sentences[1].text, 'Oh baby no maybe。');
  assert.equal(t0.sentences[1].end_time, 5500);
  assert.equal(t0.content_duration_in_milliseconds, 12000);
  const cues = cuesFromTranscript(t0);
  assert.equal(cues.length, 2);
  assert.equal(cues[0].text, '熱い涙。');
  assert.equal(qwenTranscript({ output: {} }), null);
  assert.equal(qwenTranscript(null), null);
});

test('W73 confidence=0 视为缺失，不标 low_conf（qwen filetrans 占位值）', () => {
  const cues = cuesFromTranscript({ sentences: [{
    begin_time: 0, end_time: 3000, text: '熱い涙や恋の叫びも。',
    words: [
      { begin_time: 0, end_time: 1500, text: '熱い涙', confidence: 0 },
      { begin_time: 1500, end_time: 3000, text: 'や恋の叫びも', confidence: 0 }
    ]
  }] });
  assert.ok(cues.length === 1 && !cues[0].flags.includes('low_conf'));
  /* 真实低置信（>0 且低于阈值）仍要标 */
  const low = cuesFromTranscript({ sentences: [{
    begin_time: 0, end_time: 3000, text: '熱い涙や恋の叫びも。',
    words: [
      { begin_time: 0, end_time: 1500, text: '熱い涙', confidence: 0.2 },
      { begin_time: 1500, end_time: 3000, text: 'や恋の叫びも', confidence: 0.2 }
    ]
  }] });
  assert.ok(low[0].flags.includes('low_conf'));
});

test('W73 qwenFiletransTranscript 把短语碎片按句末标点重新拼句', () => {
  const t0 = { content_duration_in_milliseconds: 6000, sentences: [
    { begin_time: 0, end_time: 1000, text: '熱い涙', words: [{ begin_time: 0, end_time: 1000, text: '熱い涙', punctuation: '', confidence: 0 }] },
    { begin_time: 1000, end_time: 2000, text: 'や恋の', words: [{ begin_time: 1000, end_time: 2000, text: 'や恋の', punctuation: '', confidence: 0 }] },
    { begin_time: 2000, end_time: 4000, text: '叫びも。', words: [{ begin_time: 2000, end_time: 4000, text: '叫びも', punctuation: '。', confidence: 0 }] },
    { begin_time: 4000, end_time: 6000, text: '次。', words: [{ begin_time: 4000, end_time: 6000, text: '次', punctuation: '。', confidence: 0 }] }
  ] };
  const out = qwenFiletransTranscript(t0);
  assert.equal(out.sentences.length, 2);
  assert.equal(out.sentences[0].text, '熱い涙や恋の叫びも。');
  assert.equal(out.sentences[0].begin_time, 0);
  assert.equal(out.sentences[0].end_time, 4000);
  const cues = cuesFromTranscript(out);
  assert.ok(cues.every(c => !c.flags.includes('low_conf')));
  assert.deepEqual(qwenFiletransTranscript({}), {});
});

console.log('\n' + passed + ' passed');
