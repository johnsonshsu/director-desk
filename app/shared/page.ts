// 版面：分鏡就是一頁簡報。這裡決定每個版面怎麼製作、需要什麼內容，以及第 1 版專案的升級。前後端共用
import { beatsOf, cells, drawPage, itemOf, numberOf, type PageView } from '../stage/page.js';
import type { ChartKind, Layout, Motion, PageText, Shot, VisualType } from './types.ts';

export const LAYOUTS: Record<Layout, { name: string; use: string }> = {
  title: { name: '重點大字', use: '開場、結論、一句話或一個關鍵數字' },
  list: { name: '文字列表', use: '沒有動作可演的清單、注意事項' },
  text_animation: { name: '文字加動畫', use: '一邊講重點，一邊示範' },
  animation: { name: '純動畫', use: '原理、過程、因果、規則、關係、比喻' },
  table: { name: '表格', use: '規格或方案比較' },
  chart: { name: '圖表', use: '趨勢、比例、排名' },
  steps: { name: '步驟流程', use: '要照著做的檢查順序' },
  image: { name: '圖片加說明', use: '實物、截圖' },
  screen: { name: '螢幕錄影', use: '實際的系統操作' },
};
export const CHARTS: Record<ChartKind, string> = { bar: '長條圖（比較、排名）', line: '折線圖（趨勢）', pie: '圓餅圖（比例）' };
export const isLayout = (v: unknown): v is Layout => typeof v === 'string' && v in LAYOUTS;
export const layoutName = (l: Layout | 'auto') => (l === 'auto' ? '還沒決定版面' : LAYOUTS[l].name);
export const visualOf = (l: Layout | 'auto'): VisualType => (l === 'image' ? 'image' : l === 'screen' ? 'screen_recording' : 'animation');
type Look = Pick<Shot, 'layout'>;
/** 由導演台直接排版，不需要製作 */
export const isPage = (s: Look) => ['title', 'list', 'table', 'chart', 'steps'].includes(s.layout);
/** 需要 AI 撰寫動畫 */
export const isDrawn = (s: Look) => s.layout === 'animation' || s.layout === 'text_animation';
/** 畫面上只有文字：重點大字、列表與步驟。表格與圖表是呈現資料，不算 */
export const isWordy = (s: Look) => ['title', 'list', 'steps'].includes(s.layout);
/** 整部片可以有幾個只用文字的分鏡；開頭與結尾的重點大字另計 */
export const wordyLimit = (n: number) => Math.max(1, Math.floor(n / 4));
/** 找出文字用得太多的分鏡（回傳位置）：超過上限，或接連出現。keep 是使用者指定要用文字的分鏡 */
export function tooWordy(L: Look[], keep: (i: number) => boolean = () => false): number[] {
  const free = (i: number) => keep(i) || (L[i].layout === 'title' && (i === 0 || i === L.length - 1)), text = L.map((s, i) => isWordy(s) && !free(i)), max = wordyLimit(L.length), out: number[] = []; let n = 0, last = -2;
  text.forEach((x, i) => { if (!x) return; if (n < max && last !== i - 1) { n++; last = i; } else out.push(i); });
  return out;
}
/** 主題會不會顯示在畫面上 */
const titled = (s: Pick<Shot, 'layout' | 'overlayText'>) => (s.layout === 'title' || s.layout === 'image' ? s.layout === 'image' && s.overlayText.length > 0 || s.layout === 'title' && !s.overlayText.length : isPage(s) || s.layout === 'text_animation');
/** 觀眾在畫面上看得到的文字；用來檢查數字與字體 */
export const screenText = (s: Pick<Shot, 'layout' | 'overlayText' | 'summary'>): string[] => (s.layout === 'screen' ? [] : [...(titled(s) ? [s.summary] : []), ...s.overlayText.flatMap((l) => (['animation', 'auto'].includes(s.layout) ? [l] : cells(l)))].filter(Boolean));

