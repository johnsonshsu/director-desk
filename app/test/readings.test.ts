import assert from 'node:assert/strict';
import { test } from 'node:test';
import { applyReadings, cleanReading, readingsIn, syllablesOf, typed } from '../shared/readings.ts';

test('注音：拆音、聲調、鍵盤位置', () => {
  const same = (a: string, b: string[] | null) => assert.deepEqual(syllablesOf(a), b, a);
  same('ㄓㄤˇ ㄉㄚˋ', ['ㄓㄤˇ', 'ㄉㄚˋ']); same('ㄓㄤˇㄉㄚˋ', ['ㄓㄤˇ', 'ㄉㄚˋ']); same('ㄅㄚˉ', ['ㄅㄚ']);
  same('˙ㄉㄜ', ['ㄉㄜ˙']); same('ㄉㄜ˙', ['ㄉㄜ˙']); same('ㄇㄚ ˙ㄇㄚ', ['ㄇㄚ', 'ㄇㄚ˙']); same('ㄇㄚ˙ㄇㄚ', null);
  same('ㄒㄧ ㄢ', ['ㄒㄧ', 'ㄢ']); same('ㄒㄧㄢ', ['ㄒㄧㄢ']); same('ㄕˋ', ['ㄕˋ']); same('一ㄣˊ　ㄏㄤˊ', ['ㄧㄣˊ', 'ㄏㄤˊ']);
  same('', []); same('ㄤㄓˇ', ['ㄤ', 'ㄓˇ']);
  for (const x of ['ㄅ', 'ˇ', '長', 'ㄓㄤˇˋ', '˙ㄉㄜˋ', 'ㄅㄚ"', 'ㄅㄚ<']) same(x, null);
  assert.equal(typed('5;3 284'), 'ㄓㄤˇ ㄉㄚˋ'); assert.equal(typed('SU3'), 'ㄋㄧˇ');
  // 規格表列出的韻母全部可用
  for (const f of 'ㄚ ㄛ ㄜ ㄝ ㄞ ㄟ ㄠ ㄡ ㄢ ㄣ ㄤ ㄥ ㄦ ㄧ ㄨ ㄩ ㄧㄚ ㄧㄝ ㄧㄠ ㄧㄡ ㄧㄢ ㄧㄣ ㄧㄤ ㄧㄥ ㄨㄚ ㄨㄛ ㄨㄞ ㄨㄟ ㄨㄢ ㄨㄣ ㄨㄤ ㄨㄥ ㄩㄝ ㄩㄢ ㄩㄣ ㄩㄥ ㄓ ㄔ ㄕ ㄖ ㄗ ㄘ ㄙ'.split(' ')) same(f, [f]);
});
test('讀音：檢查字數，說明哪裡不對', () => {
  assert.deepEqual(cleanReading({ word: ' 長大 ', zhuyin: 'ㄓㄤˇㄉㄚˋ' }), { word: '長大', zhuyin: 'ㄓㄤˇ ㄉㄚˋ' });
  assert.throws(() => cleanReading({ word: '長大', zhuyin: 'ㄓㄤˇ' }), /有 2 個字，但注音有 1 個音/);
  assert.throws(() => cleanReading({ word: 'A大', zhuyin: 'ㄓㄤˇ' }), /只能是/); assert.throws(() => cleanReading({ word: '長', zhuyin: '' }), /請輸入「長」的注音/); assert.throws(() => cleanReading({ word: '長', zhuyin: 'x長' }), /不正確/);
});
test('讀音：最長的詞優先，沒指定的不受影響', () => {
  const L = [{ word: '長', zhuyin: 'ㄔㄤˊ' }, { word: '長大', zhuyin: 'ㄓㄤˇ ㄉㄚˋ' }, { word: '沒出現', zhuyin: 'ㄇㄟˊ ㄔㄨ ㄒㄧㄢˋ' }];
  const T = '他長大，頭髮很長。', R = applyReadings(T, L);
  assert.deepEqual(R, [{ text: '他' }, { text: '長大', zhuyin: 'ㄓㄤˇ ㄉㄚˋ' }, { text: '，頭髮很' }, { text: '長', zhuyin: 'ㄔㄤˊ' }, { text: '。' }]);
  assert.equal(R.map((x) => x.text).join(''), T); assert.deepEqual(readingsIn(T + T, L).map((r) => r.word), ['長大', '長']); assert.deepEqual(readingsIn('沒有', L), []);
});
