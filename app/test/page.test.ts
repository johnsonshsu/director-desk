// 版面：內容是否放得下、換版面時怎麼轉換，以及把文稿拆成句子
import assert from 'node:assert/strict';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { pathToFileURL } from 'node:url';
import { convert, LAYOUTS, pageProblem } from '../shared/page.ts';
import type { ChartKind, Layout, Shot } from '../shared/types.ts';
import { sentencesOf } from '../server/plans.ts';
import { STAGE_HTML } from '../server/stage.ts';
import { lookKey } from '../shared/voices.ts';
import { figure, GLASSES, HAIRS, WEARS } from '../stage/figure.js';

const page = (layout: Layout, overlayText: string[], chart: ChartKind = 'bar') => pageProblem({ layout, chart, summary: '主題', overlayText });
test('版面內容不完整或放不下時會說明原因', () => {
  assert.equal(page('title', []), ''); assert.equal(page('list', ['一', '二 | 補充']), ''); assert.equal(page('image', []), '', '圖片可以沒有說明'); assert.equal(page('screen', []), '');
  assert.match(page('list', []), /列表項目/); assert.match(page('steps', ['一']), /2 個步驟/); assert.match(page('list', Array(9).fill('項目')), /最多 8 項/);
  assert.equal(page('table', ['項目 | 甲', '價格 | 300']), ''); assert.match(page('table', ['只有一格']), /表格/);
  assert.equal(page('chart', ['甲 | 10 元', '乙 | 20 元']), ''); assert.notEqual(page('chart', ['甲', '乙']), '', '沒有數字不能畫圖表');
  assert.equal(page('chart', ['一月 | 1', '二月 | 2', '三月 | 3'], 'line'), ''); assert.equal(page('chart', ['甲 | 40%', '乙 | 60%'], 'pie'), '');
});
test('換版面時沿用說明與目前的文字，不需要重寫', () => {
  const s = (o: Partial<Shot>) => ({ layout: 'list', chart: 'bar', note: '', overlayText: [], advice: null, ...o }) as Shot;
  assert.deepEqual(convert(s({ layout: 'auto', note: '比較耗電：\n甲款：65 瓦\n乙款：125 瓦' }), 'chart').lines, ['甲款 | 65 瓦', '乙款 | 125 瓦']);
  assert.deepEqual(convert(s({ layout: 'chart', overlayText: ['甲 | 65 瓦', '乙 | 125 瓦'] }), 'table').lines, ['項目 | 數值', '甲 | 65 瓦', '乙 | 125 瓦']);
  assert.deepEqual(convert(s({ overlayText: ['一', '二'] }), 'steps').lines, ['一', '二']);
  assert.deepEqual(convert(s({ overlayText: ['一'], advice: { why: '', idea: '', lack: '', other: { layout: 'table', chart: 'bar', lines: ['甲 | 乙', '1 | 2'] } } }), 'table').lines, ['甲 | 乙', '1 | 2'], '優先用 AI 準備的備選');
  for (const to of Object.keys(LAYOUTS) as Layout[]) assert.ok(convert(s({ note: '沒有數字的說明' }), to).lines.every((l) => !/\d/.test(l)), '不會自己編出數字');
});
test('文稿拆句：保留原文、表格不拆開、長句依標點拆', () => {
  const raw = '第一句。第二句！「引言？」他說。\n名稱 | 數值。單位\n' + '很長的一句話沒有句號，'.repeat(12), L = sentencesOf(raw);
  assert.deepEqual(L.slice(0, 5).map((x) => x.text), ['第一句。', '第二句！', '「引言？」', '他說。', '名稱 | 數值。單位']);
  assert.equal(L.map((x) => x.text).join(''), raw.replaceAll('\n', '')); assert.ok(L.every((x) => [...x.text].length <= 60));
});

test('內建角色：每種造型與表情都畫得出來且彼此不同，舊角色與不正確的資料也能畫', () => {
  const k = { skin: '#eac7a2', hair: '#2b2524', coat: '#477d83', shirt: '#f6f2e6', long: false }, all = new Set<string>(); let n = 0;
  for (const style of Object.keys(HAIRS) as (keyof typeof HAIRS)[]) for (const wear of Object.keys(WEARS) as (keyof typeof WEARS)[]) for (const glasses of [undefined, ...Object.keys(GLASSES) as (keyof typeof GLASSES)[]]) for (const base of ['平常', '微笑', '驚訝', '思考', '嚴肅']) { const svg = figure({ ...k, style, wear, glasses }, base); assert.doesNotMatch(svg, /NaN|undefined|\bid=|url\(/, `${style} ${wear} ${base}`); all.add(svg); n++; }
  assert.equal(all.size, n);
  // 以前的角色只有顏色與長髮；補上的造型和明確指定時相同，不會被當成有修改
  assert.equal(figure({ ...k, long: true }, '平常'), figure({ ...k, long: true, style: 'bob', wear: 'cardigan', lash: true }, '平常')); assert.deepEqual(lookKey(k), lookKey({ ...k, style: 'short', wear: 'suit', lash: false })); assert.notDeepEqual(lookKey(k), lookKey({ ...k, glasses: 'round' }));
  assert.equal(figure(k, '自訂表情'), figure(k, '平常')); assert.equal(figure({ ...k, style: 'constructor' as never, wear: '不存在' as never }, 'toString'), figure(k, '平常')); assert.doesNotMatch(figure({ ...k, coat: '"/><script>' }, '平常'), /script/);
});
test('程式檔的換行是 CRLF 時，動畫頁面與安全雜湊仍然相同', async () => {
  // Windows 的 Git 可能在取出檔案時把 LF 換成 CRLF
  const dir = await mkdtemp(join(tmpdir(), 'director-crlf-')), app = join(import.meta.dirname, '..');
  try {
    for (const f of ['server/stage.ts', 'stage/host.js', 'stage/worker.js', 'stage/page.js', 'stage/figure.js']) { await mkdir(join(dir, f, '..'), { recursive: true }); await writeFile(join(dir, f), (await readFile(join(app, f), 'utf8')).replace(/\r?\n/g, '\r\n')); }
    const other = await import(pathToFileURL(join(dir, 'server/stage.ts')).href);
    assert.equal(other.STAGE_HTML, STAGE_HTML); assert.ok(!STAGE_HTML.includes('\r'));
  } finally { await rm(dir, { recursive: true, force: true }); }
});
