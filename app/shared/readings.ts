// 破音字：用注音指定某個詞的讀音。前後端共用
import type { Reading } from './types.ts';

/** 大千式鍵盤（台灣標準注音鍵盤）；輸入法切到英文時，直接打字也會變成注音 */
const KEYS: Record<string, string> = Object.fromEntries([...'1qaz2wsxedcrfv5tgbyhnujm8ik,9ol.0p;/-3467'].map((k, i) => [k, [...'ㄅㄆㄇㄈㄉㄊㄋㄌㄍㄎㄏㄐㄑㄒㄓㄔㄕㄖㄗㄘㄙㄧㄨㄩㄚㄛㄜㄝㄞㄟㄠㄡㄢㄣㄤㄥㄦˇˋˊ˙'][i]]));
export const SYMBOLS = ['ㄅㄆㄇㄈㄉㄊㄋㄌㄍㄎㄏㄐㄑㄒㄓㄔㄕㄖㄗㄘㄙ', 'ㄧㄨㄩㄚㄛㄜㄝㄞㄟㄠㄡㄢㄣㄤㄥㄦ', 'ˊˇˋ˙'];
export const typed = (s: string) => s.toLowerCase().replace(/[!-~]/g, (c) => KEYS[c] ?? c).replace(/[一丨｜]/g, 'ㄧ').replace(/[·•‧・]/g, '˙').replace(/\u3000/g, ' ');

const SYLLABLE = /^(?:[ㄓㄔㄕㄖㄗㄘㄙ]|[ㄅ-ㄙ]?(?:ㄧ[ㄚㄝㄠㄡㄢㄣㄤㄥ]?|ㄨ[ㄚㄛㄞㄟㄢㄣㄤㄥ]?|ㄩ[ㄝㄢㄣㄥ]?|[ㄚㄛㄜㄝㄞㄟㄠㄡㄢㄣㄤㄥㄦ]))$/;
const PIECE = /˙?[ㄅ-ㄙ]?[ㄧㄨㄩ]?[ㄚ-ㄦ]?[ˉˊˇˋ˙]?/g;
/** 拆成一個字一個音；一聲不標，輕聲統一放在後面。格式不對回傳 null */
export function syllablesOf(input: string): string[] | null {
  const out: string[] = [];
  // 輕聲夾在兩個音中間時，無法判斷屬於前一個還是後一個字
  if (/[ㄅ-ㄩ]˙[ㄅ-ㄩ]/.test(typed(input))) return null;
  for (const token of typed(input).trim().split(/\s+/)) for (const m of token.match(PIECE)!.filter(Boolean)) {
    const light = m.startsWith('˙'), tone = light ? '˙' : /[ˊˇˋ˙]$/.exec(m)?.[0] ?? '', body = m.replace(/[ˉˊˇˋ˙]/g, '');
    if (!SYLLABLE.test(body) || (light && /[ˉˊˇˋ˙]$/.test(m.slice(1)))) return null;
    out.push(body + tone);
  }
  // 逐段比對會略過不認得的字，所以要確認全部都有用到
  return typed(input).replace(/[\sˉ˙]/g, '') === out.join('').replaceAll('˙', '') ? out : null;
}

