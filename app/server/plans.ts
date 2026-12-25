// 分鏡設計：把文稿切成分鏡，並為每個分鏡選擇呈現方式。結果都先給人看，採用後仍是待審核
import { CHARTS, isLayout, LAYOUTS, layoutName, pageProblem, screenText } from '../shared/page.ts';
import { charCount, estimateMs, MAX_OVERLAY, needsPlan, numbersIn, PROJECT_TYPES } from '../shared/rules.ts';
import type { Advice, JobInput, Layout, PageText, PlanProposal, Project, Shot, SplitShot } from '../shared/types.ts';
import { cells, itemOf } from '../stage/page.js';
import { AppError } from './files.ts';
import { context, DATA_NOTE, type Plan, Rejected, scriptOf } from './jobs.ts';

const str = { type: 'string' }, int = { type: 'integer' }, arr = (items: object) => ({ type: 'array', items }), one = (L: string[]) => ({ type: 'string', enum: L });
const obj = (properties: Record<string, object>) => ({ type: 'object', properties, required: Object.keys(properties), additionalProperties: false });
const KEYS = Object.keys(LAYOUTS) as Layout[], CHART = Object.keys(CHARTS);

const RULES = `每個分鏡就是一頁簡報：只講一件事。先看旁白、說明與素材在講什麼，再選最容易看懂的版面。
版面（layout）：
${KEYS.map((k) => `- ${k}：${LAYOUTS[k].name}。${LAYOUTS[k].use}`).join('\n')}
選擇原則：
- 有兩筆以上可比較的數字用 chart；多個項目有多個欄位可比較用 table；有先後順序用 steps；並列的重點用 list；只有一句重點或一個關鍵數字用 title。
- 要看過程、原理或因果才用 animation；要一邊列重點一邊示範用 text_animation。能用文字、表格或圖表講清楚的，不要做成動畫。
- 要看實物或截圖用 image；要看實際系統操作用 screen。這兩種由使用者提供檔案。
- 依內容選擇，不要整部片都用同一種版面，也不要為了變化而硬換。
欄位：
- summary：主題，這一頁要講的一件事，20 字內，會當作標題。
- lines：畫面文字，一行一項，不加編號或項目符號，不要照抄旁白整句。每一格最多 ${MAX_OVERLAY} 字：
  - title：第一行是重點大字，最多再加 2 行補充。
  - list、steps：每行「重點」或「重點 | 補充」，list 2～6 項、steps 2～6 步。
  - text_animation：左側的文字，2～5 項，格式同 list。
  - table：第一行是欄名，其後每行一列，用 | 分欄；最多 5 欄、8 列。
  - chart：每行「名稱 | 數值」，數值只寫一個數字加單位；多組數值時第一行寫欄名，例如「年份 | 甲 | 乙」。至少 2 筆，單位要一致。
  - image：需要說明時才寫，最多 5 項；不需要就給空陣列。
  - animation：畫面上需要的關鍵詞，最多 3 項；不需要就給空陣列。
  - screen：一律空陣列。
- chart：圖表種類。${CHART.map((k) => `${k}＝${CHARTS[k as 'bar']}`).join('、')}。不是圖表時填 bar。
- why：一句話說明為什麼選這個版面，30 字內。
- idea：animation 與 text_animation 必填，具體寫出動畫要畫什麼、怎麼變化、先後順序；image 與 screen 寫需要什麼樣的圖片或錄影；其餘給空字串。
- lack：還缺哪些資料才能做得更好，例如缺少可比較的數字；沒有就給空字串。不可自己編造數字來補。
- other：另一個也適合的版面與它的 lines；沒有就把 layout 填 none、lines 給空陣列。
- file：說明中有指定、而且在「專案素材」清單裡的檔名；沒有就給空字串。
- characters：需要角色時才放，表情只能用清單中的。
數字一律照旁白、說明或求證資料的寫法，不可加入其中沒有的數字，也不可自行換算。使用繁體中文（台灣用語）。`;
const pageShape = { summary: str, layout: one(KEYS), chart: one(CHART), lines: arr(str), why: str, idea: str, lack: str, other: obj({ layout: one([...KEYS, 'none']), chart: one(CHART), lines: arr(str) }), file: str, characters: arr(obj({ name: str, expression: str })) };
const facts = (p: Project) => `專案素材：${p.assets.map((a) => a.name).join('、') || '（沒有）'}\n${p.type === '系統操作教學片' ? '這是系統操作教學片，旁白在講實際操作時優先用 screen。\n' : ''}`;