/** 要由導演台排版的內容；純動畫、螢幕錄影與沒有說明的圖片回傳 null */
export function pageOf(s: Pick<Shot, 'layout' | 'chart' | 'summary' | 'overlayText'>): PageView | null {
  if (!isPage(s) && s.layout !== 'text_animation' && !(s.layout === 'image' && s.overlayText.length)) return null;
  return { layout: s.layout as Layout, chart: s.chart, title: s.summary, lines: s.overlayText };
}
const PLAIN = { main: '#777777', light: '#dddddd', deep: '#333333', paper: '#ffffff', accent: '#999999', ink: '#111111', good: '#339966', bad: '#993333' };
/** 版面還不能用的原因；空字串表示可以。castCount 是畫面上的角色數量 */
export function pageProblem(s: Pick<Shot, 'layout' | 'chart' | 'summary' | 'overlayText'>, castCount = 0): string {
  const v = pageOf(s); let why = '';
  if (v) drawPage({ ...v, cast: Array(castCount).fill({ name: '', expression: '' }) }, 1e9, { palette: PLAIN, fonts: { title: '', body: '', number: '' }, warn: (m) => { why ||= m; } });
  return why;
}

/** 每一項出現的時間：對應到旁白提到它的時候，旁白沒提到的平均分配 */
export function beatTimes(page: Pick<PageView, 'layout' | 'lines'>, narration: string, times: number[], lead: number, dur: number): number[] {
  const L = beatsOf(page), out: (number | null)[] = []; let from = 0;
  for (const raw of L) {
    const s = raw.replace(/[\s，。、：；！？「」（）()]/g, ''); let hit = -1, n = 0;
    for (n = s.length; n >= 2 && hit < 0; n--) for (let i = 0; i + n <= s.length && hit < 0; i++) hit = narration.indexOf(s.slice(i, i + n), from);
    if (hit >= 0) from = hit + n + 1;
    out.push(hit >= 0 ? lead + times[hit] - 150 : null);
  }
  const last = Math.max(300, dur - 1200), first = Math.min(500, last);
  // 旁白都沒提到時，在前六成的時間內依序出現
  if (out.every((x) => x === null)) return L.map((_, i) => Math.round(first + ((Math.max(first, Math.min(last, dur * 0.6)) - first) * i) / Math.max(1, L.length - 1)));
  for (let i = 0; i < L.length; i++) if (out[i] === null) {
    let j = i; while (j < L.length && out[j] === null) j++;
    const a = i ? out[i - 1]! : first - 600, b = j < L.length ? out[j]! : Math.min(last, a + 700 * (j - i + 1)), gap = (b - a) / (j - i + 1);
    for (let k = i; k < j; k++) out[k] = a + gap * (k - i + 1);
  }
  return (out as number[]).map((x) => Math.round(Math.max(0, Math.min(last, x))));
}

