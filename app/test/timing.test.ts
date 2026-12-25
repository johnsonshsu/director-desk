import assert from 'node:assert/strict';
import { test } from 'node:test';
import { anchorsOf, captionsOf, charTimes, checkMarks, shotMs, wordsOf } from '../shared/timing.ts';

const T = '天空是藍的，因為空氣散射藍光。';
test('斷詞：語句開頭與動畫對時的詞必須標記', () => {
  assert.deepEqual(wordsOf(T).filter((w) => w.key).map((w) => w.text), ['天空', '因為']);
  const w = wordsOf(T, ['藍光']).filter((x) => x.key).map((x) => x.pos); assert.deepEqual(w, [0, 6, 12]);
  assert.equal(wordsOf(T, ['氣散']).find((x) => x.pos === 9)?.key, true, '對時位置在詞的中間也要能標');
});
test('推算時間：依序往後、不超出聲音，標記處完全相符', () => {
  for (const [h, a] of [[[], []], [[{ pos: 6, at: 1500 }], []], [[{ pos: 6, at: 1500 }], [{ pos: 0, at: 100 }, { pos: 3, at: 1600 }, { pos: 10, at: 2500 }]]] as const) {
    const t = charTimes(T, [...h], [...a], 4000);
    assert.equal(t.length, T.length); assert.ok(t.every((x, i) => x >= 0 && x <= 4000 && (!i || x >= t[i - 1])), JSON.stringify(t));
    if (h.length) assert.equal(t[6], 1500);
  }
  assert.deepEqual(charTimes('', [], [], 500), []);
});
test('人工標記優先於自動對齊', () => {
  assert.deepEqual(anchorsOf([{ pos: 6, at: 1500 }], [{ pos: 3, at: 1600 }, { pos: 6, at: 1400 }, { pos: 8, at: 1450 }, { pos: 10, at: 2500 }]), [{ pos: 6, at: 1500 }, { pos: 10, at: 2500 }]);
});
test('標記檢查：指出缺漏、順序與長度問題', () => {
  const c = (m: { pos: number; at: number }[]) => checkMarks(T, [], m, [], 4000)?.message ?? '';
  assert.match(c([{ pos: 0, at: 0 }]), /「因為」還沒有標記/);
  assert.match(c([{ pos: 0, at: 900 }, { pos: 6, at: 800 }]), /「因為」必須晚於前面的「天空」/);
  assert.match(c([{ pos: 0, at: 0 }, { pos: 6, at: 4001 }]), /超出聲音長度（4.00 秒）/);
  assert.match(c([{ pos: 0, at: NaN }]), /格式/);
  assert.equal(c([{ pos: 0, at: 0 }, { pos: 6, at: 1500 }]), '');
});
test('字幕分句與分鏡長度', () => {
  const t = charTimes(T, [], [], 4000), c = captionsOf(T, t);
  assert.equal(c.map((x) => x.text).join('|'), '天空是藍的，因為空氣散射藍光'); assert.equal(c[0].at, 400);
  assert.equal(captionsOf('第一句很短。第二句也很短。', charTimes('第一句很短。第二句也很短。', [], [], 3000)).length, 2);
  assert.ok(Math.abs((shotMs(1234) * 30) / 1000 - Math.round((shotMs(1234) * 30) / 1000)) < 1e-6, '對齊整格');
});