const said = (v: unknown, max: number) => (typeof v === 'string' ? v.replace(/\s+/g, ' ').trim().slice(0, max) : '');
/** 檢查一個分鏡的設計；known 是可以使用的數字，who 用在錯誤訊息 */
function readPage(p: Project, x: any, known: string[], who: string): Omit<PlanProposal, 'id'> {
  const summary = said(x.summary, 200); if (!summary) throw new Rejected(`${who} 的主題不可空白`);
  const page = (y: any): PageText => ({ layout: y.layout, chart: CHART.includes(y.chart) ? y.chart : 'bar', lines: y.layout === 'screen' ? [] : y.lines.map((t: string) => t.replace(/\s*\n\s*/g, ' ').trim()).filter(Boolean) });
  if (!isLayout(x.layout)) throw new Rejected(`${who} 的版面不正確`);
  const characters = x.characters.map((c: any) => {
    const y = p.snapshot.characters.find((z) => z.name === c.name);
    if (!y?.expressions.some((e) => e.name === c.expression)) throw new Rejected(`${who} 使用了清單外的角色或表情：${c.name}（${c.expression}）`);
    return { characterId: y.id, expression: c.expression };
  });
  const problem = (y: PageText): string => {
    const shown = { layout: y.layout, chart: y.chart, summary, overlayText: y.lines }, made = numbersIn([summary, ...screenText(shown)].join('\n')).filter((n) => !known.includes(n));
    if (made.length) return `畫面文字出現旁白、說明與求證資料中沒有的數字：${made.join('、')}`;
    if (y.lines.length > 12) return '畫面文字太多';
    const long = y.lines.flatMap((l) => (y.layout === 'list' || y.layout === 'steps' ? itemOf(l) : cells(l))).find((t) => charCount(t) > MAX_OVERLAY);
    return long ? `「${long}」超過 ${MAX_OVERLAY} 字` : pageProblem(shown, characters.length);
  };
  const now = page(x), bad = problem(now), idea = said(x.idea, 600); if (bad) throw new Rejected(`${who}（${layoutName(now.layout)}）：${bad}`);
  if (!idea && (now.layout === 'animation' || now.layout === 'text_animation')) throw new Rejected(`${who} 沒有寫 idea，說明動畫要畫什麼`);
  // 備選只是參考，不合規則就不提供
  let other: Advice['other'] = null; if (isLayout(x.other?.layout) && x.other.layout !== now.layout) { const o = page(x.other); if (!problem(o)) other = o; }
  const file = p.assets.some((a) => a.name === x.file) ? x.file : '';
  return { summary, layout: now.layout, chart: now.chart, overlayText: now.lines, advice: { why: said(x.why, 200), idea, lack: said(x.lack, 300), other }, file, characters };
}

