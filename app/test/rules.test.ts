import assert from 'node:assert/strict';
import { test } from 'node:test';
import { approveBlockers, chineseNumbersIn, estimateMs, lastSpec, numberIssues, numbersIn } from '../shared/rules.ts';
import { SOUND } from '../shared/sound.ts';
import type { Shot, SourceRef } from '../shared/types.ts';
import { safeName } from '../server/files.ts';
import { pageText, quoteIn } from '../server/links.ts';
import { splitLong } from '../server/projects.ts';
import { sentencesOf } from '../server/plans.ts';
import { headingsOf } from '../shared/lines.ts';

const src = (o: Partial<SourceRef>): SourceRef => ({ id: 'a', claim: '', url: '', quote: '', calc: '', verifiedByHuman: false, ...o });
const shot = (o: Partial<Shot>): Shot => ({ id: 'S01', chapterId: 'c', narration: '', sources: [], durationMs: null, visualType: 'animation', summary: '一', note: '', layout: 'animation', chart: 'bar', advice: null, overlayText: [], characters: [], sfx: null, storyboardStatus: 'pending', proofStatus: 'pending', reason: '', media: { tracks: { voice: { active: 0, list: [] }, picture: { active: 0, list: [] }, sfx: { active: 0, list: [] } }, voice: null, picture: null, clip: null, sound: SOUND }, ...o });

test('抓出數字：千分位、全形、小數、順序編號', () => {
  assert.deepEqual(numbersIn('共 1,234 人，約３８倍，5.90 倍，第 3 步，第12集'), ['1234', '38', '5.9']);
  assert.deepEqual(numbersIn('1,2,3'), ['1', '2', '3']);
  assert.deepEqual(numbersIn('3D 小波介紹 2d 圖，3D列印 5 次，13D'), ['5', '13'], '3D、2D 不是事實數字');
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
test('只有主題必填，另外要決定版面；說明與出處有需要才填', () => {
  assert.deepEqual(approveBlockers(shot({ summary: ' ' })), ['還沒填：主題']);
  assert.deepEqual(approveBlockers(shot({ visualType: 'image', layout: 'image', summary: 'CPU 外觀照片' })), [], '只放圖片');
  assert.deepEqual(approveBlockers(shot({ layout: 'list', summary: '三個重點的列表', overlayText: ['核心數', '2020 年後', '功耗'] })), [], '文字列表，數字沒有出處也可以');
  assert.match(approveBlockers(shot({ layout: 'auto' }))[0], /還沒決定版面/); assert.match(approveBlockers(shot({ layout: 'chart', overlayText: ['只有名稱'] }))[0], /版面內容還不完整/);
});
test('時間估算與長段落拆分', () => {
  assert.equal(estimateMs('一二三四五六七八九'), 2000);
  assert.equal(estimateMs(''), 2000);
  const long = '天空是藍的。'.repeat(20), parts = splitLong(long);
  assert.equal(parts.join(''), long);
  assert.ok(parts.every((p) => p.length <= 45));
});
test('小標題：自成一行、沒有標點、後面有內文；清單與內文不算', () => {
  const H = (t: string) => { const S = sentencesOf(t); return [...headingsOf(S)].sort((a, b) => a - b).map((i) => S[i].text); };
  assert.deepEqual(H('啤酒遊戲\n一句話總結\n訂單會放大。\n一、角色組成\n共有四個角色。\n## 為什麼要玩？\n因為有趣。'), ['啤酒遊戲', '一句話總結', '一、角色組成', '## 為什麼要玩？']);
  assert.deepEqual(H('角色如下：\n零售商\n批發商\n經銷商\n製造商\n他們只能看到自己的訂單。'), [], '連續的短句是清單');
  assert.deepEqual(H('這是內文。\n完'), [], '後面沒有內文'); assert.deepEqual(H('瓦數\n甲 | 65'), [], '後面是表格');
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
test('輸出設定：字幕預設燒入畫面，之後沿用自己的選擇', () => {
  const r = (at: string, subs: string, o = {}) => ({ at, spec: { height: 2160, fps: 60, subs }, ...o }) as unknown as Parameters<typeof lastSpec>[0][number];
  assert.deepEqual(lastSpec([]), { height: 1080, fps: 30, subs: 'burn' });
  assert.deepEqual(lastSpec([r('2', 'srt'), r('1', 'none')]), { height: 2160, fps: 60, subs: 'burn' }, '早期版本預設的 .srt 改回燒入，其他設定不變');
  assert.equal(lastSpec([r('1', 'burn'), r('2', 'srt', { picked: 1 })]).subs, 'srt'); assert.equal(lastSpec([r('1', 'none')]).subs, 'none');
});
