// 分鏡設計：把文稿切成分鏡，並為每個分鏡選擇呈現方式。結果都先給人看，採用後仍是待審核
import { CHARTS, isLayout, isWordy, LAYOUTS, layoutName, pageProblem, screenText, tooWordy, wordyLimit } from '../shared/page.ts';
import { headingsOf, joined, type Line } from '../shared/lines.ts';
import { charCount, estimateMs, MAX_OVERLAY, needsPlan, numbersIn, PROJECT_TYPES } from '../shared/rules.ts';
import type { Advice, Character, JobInput, Layout, PageText, PlanProposal, Project, Shot, SplitShot, Turn } from '../shared/types.ts';
import { cells, itemOf } from '../stage/page.js';
import { GESTURES, gestureOf } from '../stage/figure.js';
import { facesOf } from '../shared/voices.ts';
import { AppError } from './files.ts';
import { context, DATA_NOTE, type Plan, Rejected, scriptOf } from './jobs.ts';

const str = { type: 'string' }, int = { type: 'integer' }, arr = (items: object) => ({ type: 'array', items }), one = (L: string[]) => ({ type: 'string', enum: L });
const obj = (properties: Record<string, object>) => ({ type: 'object', properties, required: Object.keys(properties), additionalProperties: false });
const KEYS = Object.keys(LAYOUTS) as Layout[], CHART = Object.keys(CHARTS);

const RULES = `這是動畫解說影片，不是投影片：用動畫代替文字解說。每個分鏡只講一件事，先想「這件事能不能演出來」，能演就用動畫。
版面（layout）：
${KEYS.map((k) => `- ${k}：${LAYOUTS[k].name}。${LAYOUTS[k].use}`).join('\n')}
選擇原則：
- 預設用 animation。流程、規則、角色與分工、關係、傳遞、因果、變化、延遲、比喻、情境、歷史經過都能演，不可只把名詞或重點列成文字。
- 旁白列出好幾個項目，不代表要用 list。先想這些項目之間發生什麼事：例如「三個部門的分工」，演一份文件依序送過三個部門，各自做一件事；「每回合先抽牌再出牌」，直接演一個回合。
- 一邊示範、一邊需要留住 2～5 個關鍵詞時用 text_animation。
- 有兩筆以上可比較的數字用 chart；多個項目有多個欄位可比較用 table。
- title、list、steps 是只有文字的版面，只在沒有動作可演時才用。整部片合計不超過四分之一，也不可接連出現。title 適合開場的一句話與結尾的結論；steps 只用在觀眾要照著做的檢查清單。
- image 只在需要看實物或截圖，而且「專案素材」有那個圖片檔，或文稿明確指定要放照片、截圖時才用；沒有圖片就用動畫畫出來。screen 只用在實際的系統操作。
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
- idea：animation、text_animation、title、list、steps 都必填，具體寫出動畫要畫什麼物件、怎麼移動或變化、先後順序，要對得上旁白；title、list、steps 寫的是「如果改用動畫要怎麼演」。image 與 screen 寫需要什麼樣的圖片或錄影；table、chart 給空字串。
- lack：還缺哪些資料才能做得更好，例如缺少可比較的數字；沒有就給空字串。不可自己編造數字來補。
- other：另一個也適合的版面與它的 lines；沒有就把 layout 填 none、lines 給空陣列。
- file：說明中有指定、而且在「專案素材」清單裡的檔名；沒有就給空字串。
- characters：需要角色時才放，名稱要和清單完全相同（例如「3D 小波」不可簡寫成「小波」），表情只能用清單中的。旁白會用第一個角色的聲音唸出來，所以說話的角色要放第一個。gesture 是手勢：角色本來就會眨眼、跟著旁白動嘴並依表情做手勢，一般填「自動」；開場打招呼用「揮手」，要觀眾看旁邊的內容用「指向畫面」，提出注意事項用「舉手提醒」。
數字一律照旁白、說明或求證資料的寫法，不可加入其中沒有的數字，也不可自行換算。使用繁體中文（台灣用語）。`;
/** AI 只能從專案選用的角色與表情中挑選；沒有角色時不放 */
const castShape = (p: Project) => { const L = p.noCharacters ? [] : p.snapshot.characters; return { ...arr(obj({ name: L.length ? one([...new Set(L.map((c) => c.name))]) : str, expression: L.length ? one([...new Set(L.flatMap((c) => facesOf(c).map((e) => e.name)))]) : str, gesture: one(['自動', ...Object.values(GESTURES)]), ...(posesIn(p).length && { pose: one(['不指定', ...posesIn(p)]), turns: { ...arr(obj({ word: str, pose: one(posesIn(p)) })), maxItems: 3 } }) })), maxItems: L.length }; };
const posesIn = (p: Project): string[] => (p.noCharacters ? [] : [...new Set(p.snapshot.characters.flatMap((c) => (c.poses ?? []).map((e) => e.name)))]);
/** 角色有姿勢時才加的說明 */
const poseRules = (p: Project) => (posesIn(p).length ? `
角色的姿勢（characters 裡的 pose 與 turns）：有列出「可用姿勢」的角色，每次出場都要依「適用時機」挑一個最符合這段旁白的 pose，只能用那個角色自己的姿勢；沒有列出姿勢的角色填「不指定」。相鄰的分鏡內容不同時，盡量換不同的姿勢。
- turns：旁白中途內容轉換、適合換另一個姿勢時才填，最多 3 次；word 從這個分鏡的旁白逐字複製 2～8 個字，說到那裡就換成 pose。一般 1～2 句的分鏡不需要換，給空陣列。` : '');
const pageShape = (p: Project) => ({ summary: str, layout: one(KEYS), chart: one(CHART), lines: arr(str), why: str, idea: str, lack: str, other: obj({ layout: one([...KEYS, 'none']), chart: one(CHART), lines: arr(str) }), file: str, characters: castShape(p) });
const facts = (p: Project) => `專案素材：${p.assets.map((a) => a.name).join('、') || '（沒有）'}\n${p.type === '系統操作教學片' ? '這是系統操作教學片，旁白在講實際操作時優先用 screen。\n' : ''}`;

