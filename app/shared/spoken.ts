// 把旁白整理成 BreezyVoice 能穩定唸出的短句：數字改成國字、加上指定的注音、依標點切段
import { applyReadings } from './readings.ts';
import type { Reading } from './types.ts';

const D = '零一二三四五六七八九';
const digits = (s: string) => [...s].map((c) => D[Number(c)]).join('');
/** 四位數以內；台灣習慣把 200、2000 唸成兩百、兩千 */
function group(n: number, lead: boolean): string {
  let out = '', gap = false;
  for (const [unit, name] of [[1000, '千'], [100, '百'], [10, '十'], [1, '']] as const) {
    const d = Math.floor(n / unit) % 10;
    if (!d) { gap ||= !!out; continue; }
    if (gap || (!out && !lead && unit < 1000)) out += '零';
    gap = false;
    out += (unit === 10 && d === 1 && !out && lead ? '' : unit >= 100 && d === 2 ? '兩' : D[d]) + name;
  }
  return out;
}
function whole(s: string): string {
  if (s.length > 16 || (s.length > 1 && s.startsWith('0'))) return digits(s);
  if (!Number(s)) return '零';
  const L: number[] = []; for (let r = s; r; r = r.slice(0, -4)) L.unshift(Number(r.slice(-4)));
  let out = '';
  L.forEach((n, i) => { if (n) out += (n === 2 && L.length - i > 1 ? '兩' : group(n, !out)) + ['', '萬', '億', '兆'][L.length - 1 - i]; });
  return out;
}
const number = (s: string): string => { const [a, b] = s.replaceAll(',', '').split('.'); return whole(a) + (b ? `點${digits(b)}` : ''); };
const N = String.raw`\d+(?:,\d{3})*(?:\.\d+)?`;
const COUNT = '個位種次條件台臺輛箱倍週周年天張本頁段套組隻支杯瓶份座間家層棟歲秒分小塊元成人名場集章節步點項類批顆碗';
const re = (s: string, f = 'g') => new RegExp(s, f);

/** 阿拉伯數字改成國字的唸法 */
export function spokenNumbers(text: string): string {
  return text.replace(/[０-９．％]/g, (c) => c.normalize('NFKC'))
    .replace(/(?<!\d)(\d{4})[-/](\d{1,2})[-/](\d{1,2})(?!\d)/g, (_, y, m, d) => `${digits(y)}年${number(String(+m))}月${number(String(+d))}日`)
    .replace(/(?<![\d:])([01]?\d|2[0-4]):([0-5]\d)(?![\d:])/g, (_, h, m) => `${+h === 2 ? '兩' : number(String(+h))}點${+m ? `${m.startsWith('0') ? '零' : ''}${number(String(+m))}分` : ''}`)
    .replace(/(?<!\d)(\d+):(\d+)(?!\d)/g, (_, a, b) => `${number(a)}比${number(b)}`)
    .replace(/(?<![\d.,])(1[5-9]\d\d|2[01]\d\d)(?=\s*年)/g, (y) => digits(y))
    .replace(/\d+(?:\.\d+){2,}/g, (v) => v.split('.').map(whole).join('點'))
    .replace(re(`(${N}%?)\\s*[~～–—]\\s*(?=\\d)`), '$1到')
    .replace(/(?<![\d\-A-Za-z.])(\d{1,3})-(\d{1,3})(?![\d\-A-Za-z.])/g, (all, a, b) => (+a < +b ? `${a}到${b}` : all))
    .replace(/(?<![\d/])(\d{1,3})\/(\d{1,3})(?![\d/])/g, (all, a, b) => (+a < +b ? `${number(b)}分之${number(a)}` : all))
    .replace(re(`(NT|US)?\\$\\s*(${N})`), (_, c, n) => `${number(n)}${c === 'US' ? '美元' : '元'}`)
    .replace(re(`(?<![\\dA-Za-z\\u4e00-\\u9fff])[-−](${N})`), '負$1')
    .replace(re(`(${N})\\s*%`), (_, n) => `百分之${number(n)}`)
    .replace(re(`(?<![第\\d.,A-Za-z])2(?=\\s*[${COUNT}])`), '兩')
    .replace(re(N), number);
}

