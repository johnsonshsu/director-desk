// 文稿的句子：切分鏡時旁白由句子照原文組合，預覽時可以把某一句改成不唸。前後端共用
import { charCount } from './rules.ts';
import type { Project } from './types.ts';

/** 文稿的字數上限 */
export const MAX_MANUSCRIPT = 50000;
/** 章節標題，例：# 起源 */
export const HEADING = /^#{1,6}\s+/;
/** 沒有儲存過文稿的專案，用目前的章節與旁白組成文稿 */
export const scriptText = (p: Pick<Project, 'chapters' | 'shots'>) => p.chapters.map((c) => ({ c, t: p.shots.filter((s) => s.chapterId === c.id && s.narration.trim()).map((s) => s.narration.trim()) })).filter((x) => x.t.length).map(({ c, t }) => [`# ${c.name}`, ...t].join('\n\n')).join('\n\n');
/** 接在已產生部分後面的新內容；前面改過時無法分辨，回傳空字串 */
export const addedPart = (text: string, used: string) => (used.trim() && text.startsWith(used.trimEnd()) ? text.slice(used.trimEnd().length).trim() : '');

export interface Line { text: string; /** 在原文的第幾行；同一行的句子接在一起時不加空格 */ row: number }
/** 唸出來的文字不含標題記號與項目符號 */
const spoken = (s: string) => s.replace(/^(?:#{1,6}\s+|[-*•・●■]\s+|\d{1,2}[.、)）]\s*(?=\D))/, '').replace(/\*\*/g, '').trim();
/** 照原文組成旁白 */
export const joined = (L: Line[]) => L.reduce((a, x, i) => { const t = i && x.row === L[i - 1].row ? x.text : spoken(x.text); return a + (/[A-Za-z0-9,.]$/.test(a) && /^[A-Za-z0-9]/.test(t) ? ' ' : '') + t; }, '');

const LONG = 14, NO = /^(?:[一二三四五六七八九十]+、|[（(][一二三四五六七八九十\d]+[)）]|第[一二三四五六七八九十\d]+[章節部]分?)\s*/;
/** 找出小標題（回傳位置）：自成一行、很短、沒有標點，後面接著內文。連續三行以上的短句比較像清單，不當成標題 */
export function headingsOf(L: Line[]): Set<number> {
  const out = new Set<number>(), alone = (i: number) => L[i - 1]?.row !== L[i].row && L[i + 1]?.row !== L[i].row;
  const short = L.map((x, i) => { const t = spoken(x.text).replace(NO, '').replace(/[：:]$/, ''); return alone(i) && !!t && charCount(t) <= LONG && !/[，。！？；、,!?;|｜\t：:]/.test(t) && !/^[-*•・●■（(\[]/.test(x.text.replace(NO, '')); });
  L.forEach((x, i) => { if (alone(i) && /^#{1,6}\s/.test(x.text)) { out.add(i); short[i] = false; } });
  for (let i = 0; i < L.length; i++) if (short[i]) { let j = i; while (short[j]) j++; if (j - i <= 2 && j < L.length && !out.has(j) && !/[|｜\t]/.test(L[j].text)) for (let k = i; k < j; k++) out.add(k); i = j; }
  return out;
}