const said = (v: unknown, max: number) => (typeof v === 'string' ? v.replace(/\s+/g, ' ').trim().slice(0, max) : '');
type Page = Omit<PlanProposal, 'id'>;
/** 使用者明確要求用文字呈現 */
const wantsText = (s: string) => /(?:不要|不用|少用|別用)動畫/.test(s) || (/文字|列表|條列|清單|大字/.test(s) && !/不要|不用|少|別|避免|代替/.test(s));
/** 改用動畫呈現，原本的版面留作備選 */
const drawn = <T extends Page>(x: T, why: string, idea = x.advice.idea): T => ({ ...x, layout: 'animation', chart: 'bar', overlayText: x.overlayText.length > 3 ? [] : x.overlayText.map((l) => itemOf(l)[0]).filter(Boolean), advice: { ...x.advice, why, idea: idea || `依旁白的內容，用動畫演出「${x.summary}」`, other: { layout: x.layout, chart: x.chart, lines: x.overlayText } } });
const INSTEAD = (x: Page) => `用動畫代替文字解說（原本建議${layoutName(x.layout)}）`;
/** 找出 AI 指的是哪個角色。有些模型會把「3D 小波」簡寫成「小波」，或寫成角色的身分；只有一個符合時才採用 */
export function castOf(p: Pick<Project, 'snapshot'>, name: unknown) {
  const L = p.snapshot.characters, bare = (s: string) => s.replace(/[（(].*?[）)]|\s/g, '').replace(/^[23]D/i, '').toLowerCase(), t = typeof name === 'string' ? bare(name) : '';
  const only = (f: (c: Character) => boolean) => { const M = L.filter(f); return M.length === 1 ? M[0] : undefined; };
  return L.find((c) => c.name === name) ?? (t ? only((c) => c.name.replace(/\s/g, '') === (name as string).replace(/\s/g, '')) ?? only((c) => bare(c.name) === t) ?? only((c) => { const n = bare(c.name); return n.length > 1 && t.length > 1 && (n.includes(t) || t.includes(n)); }) ?? only((c) => bare(c.role) === t) : undefined);
}
/** 檢查一個分鏡的設計；known 是可以使用的數字，who 用在錯誤訊息，hint 是使用者寫的內容，has 表示已經選好圖片或錄影 */
function readPage(p: Project, x: any, known: string[], who: string, hint: string, narration: string, has = false): Page {
  const summary = said(x.summary, 200); if (!summary) throw new Rejected(`${who} 的主題不可空白`);
  const page = (y: any): PageText => ({ layout: y.layout, chart: CHART.includes(y.chart) ? y.chart : 'bar', lines: y.layout === 'screen' ? [] : y.lines.map((t: string) => t.replace(/\s*\n\s*/g, ' ').trim()).filter(Boolean) });
  if (!isLayout(x.layout)) throw new Rejected(`${who} 的版面不正確`);
  // 角色或表情寫錯不值得整份重做：角色認不出來就不放，表情不在清單時用「平常」；採用後都可以在分鏡更改
  const characters: Page['characters'] = [];
  for (const c of p.noCharacters ? [] : x.characters) {
    const y = castOf(p, c.name); if (!y || characters.some((z) => z.characterId === y.id)) continue;
    const E = facesOf(y).map((e) => e.name), gesture = gestureOf(c.gesture), P = (y.poses ?? []).map((e) => e.name), pose = P.includes(c.pose) ? c.pose as string : '';
    // 找不到的詞、別的角色的姿勢就不換；太接近開頭或互相太近的由播放時處理
    const turns = (Array.isArray(c.turns) ? c.turns : []).flatMap((t: any) => { const word = typeof t?.word === 'string' ? t.word.trim().slice(0, 40) : '', pos = word ? narration.indexOf(word) : -1; return pos >= 0 && P.includes(t.pose) ? [{ word: { pos, text: word }, pose: t.pose as string }] : []; }).sort((a: Turn, b: Turn) => a.word.pos - b.word.pos).filter((t: Turn, i: number, A: Turn[]) => t.pose !== (i ? A[i - 1].pose : pose)).slice(0, 3);
    characters.push({ characterId: y.id, expression: E.includes(c.expression) ? c.expression : E.includes('平常') ? '平常' : E[0], ...(gesture && !pose && { gesture }), ...(pose && { pose }), ...(turns.length && { turns }) });
  }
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
  const r: Page = { summary, layout: now.layout, chart: now.chart, overlayText: now.lines, advice: { why: said(x.why, 200), idea, lack: said(x.lack, 300), other }, file, characters };
  // 沒有檔案、使用者也沒說要放圖片或錄影，選了也只會是空的框
  const asked = r.layout === 'image' ? /照片|圖片|截圖|實物|\.(?:png|jpe?g|webp|gif|bmp)\b/i : /錄影|螢幕|操作畫面|\.(?:mp4|mov|webm|mkv)\b/i;
  if ((r.layout === 'image' || (r.layout === 'screen' && p.type !== '系統操作教學片')) && !file && !has && !asked.test(hint)) return { ...drawn(r, `沒有${r.layout === 'image' ? '圖片' : '錄影'}檔，改用動畫畫出來`, idea && `畫出：${idea}`), overlayText: [] };
  return r;
}