const SIGNS: Record<string, string> = { '&': '和', '＆': '和', '+': '加', '＋': '加', '=': '等於', '＝': '等於', '×': '乘', '÷': '除以', '℃': '度', '→': '，', '—': '，', '…': '，', '（': '，', '）': '，', '(': '，', ')': '，', ',': '，', '\n': '。', '?': '？', '!': '！', ';': '；', ':': '：' };
/** 只留下文字、數字與會影響停頓的標點 */
const clean = (s: string) => spokenNumbers(s).replace(/[「」『』《》〈〉“”‘"]/g, '').replace(/°C?/g, '度').replace(/[&＆+＋=＝×÷℃→—…（）(),\n?!;:]/g, (c) => SIGNS[c]).replace(/\.(?=\s|$)/g, '。').replace(/[^\p{L}\p{N}，、。！？；：'’.\- ]/gu, ' ').replace(/(?<=\p{Script=Han}) +(?=\p{Script=Han})/gu, '');
const TONES: Record<string, string> = { 'ˊ': '2', 'ˇ': '3', 'ˋ': '4', '˙': '5' };
/** 模型的注音寫在字的後面，用數字表示聲調，例如「長[:ㄓㄤ3]」 */
const marked = (word: string, zhuyin: string) => { const L = zhuyin.split(' '); return [...word].map((c, i) => `${c}[:${/[ˊˇˋ˙]$/.test(L[i]) ? L[i].slice(0, -1) + TONES[L[i].at(-1)!] : `${L[i]}1`}]`).join(''); };

export interface Part { text: string; /** 唸完後的停頓（毫秒） */ pause: number }
/** 一個中文字、一個英文字或一個標點；字後面的注音要跟著字 */
const unitsOf = (s: string) => s.match(/[A-Za-z][A-Za-z'’.\-]*|[\s\S](?:\[:[^\]]+\])?/gu) ?? [];
const voiced = (u: string) => /[\p{L}\p{N}]/u.test(u);
const PAUSE: Record<string, number> = { '。': 380, '！': 380, '？': 380, '；': 300, '：': 220, '，': 130, '、': 80 };
/** 句子太長時這個模型容易變成雜訊，所以遇到句尾，或唸了 8 個字後的逗號就切開 */
export function partsOf(narration: string, readings: Reading[] = []): Part[] {
  const text = applyReadings(narration, readings).map((x) => (x.zhuyin ? marked(x.text, x.zhuyin) : clean(x.text))).join(''), out: Part[] = [];
  let now = '', n = 0;
  const cut = (pause: number) => { if (n) out.push({ text: now.trim(), pause }); now = ''; n = 0; };
  for (const u of unitsOf(text)) {
    if (voiced(u)) { if (n >= 40) cut(0); now += u; n++; continue; }
    const p = PAUSE[u];
    if (p && (!n || PAUSE[now.at(-1)!])) { if (!n && out.length) out.at(-1)!.pause = Math.max(out.at(-1)!.pause, p); continue; } // 連續的標點只算一個
    now += u;
    if (p && (p >= 200 ? n >= 3 : n >= 8 && u === '，')) cut(p);
  }
  cut(0);
  if (out.length) out.at(-1)!.pause = 0;
  return out;
}
/** 重做多次仍失敗時，從中間切開再試；太短就不能再切 */
export function halve(p: Part): Part[] | null {
  const L = unitsOf(p.text); if (L.filter(voiced).length < 10) return null;
  const m = Math.ceil(L.length / 2); return [{ text: L.slice(0, m).join('').trim(), pause: 0 }, { text: L.slice(m).join('').trim(), pause: p.pause }];
}
/** 這段至少與最多有幾個音節，用來判斷漏字或拖太長 */
export const syllables = (s: string): [number, number] => { const t = s.replace(/\[:[^\]]+\]/g, ''), han = t.match(/\p{Script=Han}/gu)?.length ?? 0, other = t.match(/[A-Za-z\d]/g)?.length ?? 0; return [han + other * 0.25, han + other]; };