/* ---------- 設計指定的分鏡 ---------- */
export function planShots(p: Project, input: Extract<JobInput, { kind: 'plan' }>): Plan {
  const L = (input.ids.length ? input.ids.map((id) => p.shots.find((s) => s.id === id) ?? (() => { throw new AppError(`找不到分鏡 ${id}`, 404); })()) : p.shots.filter(needsPlan)).slice(0, 40);
  if (!L.length) throw new AppError('沒有需要設計的分鏡');
  const empty = L.filter((s) => !s.narration.trim() && !s.summary.trim() && !s.note.trim()); if (empty.length) throw new AppError(`${empty.map((s) => s.id).join('、')} 還沒有旁白、主題或說明，AI 沒有依據可以設計`, 409);
  const now = (s: Shot) => ({ id: s.id, 秒數: estimateMs(s.narration) / 1000, 主題: s.summary, 說明與素材: s.note, 目前版面: layoutName(s.layout), 畫面文字: s.overlayText, 已確認的說法: s.sources.map((x) => x.claim) });
  return {
    system: `你是教學影片的分鏡設計師，為每個分鏡選擇呈現方式並整理畫面內容。不可改動旁白。\n${RULES}\n${DATA_NOTE}`,
    prompt: `${context(p)}\n${facts(p)}\n請設計這些分鏡：${L.map((s) => s.id).join('、')}。只回傳這些編號，每個一筆。使用者已填的主題與說明是他想要的內容，要優先依照；說明裡指定版面或動作時照著做。\n${input.note.trim() ? `額外要求：${input.note.trim()}\n` : ''}${L.filter((s) => s.storyboardStatus === 'needs_changes').map((s) => `${s.id} 需要修改的原因：${s.reason}`).join('\n')}\n\n資料：\n完整講稿：\n${scriptOf(p)}\n\n要設計的分鏡：\n${JSON.stringify(L.map(now))}\n其他分鏡的版面：${p.shots.filter((s) => !L.includes(s) && s.layout !== 'auto').map((s) => `${s.id} ${layoutName(s.layout)}`).join('、') || '（還沒決定）'}`,
    schema: obj({ shots: arr(obj({ id: one(L.map((s) => s.id)), ...pageShape })) }),
    read(d) {
      const seen = new Set<string>();
      const plans = d.shots.map((x: any): PlanProposal => {
        const s = L.find((y) => y.id === x.id); if (!s || seen.has(x.id)) throw new Rejected(`編號 ${x.id} 不在這次的範圍內或重複`);
        seen.add(x.id);
        return { id: s.id, ...readPage(p, x, numbersIn([s.narration, s.summary, s.note, ...s.overlayText, ...s.sources.flatMap((y) => [y.claim, y.quote, y.calc])].join('\n')), s.id) };
      });
      const lack = L.filter((s) => !seen.has(s.id)); if (lack.length) throw new Rejected(`缺少分鏡 ${lack.map((s) => s.id).join('、')}`);
      return { kind: 'plan', plans };
    },
  };
}