/* ---------- 設計指定的分鏡 ---------- */
export function planShots(p: Project, input: Extract<JobInput, { kind: 'plan' }>): Plan {
  const L = (input.ids.length ? input.ids.map((id) => p.shots.find((s) => s.id === id) ?? (() => { throw new AppError(`找不到分鏡 ${id}`, 404); })()) : p.shots.filter(needsPlan)).slice(0, 40);
  if (!L.length) throw new AppError('沒有需要設計的分鏡');
  const empty = L.filter((s) => !s.narration.trim() && !s.summary.trim() && !s.note.trim()); if (empty.length) throw new AppError(`${empty.map((s) => s.id).join('、')} 還沒有旁白、主題或說明，AI 沒有依據可以設計`, 409);
  const now = (s: Shot) => ({ id: s.id, 秒數: estimateMs(s.narration) / 1000, 主題: s.summary, 說明與素材: s.note, 目前版面: layoutName(s.layout), 畫面文字: s.overlayText, 已確認的說法: s.sources.map((x) => x.claim) });
  return {
    system: `你是教學影片的分鏡設計師，為每個分鏡選擇呈現方式並整理畫面內容。不可改動旁白。\n${RULES}${poseRules(p)}\n${DATA_NOTE}`,
    prompt: `${context(p)}\n${facts(p)}\n請設計這些分鏡：${L.map((s) => s.id).join('、')}。只回傳這些編號，每個一筆。使用者已填的主題與說明是他想要的內容，要優先依照；說明裡指定版面或動作時照著做。\n${input.note.trim() ? `額外要求：${input.note.trim()}\n` : ''}${L.filter((s) => s.storyboardStatus === 'needs_changes').map((s) => `${s.id} 需要修改的原因：${s.reason}`).join('\n')}\n\n資料：\n完整講稿：\n${scriptOf(p)}\n\n要設計的分鏡：\n${JSON.stringify(L.map(now))}\n其他分鏡的版面：${p.shots.filter((s) => !L.includes(s) && s.layout !== 'auto').map((s) => `${s.id} ${layoutName(s.layout)}`).join('、') || '（還沒決定）'}`,
    // 小模型會停不下來，把整部片的分鏡都設計一遍，所以限制筆數
    schema: obj({ shots: { ...arr(obj({ id: one(L.map((s) => s.id)), ...pageShape(p) })), maxItems: L.length } }),
    read(d) {
      const seen = new Set<string>();
      const plans = d.shots.map((x: any): PlanProposal => {
        const s = L.find((y) => y.id === x.id); if (!s || seen.has(x.id)) throw new Rejected(`編號 ${x.id} 不在這次的範圍內或重複`);
        seen.add(x.id);
        return { id: s.id, ...readPage(p, x, numbersIn([s.narration, s.summary, s.note, ...s.overlayText, ...s.sources.flatMap((y) => [y.claim, y.quote, y.calc])].join('\n')), s.id, `${s.narration}\n${s.note}\n${input.note}`, s.narration, !!s.media.clip) };
      });
      const lack = L.filter((s) => !seen.has(s.id)); if (lack.length) throw new Rejected(`缺少分鏡 ${lack.map((s) => s.id).join('、')}`);
      // 整部片只用文字的分鏡太多時，這次建議的就改用動畫
      const all = p.shots.map((s) => plans.find((x: PlanProposal) => x.id === s.id) ?? s), last = all.length - 1, plain = (i: number) => !!all[i] && isWordy(all[i]) && !(all[i].layout === 'title' && (!i || i === last));
      all.forEach((x, i) => {
        const k = plans.findIndex((y: PlanProposal) => y.id === x.id); if (k < 0 || !plain(i) || wantsText(`${p.shots[i].note}\n${input.note}`)) return;
        if (plain(i - 1) || plain(i + 1) || all.filter((_, j) => j !== i && plain(j)).length >= wordyLimit(all.length)) all[i] = plans[k] = drawn(plans[k], INSTEAD(plans[k]));
      });
      return { kind: 'plan', plans };
    },
  };
}