/* ---------- 換版面 ---------- */
const clean = (l: string) => l.trim().replace(/^(?:[-*•・●■]\s*|\(?\d{1,2}[.、)）]\s*|第[一二三四五六七八九十\d]+步[：:、]?\s*)/, '').replace(/^\||\|$/g, '').trim();
/** 從說明取出每一行；Markdown 表格的分隔線不算 */
const linesOf = (note: string) => note.split('\n').map(clean).filter((l) => l && !/^[\s|:：-]+$/.test(l));
const PAIR = /^(.+?)\s*[：:|｜\t ]\s*([約近]?\s*[+-]?\d[\d,.]*\s*\S*)$/;
const pairsOf = (L: string[]) => L.flatMap((l) => (/[|｜\t]/.test(l) ? [l] : l.split(/[、，；;,](?!\d{3})/))).map((l) => l.trim()).flatMap((l) => { if (/[|｜\t]/.test(l)) return [l.replace(/\s*[\t｜|]\s*/g, ' | ')]; const m = PAIR.exec(l); return m && numberOf(m[2]) ? [`${m[1].trim()} | ${m[2].trim()}`] : []; });
function guess(lines: string[]): ChartKind {
  const R = lines.map(cells).filter((r) => numberOf(r[1] ?? '')), n = R.map((r) => numberOf(r[1])!), sum = n.reduce((a, x) => a + x.v, 0);
  if (R.length > 1 && R.every((r) => r.length === 2) && n.every((x) => x.unit === '%') && Math.abs(sum - 100) < 1) return 'pie';
  return R.length > 2 && R.every((r) => /^(?:\d{4}\s*年?|\d{1,2}\s*[月日時點週季]|第.+[週月季年天]|Q[1-4])/.test(r[0])) ? 'line' : 'bar';
}
/** 換成另一個版面時要顯示的文字：先用 AI 準備的備選，再用目前的文字，最後從說明整理。說明不會被更動 */
export function convert(s: Pick<Shot, 'layout' | 'chart' | 'note' | 'overlayText' | 'advice'>, to: Layout): PageText {
  if (to === s.layout) return { layout: to, chart: s.chart, lines: s.overlayText };
  const o = s.advice?.other; if (o?.layout === to) return { ...o, lines: [...o.lines] };
  const grid = (l: string) => l === 'table' || l === 'chart', now = s.overlayText, note = linesOf(s.note); let lines: string[] = [];
  if (to === 'screen') return { layout: to, chart: s.chart, lines: [] };
  if (to === 'chart') { lines = pairsOf(grid(s.layout) ? now : note); if (!lines.length) lines = pairsOf(now); }
  else if (to === 'table') { lines = s.layout === 'chart' ? now : note.filter((l) => /[|｜\t]/.test(l)).map((l) => l.replace(/\s*[\t｜|]\s*/g, ' | ')); if (!lines.length) lines = (now.length ? now : note).map((l) => itemOf(l).filter(Boolean).join(' | ')); if (lines.length && s.layout !== 'table' && lines.every((l) => cells(l).length === 2) && numberOf(cells(lines[0])[1])) lines = ['項目 | 數值', ...lines]; }
  else if (grid(s.layout)) lines = (s.layout === 'table' ? now.slice(1) : now).map((l) => { const [a, ...r] = cells(l); return r.length ? `${a} | ${r.join('、')}` : a; });
  // 純動畫、圖片不一定要有文字，因此不主動從說明帶入
  else lines = now.length || to === 'animation' || to === 'image' ? now : note.map((l) => itemOf(l).filter(Boolean).join(' | '));
  if (to === 'title') lines = lines.slice(0, 3).map((l) => itemOf(l).filter(Boolean).join('　'));
  if (to === 'animation') lines = lines.map((l) => cells(l).join(' '));
  return { layout: to, chart: to === 'chart' ? guess(lines) : s.chart, lines: [...lines].slice(0, 12) };
}

/* ---------- 第 1 版專案的升級 ---------- */
/** 有填寫的動態細節 */
export const motionLines = (m: Motion): string[] => ([['主體', m.subject], ['從哪裡', m.from], ['到哪裡', m.to], ['如何動', m.how]] as const).filter(([, v]) => v?.trim()).map(([k, v]) => `${k}：${v.trim()}`);
const oldNote = (o: NonNullable<Shot['old']>) => [...motionLines(o.motion), ...(o.overlayText?.length ? [`螢幕文字：${o.overlayText.join('／')}`] : [])].join('\n');
/** 還沒改過的第 1 版分鏡。這時要用當時的方式計算內容，做好的動畫與修改單才會仍然相符 */
export const oldOf = (s: Shot) => (s.old && s.note === oldNote(s.old) && !s.advice?.idea && ['animation', 'auto', 'image', 'screen'].includes(s.layout) ? s.old : null);
type OldShot = Partial<Shot> & { motion?: Motion };
/** 把第 1 版的分鏡換成現在的格式：主要內容就是主題，動態細節併入說明。原本的內容仍保留在 old */
export function upgradeShot<T extends OldShot>(x: T): Omit<T, 'motion'> {
  if (x.layout) return x;
  const { motion = { subject: '', from: '', to: '', how: '' }, ...s } = x, clip = s.visualType === 'image' || s.visualType === 'screen_recording', text = s.overlayText ?? [];
  // 以前圖片與錄影的螢幕文字只是備註，不會出現在成片；移到說明，成片才不會改變
  const old = { motion, ...(clip && text.length > 0 && { overlayText: text }) }, blank = !s.summary?.trim() && !oldNote(old) && !text.length;
  return { ...s, note: oldNote(old), layout: s.visualType === 'image' ? 'image' : s.visualType === 'screen_recording' ? 'screen' : blank ? 'auto' : 'animation', chart: 'bar', overlayText: clip ? [] : text, advice: null, ...(!blank && { old }) };
}