/* ---------- 文稿切成分鏡 ---------- */
export const MAX_SCRIPT = 12000;
/** 一次交給 AI 的字數；太長會超過回覆上限，因此分段處理再接起來 */
const PART = 1200;
export interface Line { text: string; /** 在原文的第幾行；同一行的句子接在一起時不加空格 */ row: number }
/** 把文稿拆成有編號的句子。AI 只回傳編號，旁白由這裡照原文組合，因此不會被改寫 */
export function sentencesOf(raw: string): Line[] {
  return raw.split(/\r?\n/).flatMap((l, row) => {
    const t = l.trim(); if (!t) return [];
    if (/[|｜\t]/.test(t)) return [{ text: t, row }];
    return (t.match(/[^。！？!?]+[。！？!?]*[」』”"）)]*/g) ?? [t]).flatMap((s) => {
      if (charCount(s) <= 60) return [s];
      const out: string[] = []; for (const c of s.match(/[^，；,;]+[，；,;]*/g) ?? [s]) if (out.length && charCount(out.at(-1)! + c) <= 40) out[out.length - 1] += c; else out.push(c);
      return out;
    }).map((s) => ({ text: s.trim(), row })).filter((x) => x.text);
  });
}
/** 唸出來的文字不含標題記號與項目符號 */
const spoken = (s: string) => s.replace(/^(?:#{1,6}\s+|[-*•・●■]\s+|\d{1,2}[.、)）]\s*(?=\D))/, '').replace(/\*\*/g, '').trim();
const joined = (L: Line[]) => L.reduce((a, x, i) => { const t = i && x.row === L[i - 1].row ? x.text : spoken(x.text); return a + (/[A-Za-z0-9,.]$/.test(a) && /^[A-Za-z0-9]/.test(t) ? ' ' : '') + t; }, '');
/** 依段落分批；同一段盡量不拆開 */
export function partsFor(L: Line[]): [number, number][] {
  const out: [number, number][] = []; let from = 0, n = 0;
  L.forEach((x, i) => { const c = [...x.text].length; if (i > from && n + c > PART && (x.row !== L[i - 1].row || n > PART * 1.5)) { out.push([from, i]); from = i; n = 0; } n += c; });
  if (L.length) out.push([from, L.length]);
  return out;
}

type Split = { chapters: { name: string; shots: SplitShot[] }[]; skipped: string[]; notes: string[] };
export function splitScript(p: Project, input: Extract<JobInput, { kind: 'split' }>): Plan {
  if (p.finalized) throw new AppError('講稿已定稿，請先解除定稿', 409);
  const raw = String(input.text ?? ''); if (!raw.trim()) throw new AppError('請先貼上文稿');
  if (raw.length > MAX_SCRIPT) throw new AppError(`文稿太長，一次最多 ${MAX_SCRIPT} 字。請分次貼上，後面的部分選「加在最後」`);
  const S = sentencesOf(raw), parts = partsFor(S), all: Split = { chapters: [], skipped: [], notes: [] }, frame = p.shots.length && !p.shots.some((s) => s.narration.trim()) ? p.shots : [];
  const plan = (k: number): Plan => {
    const [from, to] = parts[k], num = (i: number) => i + 1, last = all.chapters.at(-1);
    return {
      step: parts.length > 1 ? `第 ${k + 1}／${parts.length} 部分` : '',
      system: `你是教學影片的分鏡設計師。把使用者寫好的文稿依序切成分鏡，並為每個分鏡選擇呈現方式。
文稿已拆成有編號的句子，你只用編號指定每個分鏡的範圍，不能改寫、刪減或調換順序。
切分規則：
- 一個分鏡只講一件事；話題、比較對象或畫面需要改變時就換下一個分鏡。
- 一個分鏡約 15～50 字（4～11 秒）。同一件事的多個並列項目、步驟或比較放在同一個分鏡，可以長到 90 字，才能用列表、步驟、表格或圖表呈現。
- 開場、結論與轉折各自成為一個分鏡。
- 依內容分章節，章節名稱 12 字內；文稿有標題時優先用原本的標題。
每個分鏡：
- from、to：這個分鏡的第一句與最後一句編號。
- cues：from～to 之中，或緊接在旁邊、屬於這個分鏡但不該唸出來的句子編號，例如畫面指示、表格、數據清單、圖片檔名。這些會放進「說明與素材」。沒有就給空陣列。
- skip（整份一個清單）：不唸也不屬於任何分鏡的句子編號，例如標題、章節名稱、日期、作者。一般內容不可放進 skip。
每一句都必須剛好出現一次：在某個分鏡的 from～to、cues，或 skip。
${RULES}
notes：切分時最需要使用者確認的地方，一到兩句；沒有就給空字串。使用者看不到句子編號，要用內容說明是哪一段。
${DATA_NOTE}`,
      prompt: `${context(p)}\n${facts(p)}慣用的章節：${PROJECT_TYPES[p.type].structure.join('、')}（只供參考，依文稿內容決定）\n${frame.length ? `套用的範本結構（盡量沿用章節與版面）：${p.chapters.map((c) => `${c.name}：${frame.filter((s) => s.chapterId === c.id).map((s) => `${s.summary || '未命名'}（${layoutName(s.layout)}）`).join('、')}`).join('；')}\n` : ''}${input.note.trim() ? `額外要求：${input.note.trim()}\n` : ''}${k ? `\n這是文稿的第 ${k + 1} 部分。前面已經切好；上一章是「${last!.name}」，仍在講同一章時沿用相同的章節名稱。上一個分鏡：${last!.shots.at(-1)!.summary}（${layoutName(last!.shots.at(-1)!.layout)}）。\n` : ''}\n請切分第 ${num(from)}～${to} 句，只能使用這些編號。\n\n資料：\n${S.slice(from, to).map((x, i) => `${i && x.row !== S[from + i - 1].row ? '\n' : ''}[${num(from + i)}] ${x.text}`).join('\n')}${k + 1 < parts.length ? `\n\n（後面還有內容，不在這次範圍：${S.slice(to, to + 3).map((x) => x.text).join('').slice(0, 120)}…）` : ''}`,
      schema: obj({ chapters: arr(obj({ name: str, shots: arr(obj({ from: int, to: int, cues: arr(int), ...pageShape })) })), skip: arr(int), notes: str }),
      read(d) {
        const used = new Map<number, string>(), take = (n: number, who: string) => { if (!Number.isInteger(n) || n <= from || n > to) throw new Rejected(`第 ${n} 句不在這次的範圍內`); if (used.has(n)) throw new Rejected(`第 ${n} 句重複出現在${used.get(n)}與${who}`); used.set(n, who); };
        for (const n of new Set<number>(d.skip)) take(n, ' skip ');
        const shots = d.chapters.flatMap((c: any) => c.shots); if (!shots.length) throw new Rejected('沒有任何分鏡');
        shots.forEach((x: any, i: number) => { for (const n of new Set<number>(x.cues)) if (used.get(n) !== ' skip ') take(n, `第 ${i + 1} 個分鏡`); });
        const cued = new Set(used.keys()); let at = from;
        const chapters = d.chapters.map((c: any) => ({
          name: said(c.name, 60) || '未命名章節',
          shots: c.shots.map((x: any): SplitShot => {
            const i = shots.indexOf(x), who = `第 ${i + 1} 個分鏡（第 ${x.from}～${x.to} 句）`; if (x.from <= at || x.to < x.from) throw new Rejected(`${who}的順序不正確，要依原文順序且不可重疊`);
            const own: Line[] = []; for (let n = x.from; n <= x.to; n++) if (!cued.has(n)) { take(n, who); own.push(S[n - 1]); } at = x.to;
            const narration = joined(own); if (!narration) throw new Rejected(`${who}沒有旁白；只有素材的句子請放進相鄰分鏡的 cues`);
            if (own.length > 1 && charCount(narration) > 110) throw new Rejected(`${who}有 ${charCount(narration)} 字，太長，請再拆開`);
            const note = [...new Set<number>(x.cues)].filter((n) => used.get(n) !== ' skip ').sort((a, b) => a - b).map((n) => S[n - 1].text).join('\n');
            return { narration, note, ...readPage(p, x, numbersIn(`${narration}\n${note}`), who) };
          }),
        })).filter((c: any) => c.shots.length);
        const lost: number[] = []; for (let n = from + 1; n <= to; n++) if (!used.has(n)) lost.push(n);
        if (lost.length) throw new Rejected(`第 ${lost.slice(0, 20).join('、')} 句沒有安排到任何分鏡或 skip`);
        for (const c of chapters) { const end = all.chapters.at(-1); if (end?.name === c.name) end!.shots.push(...c.shots); else all.chapters.push(c); }
        for (let n = from + 1; n <= to; n++) if (used.get(n) === ' skip ') all.skipped.push(S[n - 1].text);
        const say = said(d.notes, 400); if (say) all.notes.push(say);
        return { kind: 'split', replace: input.replace === true, chapters: all.chapters, skipped: all.skipped, notes: all.notes.join('\n') };
      },
      ...(k + 1 < parts.length && { next: () => plan(k + 1) }),
    };
  };
  return plan(0);
}