/* ---------- 文稿切成分鏡 ---------- */
export const MAX_SCRIPT = 12000;
/** 一次交給 AI 的字數；太長會超過回覆上限，因此分段處理再接起來 */
const PART = 1200;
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
/** 依段落分批；同一段盡量不拆開 */
export function partsFor(L: Line[]): [number, number][] {
  const out: [number, number][] = []; let from = 0, n = 0;
  L.forEach((x, i) => { const c = [...x.text].length; if (i > from && n + c > PART && (x.row !== L[i - 1].row || n > PART * 1.5)) { out.push([from, i]); from = i; n = 0; } n += c; });
  if (L.length) out.push([from, L.length]);
  return out;
}

type Split = { chapters: { name: string; shots: SplitShot[] }[]; skipped: string[]; notes: { at: number; text: string }[] };
export function splitScript(p: Project, input: Extract<JobInput, { kind: 'split' }>): Plan {
  if (p.finalized) throw new AppError('講稿已定稿，請先解除定稿', 409);
  const raw = String(input.text ?? ''); if (!raw.trim()) throw new AppError('請先輸入文稿');
  if (raw.length > MAX_SCRIPT) throw new AppError(`文稿太長，一次最多 ${MAX_SCRIPT} 字。請先產生前面的部分，再把後面的內容接在文稿最後`);
  const S = sentencesOf(raw), H = headingsOf(S), range = new Map<SplitShot, [number, number]>(), parts = partsFor(S), all: Split = { chapters: [], skipped: [], notes: [] }, frame = p.shots.length && !p.shots.some((s) => s.narration.trim()) ? p.shots : [];
  const plan = (k: number): Plan => {
    const [from, to] = parts[k], num = (i: number) => i + 1, last = all.chapters.at(-1);
    return {
      step: parts.length > 1 ? `第 ${k + 1}／${parts.length} 部分` : '',
      system: `你是教學影片的分鏡設計師。把使用者寫好的文稿依序切成分鏡，並為每個分鏡選擇呈現方式。
文稿已拆成有編號的句子，你只用編號指定每個分鏡的範圍，不能改寫、刪減或調換順序。
切分規則：
- 一個分鏡只講一件事；話題、比較對象或畫面需要改變時就換下一個分鏡。
- 一個分鏡約 15～50 字（4～11 秒）。同一件事的多個並列項目、步驟或比較放在同一個分鏡，可以長到 90 字，才能在同一段動畫、表格或圖表裡講完。
- 開場、結論與轉折各自成為一個分鏡。
- 依內容分章節，章節名稱 12 字內；文稿有標題時優先用原本的標題。
每個分鏡：
- from、to：這個分鏡的第一句與最後一句編號。
- cues：from～to 之中，或緊接在旁邊、屬於這個分鏡但不該唸出來的句子編號，例如畫面指示、表格、數據清單、圖片檔名。這些會放進「說明與素材」。沒有就給空陣列。
- skip（整份一個清單）：不唸也不屬於任何分鏡的句子編號，例如標題、小標題、章節名稱、日期、作者。小標題只用來命名章節，不可以自成一個分鏡，也不唸出來。一般內容不可放進 skip。
每一句都必須剛好出現一次：在某個分鏡的 from～to、cues，或 skip。
${RULES}${poseRules(p)}
notes：切分時最需要使用者確認的地方，最多 3 則；沒有就給空陣列。at 是相關內容的第一句編號，text 用內容說明要確認什麼，文字裡不要寫編號，使用者看不到。使用者無法回覆你，只能在預覽裡把某一句改成不唸，或採用後自己修改，因此寫清楚要檢查什麼、怎麼改，不要寫「請告訴我」。
${DATA_NOTE}`,
      prompt: `${context(p)}\n${facts(p)}慣用的章節：${PROJECT_TYPES[p.type].structure.join('、')}（只供參考，依文稿內容決定）\n${frame.length ? `套用的範本結構（盡量沿用章節與版面）：${p.chapters.map((c) => `${c.name}：${frame.filter((s) => s.chapterId === c.id).map((s) => `${s.summary || '未命名'}（${layoutName(s.layout)}）`).join('、')}`).join('；')}\n` : ''}${input.note.trim() ? `額外要求：${input.note.trim()}\n` : ''}${k ? `\n這是文稿的第 ${k + 1} 部分。前面已經切好；上一章是「${last!.name}」，仍在講同一章時沿用相同的章節名稱。上一個分鏡：${last!.shots.at(-1)!.summary}（${layoutName(last!.shots.at(-1)!.layout)}）。\n` : ''}\n請切分第 ${num(from)}～${to} 句，只能使用這些編號。\n\n資料：\n${S.slice(from, to).map((x, i) => `${i && x.row !== S[from + i - 1].row ? '\n' : ''}[${num(from + i)}]${H.has(from + i) ? '（小標題，放進 skip）' : ''} ${x.text}`).join('\n')}${k + 1 < parts.length ? `\n\n（後面還有內容，不在這次範圍：${S.slice(to, to + 3).map((x) => x.text).join('').slice(0, 120)}…）` : ''}`,
      schema: obj({ chapters: arr(obj({ name: str, shots: arr(obj({ from: int, to: int, cues: arr(int), ...pageShape(p) })) })), skip: arr(int), notes: arr(obj({ at: int, text: str })) }),
      read(d) {
        const used = new Map<number, string>(), take = (n: number, who: string) => { if (!Number.isInteger(n) || n <= from || n > to) throw new Rejected(`第 ${n} 句不在這次的範圍內`); if (used.has(n)) throw new Rejected(`第 ${n} 句重複出現在${used.get(n)}與${who}`); used.set(n, who); };
        for (const n of new Set<number>(d.skip)) take(n, ' skip ');
        const shots = d.chapters.flatMap((c: any) => c.shots); if (!shots.length) throw new Rejected('沒有任何分鏡');
        shots.forEach((x: any, i: number) => { for (const n of new Set<number>(x.cues)) if (used.get(n) !== ' skip ') take(n, `第 ${i + 1} 個分鏡`); });
        const cued = new Set(used.keys()); let at = from;
        const chapters = d.chapters.map((c: any) => ({
          name: said(c.name, 60) || '未命名章節',
          shots: c.shots.flatMap((x: any): SplitShot[] => {
            const i = shots.indexOf(x), who = `第 ${i + 1} 個分鏡（第 ${x.from}～${x.to} 句）`; if (x.from <= at || x.to < x.from) throw new Rejected(`${who}的順序不正確，要依原文順序且不可重疊`);
            const own: Line[] = []; for (let n = x.from; n <= x.to; n++) if (!cued.has(n)) { take(n, who); if (H.has(n - 1)) used.set(n, ' skip '); else own.push(S[n - 1]); } at = x.to;
            // 只有小標題的分鏡不需要；附在上面的素材移到下一個分鏡
            if (!own.length && x.to - x.from + 1 > x.cues.filter((n: number) => n >= x.from && n <= x.to).length) { const next = shots[i + 1]; if (next) next.cues = [...x.cues, ...next.cues]; else for (const n of new Set<number>(x.cues)) used.set(n, ' skip '); return []; }
            const narration = joined(own); if (!narration) throw new Rejected(`${who}沒有旁白；只有素材的句子請放進相鄰分鏡的 cues`);
            if (own.length > 1 && charCount(narration) > 110) throw new Rejected(`${who}有 ${charCount(narration)} 字，太長，請再拆開`);
            const note = [...new Set<number>(x.cues)].filter((n) => used.get(n) !== ' skip ').sort((a, b) => a - b).map((n) => S[n - 1].text).join('\n');
            const s: SplitShot = { narration, note, lines: own, ...readPage(p, x, numbersIn(`${S.slice(x.from - 1, x.to).map((y) => y.text).join('\n')}\n${note}`), who, `${narration}\n${note}\n${input.note}`, narration) }; range.set(s, [Math.min(x.from, ...x.cues), Math.max(x.to, ...x.cues)]); return [s];
          }),
        })).filter((c: any) => c.shots.length);
        const lost: number[] = []; for (let n = from + 1; n <= to; n++) if (!used.has(n)) lost.push(n);
        if (lost.length) throw new Rejected(`第 ${lost.slice(0, 20).join('、')} 句沒有安排到任何分鏡或 skip`);
        for (const c of chapters) { const end = all.chapters.at(-1); if (end?.name === c.name) end!.shots.push(...c.shots); else all.chapters.push(c); }
        for (let n = from + 1; n <= to; n++) if (used.get(n) === ' skip ') all.skipped.push(S[n - 1].text);
        for (const x of d.notes.slice(0, 3)) { const t = said(x.text, 300); if (t) all.notes.push({ at: x.at, text: t }); }
        if (k + 1 < parts.length) return { kind: 'split', replace: input.replace === true, chapters: all.chapters, skipped: all.skipped, notes: [] };
        // 全部切好後，只用文字的分鏡太多就改用動畫；加在最後時連同原有的分鏡一起算
        const flat = all.chapters.flatMap((c) => c.shots), where = flat.map((s) => range.get(s)!), before = input.replace !== true && p.shots.some((s) => s.narration.trim()) ? p.shots : [], over = new Set(tooWordy([...before, ...flat], (i) => i >= before.length && wantsText(`${flat[i - before.length].note}\n${input.note}`))); let i = before.length;
        const made = all.chapters.map((c) => ({ name: c.name, shots: c.shots.map((s) => (over.has(i++) ? drawn(s, INSTEAD(s)) : s)) }));
        // 使用者看不到句子編號，換成第幾個分鏡
        const find = (n: number) => { const j = where.findIndex(([, b]) => n <= b); return j < 0 ? where.length - 1 : j; };
        const notes = all.notes.map(({ at, text }) => { const shots = new Set([find(at)]); return { text: text.replace(/(?:第|編號)\s*(\d+)\s*(?:句?\s*[~～到至、–—-]\s*第?\s*(\d+)\s*)?句/g, (_, a, b) => { const x = find(+a), y = b ? find(+b) : x; for (let j = x; j <= y; j++) shots.add(j); return `第 ${x + 1}${y > x ? `～${y + 1}` : ''} 個分鏡`; }), shots: [...shots].sort((a, b) => a - b) }; });
        return { kind: 'split', replace: input.replace === true, chapters: made, skipped: all.skipped, notes };
      },
      ...(k + 1 < parts.length && { next: () => plan(k + 1) }),
    };
  };
  return plan(0);
}
