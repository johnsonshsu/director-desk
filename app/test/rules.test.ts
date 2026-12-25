import assert from 'node:assert/strict';
import { test } from 'node:test';
import { approveBlockers, chineseNumbersIn, estimateMs, numberIssues, numbersIn } from '../shared/rules.ts';
import { SOUND } from '../shared/sound.ts';
import type { Shot, SourceRef } from '../shared/types.ts';
import { safeName } from '../server/files.ts';
import { pageText, quoteIn } from '../server/links.ts';
import { splitLong } from '../server/projects.ts';

const src = (o: Partial<SourceRef>): SourceRef => ({ id: 'a', claim: '', url: '', quote: '', calc: '', verifiedByHuman: false, ...o });
const shot = (o: Partial<Shot>): Shot => ({ id: 'S01', chapterId: 'c', narration: '', sources: [], durationMs: null, visualType: 'animation', summary: '一', motion: { subject: '一', from: '一', to: '一', how: '一' }, overlayText: [], characters: [], sfx: null, music: null, storyboardStatus: 'pending', proofStatus: 'pending', reason: '', media: { tracks: { voice: { active: 0, list: [] }, picture: { active: 0, list: [] }, sfx: { active: 0, list: [] }, music: { active: 0, list: [] } }, voice: null, picture: null, clip: null, sound: SOUND }, ...o });

test('抓出數字：千分位、全形、小數、順序編號', () => {
  assert.deepEqual(numbersIn('共 1,234 人，約３８倍，5.90 倍，第 3 步，第12集'), ['1234', '38', '5.9']);
  assert.deepEqual(numbersIn('1,2,3'), ['1', '2', '3']);
});
test('中文數字只提醒真正像數量的寫法', () => {
  assert.deepEqual(chineseNumbersIn('大約四十倍，百分之五，十分重要，有一個人，萬一出錯'), ['四十', '百分之五']);
});
test('數字要有出處、相符，且由人求證', () => {
  const n = (o: Partial<Shot>) => numberIssues(shot(o)).map((x) => x.kind);
  const s = { narration: '大約是 38 倍' };
  assert.deepEqual(n(s), ['none']);
  assert.deepEqual(n({ ...s, sources: [src({ claim: '約 38 倍', quote: 'approximately 40 at the horizon', verifiedByHuman: true })] }), ['mismatch']);
  assert.deepEqual(n({ ...s, sources: [src({ claim: '約 38 倍', quote: 'approximately 38 at the horizon' })] }), ['unverified']);
  assert.deepEqual(n({ ...s, sources: [src({ claim: '約 38 倍', quote: 'approximately 38 at the horizon', verifiedByHuman: true })] }), []);
  assert.deepEqual(n({ overlayText: ['5.9 倍'], sources: [src({ claim: '5.9 倍', quote: '四次方反比', calc: '(700/450)^4 = 5.86，取 5.9', verifiedByHuman: true })] }), []);
});
test('必填欄位空白不能審核', () => {
  assert.deepEqual(approveBlockers(shot({})), []);
  assert.deepEqual(approveBlockers(shot({ summary: ' ', motion: { subject: '一', from: '', to: '一', how: '一' } })), ['還沒填：畫面主要內容、從哪裡']);
});
test('時間估算與長段落拆分', () => {
  assert.equal(estimateMs('一二三四五六七八九'), 2000);
  assert.equal(estimateMs(''), 2000);
  const long = '天空是藍的。'.repeat(20), parts = splitLong(long);
  assert.equal(parts.join(''), long);
  assert.ok(parts.every((p) => p.length <= 45));
});
test('Windows 檔名', () => {
  assert.equal(safeName('A/B:C*? '), 'A B C');
  assert.equal(safeName('con'), '_con');
  assert.equal(safeName('結尾...'), '結尾');
  assert.equal(safeName('..'), '未命名');
});
test('網頁原文比對', () => {
  const t = pageText('<script>38</script><p>approximately&nbsp;<b>38</b> at the&#32;horizon</p>');
  assert.ok(quoteIn(t, 'Approximately 38 at the horizon'));
  assert.ok(!quoteIn(t, 'approximately 40'));
});