const INITIAL: Record<string, string> = Object.fromEntries([...'ㄅㄆㄇㄈㄉㄊㄋㄌㄍㄎㄏㄐㄑㄒㄓㄔㄕㄖㄗㄘㄙ'].map((c, i) => [c, 'b p m f d t n l g k h j q x zh ch sh r z c s'.split(' ')[i]]));
/** 韻母的拼音：[前面有聲母時, 單獨成音時] */
const FINAL: Record<string, [string, string]> = Object.fromEntries(Object.entries({ ㄚ: 'a', ㄛ: 'o', ㄜ: 'e', ㄝ: 'e', ㄞ: 'ai', ㄟ: 'ei', ㄠ: 'ao', ㄡ: 'ou', ㄢ: 'an', ㄣ: 'en', ㄤ: 'ang', ㄥ: 'eng', ㄦ: 'er', ㄧ: 'i yi', ㄧㄚ: 'ia ya', ㄧㄝ: 'ie ye', ㄧㄠ: 'iao yao', ㄧㄡ: 'iu you', ㄧㄢ: 'ian yan', ㄧㄣ: 'in yin', ㄧㄤ: 'iang yang', ㄧㄥ: 'ing ying', ㄨ: 'u wu', ㄨㄚ: 'ua wa', ㄨㄛ: 'uo wo', ㄨㄞ: 'uai wai', ㄨㄟ: 'ui wei', ㄨㄢ: 'uan wan', ㄨㄣ: 'un wen', ㄨㄤ: 'uang wang', ㄨㄥ: 'ong weng', ㄩ: 'v yu', ㄩㄝ: 'ue yue', ㄩㄢ: 'uan yuan', ㄩㄣ: 'un yun', ㄩㄥ: 'iong yong' }).map(([k, v]) => { const [a, b = a] = v.split(' '); return [k, [a, b]]; }));
/** 注音換成拼音加聲調數字，例：ㄓㄤˇ ㄉㄚˋ → zhang 3 da 4；輕聲是 5 */
export const pinyinOf = (zhuyin: string): string => zhuyin.split(' ').map((s) => {
  const tone = /[ˊˇˋ˙]$/.exec(s)?.[0] ?? '', body = tone ? s.slice(0, -1) : s, first = INITIAL[body[0]] ?? '', rest = first ? body.slice(1) : body;
  // ㄓㄔㄕㄖㄗㄘㄙ 單獨成音時寫成 i；ㄐㄑㄒ 後面的 ㄩ 寫成 u
  const f = rest ? FINAL[rest][first ? 0 : 1] : 'i';
  return `${first}${/^[jqx]$/.test(first) && f === 'v' ? 'u' : f} ${' ˊˇˋ˙'.indexOf(tone || ' ') + 1}`;
}).join(' ');

/** 檢查並整理一筆讀音；有問題時丟出可以直接顯示的說明 */
export function cleanReading(r: Reading): Reading {
  const word = String(r.word ?? '').trim(), raw = String(r.zhuyin ?? '').trim(), n = [...word].length;
  if (!word) throw new Error('請輸入詞');
  if (!/^\p{Script=Han}{1,8}$/u.test(word)) throw new Error(`「${word.slice(0, 12)}」只能是 1～8 個中文字，不含標點或英文`);
  if (!raw) throw new Error(`請輸入「${word}」的注音`);
  const L = raw.length > 100 ? null : syllablesOf(raw);
  if (!L) throw new Error(`「${word}」的注音不正確，請確認拼法，並用空格分開每個字`);
  if (L.length !== n) throw new Error(`「${word}」有 ${n} 個字，但注音有 ${L.length} 個音。請用空格分開每個字`);
  return { word, zhuyin: L.join(' ') };
}

/** 把旁白切成一般文字與指定讀音的詞；同一位置有多個詞符合時用最長的 */
export function applyReadings(text: string, list: Reading[]): { text: string; zhuyin?: string }[] {
  const L = [...list].sort((a, b) => b.word.length - a.word.length), out: { text: string; zhuyin?: string }[] = [];
  let plain = '';
  for (let i = 0; i < text.length;) {
    const r = L.find((x) => text.startsWith(x.word, i));
    if (!r) { plain += text[i++]; continue; }
    if (plain) { out.push({ text: plain }); plain = ''; }
    out.push({ text: r.word, zhuyin: r.zhuyin }); i += r.word.length;
  }
  if (plain) out.push({ text: plain });
  return out;
}
/** 這段旁白實際會用到的讀音，依出現順序；用來判斷人聲是否要重新製作 */
export const readingsIn = (text: string, list: Reading[]): Reading[] => [...new Map(applyReadings(text, list).flatMap((x) => (x.zhuyin ? [[x.text, { word: x.text, zhuyin: x.zhuyin }] as const] : []))).values()];
