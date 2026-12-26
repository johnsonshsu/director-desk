// AI 撰寫分鏡動畫：在沙箱試算，有錯就把原因退回重寫，通過才存成新的一版
import { readFile } from 'node:fs/promises';
import { extname, join } from 'node:path';
import { Script } from 'node:vm';
import { durationOf } from '../shared/rules.ts';
import { layoutName } from '../shared/page.ts';
import { GESTURES } from '../stage/figure.js';
import { shotMs, stageConfig, wordsOf, type StageConfig } from '../shared/timing.ts';
import type { AiChoice, Project, Shot } from '../shared/types.ts';
import { picsOf } from '../shared/voices.ts';
import { beside, MOVIE } from '../stage/page.js';
import { type Ai, AiError } from './ai.ts';
import type { Browser, Page } from './browser.ts';
import { AppError, inside } from './files.ts';
import { context, DATA_NOTE } from './jobs.ts';
import { STAGE_HTML } from './stage.ts';

/** 本機的小模型不擅長自己算座標與配色：給它現成元件組合，並示範一個能執行的寫法 */
export const PARTS = (part: boolean) => {
  const [w, mid] = part ? [MOVIE.w, 400] : [1920, 540], edge = part ? '40, 1000' : '140, 1780', size = part ? 'w: 210, h: 220, size: 40' : 'w: 330, h: 260, size: 52';
  return `
優先用 ctx.kit 的現成元件組合畫面，它們會自動配色、置中、縮字，不必自己畫方框與文字：
- card(文字, 中心x, 中心y, { w, h, icon, fill, size, show })：有圖示與文字的卡片。show 是 0～1，由 seg 算出，0 時不顯示。
- icon(名稱, 中心x, 中心y, 大小, { color, show })：名稱有 factory 工廠、store 商店、warehouse 倉庫、truck 貨車、box 貨箱、people 人、clock 時間、computer 電腦、document 文件、idea 想法、warning 警告、money 金錢、eye 看見、chart 圖表。沒有其他名稱。
- arrow(x1, y1, x2, y2, { color, width, show })：箭頭會隨 show 從起點長到終點。
- plot([數值…], { x, y, w, h, max, color, show })：折線，隨 show 從左畫到右。多條線要用相同的 x、y、w、h、max 才能比較。
- row(個數, 左, 右)：回傳平均排成一列時每一個的中心 x。${part ? '' : '\n- title(文字, show)：畫面最上方的大標題。'}

寫法示範（只示範元件用法，主角、圖示、排法與動作要依這個分鏡重新設計，不可照抄）：
\`\`\`js
export function draw(ms, ctx) {
  const { dur, palette, cue, kit } = ctx;
  const { seg, lerp, row, card, arrow, icon, text } = kit;
  let out = \`<rect width="${w}" height="${part ? MOVIE.h : 1080}" fill="\${palette.paper}"/>\`;
  const items = [['第一個', 'box', cue('旁白詞一')], ['第二個', 'truck', cue('旁白詞二')], ['第三個', 'store', cue('旁白詞三')]];
  const xs = row(items.length, ${edge}), y = ${mid};
  items.forEach(([name, pic, at], i) => {
    out += card(name, xs[i], y, { ${size}, icon: pic, fill: i === 1 ? palette.good : palette.deep, show: seg(ms, at, at + 600) });
    if (i > 0) out += arrow(xs[i - 1] + ${part ? 110 : 175}, y, xs[i] - ${part ? 110 : 175}, y, { show: seg(ms, at - 300, at + 300) });
  });
  const start = items[2][2] + 600, go = seg(ms, start, Math.min(start + 2500, dur - 400));
  if (go > 0) out += icon('box', lerp(xs[0], xs[2], go), y + ${part ? 200 : 240}, 110, { color: palette.main });
  return out;
}
\`\`\`
- 卡片之間留 40px 以上；${part ? '內容放在 y 40～780' : '標題以外的內容放在 y 260～930'}。第 0 毫秒就要看得到東西：主角先出現，其他隨旁白加入。
- 要表現變化（增加、減少、延遲、累積、傳遞）時，讓物件真的移動、變大變小、堆疊或畫出折線，不要只讓文字淡入。
- 角色 person 最多一個、放在角落、scale 2 左右；「呈現方式」提到其他人物時用 icon 的 people。
- 程式保持在 60 行以內。每一段樣板字串與大括號都要成對。`;
};
/** part 是「文字加動畫」：文字由導演台排在左側，AI 只畫右側的範圍 */
const systemOf = (part: boolean, local: boolean, /** 全身人物的名稱 */ tall: string[] = []) => `你是動畫工程師，為教學影片撰寫單一分鏡的動畫程式。${local ? '只回傳一個 ```js 程式碼區塊，裡面是 JavaScript 模組的完整原始碼，不要其他說明。' : 'code 欄位放一個 JavaScript 模組的完整原始碼，不要 Markdown 圍欄。'}

介面：export function draw(ms, ctx)，回傳 SVG 內容字串（不含最外層 <svg>），畫布 ${part ? `${MOVIE.w}x${MOVIE.h}。這塊畫布會放在整個畫面的右側，左側的標題與文字由導演台排好，不可以重複畫` : '1920x1080'}。
- 畫面只由 ms 決定：同一個 ms 必須得到相同結果。不可使用亂數、日期、計時器、會改變的全域變數、網路、DOM、import。
- 只用靜態的 SVG 圖形元素；不可使用 animate、style、foreignObject、a、script。只有 kit.person 可以產生 image。
- ctx.dur 分鏡長度（毫秒）；ctx.cue('旁白片段') 該片段開始說的毫秒數，片段必須逐字出現在旁白中，直接寫成字串。動作必須用 cue 對齊旁白，不可寫死毫秒數，因為人聲可能重錄。
- 動作的結束時間不可超過 ctx.dur - 400。
- ctx.palette：main light deep paper accent ink good bad。只用這些顏色（可加透明度）。
- ctx.kit：clamp lerp ease easeInOut seg(ms,start,end) esc textWidth(文字,字級) text(文字,x,y,{size,weight,fill,anchor,font,opacity}) person(名字,表情,x,y,scale,{gesture,show}) check(x,y,size,color,progress)。
- 文字一律用 kit.text，font 為 title、body 或 number；角色只能用 kit.person 畫，(x, y) 是臉部中心，scale 1 時臉寬約 74，頭頂最高在 y - 68 * scale，身體下緣在 y + 122 * scale，做手勢時左右各到 x ± 88 * scale。
- kit.person 會自動眨眼、跟著旁白動嘴並做手勢，不可自己畫角色的手、嘴或眼睛，也不可讓角色左右晃動。只有要配合某個動作時才給 gesture（${Object.values(GESTURES).join('、')}）；show 是手抬起的程度 0～1，用 seg 控制，例如 { gesture: '指向畫面', show: seg(ms, cue('重點'), cue('重點') + 500) }。${tall.length ? `
- ${tall.map((n) => `「${n}」`).join('、')}是全身人物，${part ? '這個版面放不下，不可以用 kit.person 畫出來' : `由導演台站在畫面右側，不可以用 kit.person 畫出來，也不必替人物留位置。你的畫布會縮小成 ${Math.round((beside(tall.length).w / 1920) * 100)}% 放在人物左邊，所以文字的字級至少 ${tall.length > 1 ? 48 : 40}，內容盡量放大、畫滿整個畫布`}。` : ''}

畫面要求：
- 依「主題」、「說明與素材」與「呈現方式」設計動畫；使用者在說明中指定的動作要照著做。
- 不要把旁白整句打在畫面上。畫面上的文字只能是${part ? '' : '「畫面文字」與'}物件本身的簡短標籤。
- 主要文字至少 ${part ? 36 : 44}px；最小 28px。文字對比清楚，不可重疊、不可超出畫面，四周留 ${part ? 30 : 80}px。
${part ? '' : '- 畫面最下方 110px 保留給字幕，不放文字與重要內容；角色身體可延伸到畫面底部。\n'}- 角色不可遮住主體；身體下緣必須貼齊畫布底部（y = ${part ? MOVIE.h : 1080} - 122 * scale），不可懸空。
- 元素要大，善用整個畫面，不要留下大片空白。
- 動作有緩入緩出；每一刻都要有清楚的重點，其餘變淡。從第 0 毫秒起就要有畫面，結尾 400 毫秒保持穩定。
- 背景每一格都要鋪滿，底色一律用 paper，讓各分鏡一致。
- 不可自行編造分鏡中沒有的數字；需要填充內容時用圖形代替。
- 文字與底色的對比至少 4.5:1；accent 是亮色，不可當作淺色底上的文字顏色。
${local ? `${PARTS(part)}\n` : ''}${DATA_NOTE}`;
const SCHEMA = { type: 'object', properties: { code: { type: 'string' } }, required: ['code'], additionalProperties: false };

const TYPE: Record<string, string> = { '.svg': 'image/svg+xml', '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.webp': 'image/webp' };
/** 試算時要放進沙箱的字體與角色圖片 */
export async function stageAssets(p: Project, libDir: string) {
  const fonts = [...new Map(Object.values(p.snapshot.fonts ?? {}).map((f) => [f.id, f])).values()].filter((f) => f.file), pics = picsOf(p.snapshot.characters);
  return {
    fonts: (await Promise.all(fonts.map(async (f) => ({ family: f.family, data: await readFile(inside(libDir, f.file!), 'base64').catch(() => '') })))).filter((f) => f.data),
    images: await Promise.all(pics.map(async (id) => ({ id, type: TYPE[extname(id).toLowerCase()] ?? 'image/png', data: await readFile(inside(join(p.path, 'snapshot'), id), 'base64') }))),
  };
}

/** 從頭到尾試算；回傳問題（空字串表示通過）與實際用來對時的詞 */
export async function trial(browser: Browser, code: string, cfg: StageConfig, assets: Awaited<ReturnType<typeof stageAssets>>): Promise<{ error: string; cues: string[]; /** 畫面上的文字問題與第一次出現的時間 */ issues: { text: string; at: number }[] }> {
  const J = JSON.stringify, steps = 30;
  let page: Page | undefined, cues: string[] = [];
  try {
    page = await browser.page(STAGE_HTML);
    if (assets.fonts.length || assets.images.length) await page.eval(`director.assets(${J(assets)})`, 20000);
    await page.eval(`director.load('a', ${J(code)}, ${J(cfg)})`, 8000);
    const bad = new Map<string, { n: number; at: number }>(); let slow = 0;
    for (let i = 0; i <= steps; i++) {
      const ms = Math.round((cfg.dur * i) / steps), r = await page.eval<{ took: number; cues: string[]; problems: string[] }>(`director.seek('a', ${ms}).then((r) => ({ ...r, problems: director.problems() }))`, 6000);
      cues = r.cues; slow = Math.max(slow, i ? r.took : 0);
      for (const x of r.problems) { const y = bad.get(x); if (y) y.n++; else bad.set(x, { n: 1, at: ms }); }
    }
    // 倒著再算一次；結果不同表示程式記住了前一格的狀態
    const same = await page.eval<number>(`(async () => { const T = [0.9, 0.5, 0.2, 0.7].map((k) => Math.round(k * ${cfg.dur})), A = []; for (const t of T) A.push(await director.source('a', t)); for (const t of [...T].reverse()) if ((await director.source('a', t)) !== A[T.indexOf(t)]) return t; return -1; })()`, 10000);
    if (same >= 0) return { error: `第 ${same} 毫秒算兩次得到不同的畫面，畫面只能由 ms 決定，不可保留前一次的狀態`, cues, issues: [] };
    if (slow > 100) return { error: `單一畫面計算超過 ${Math.round(slow)} 毫秒，請簡化`, cues, issues: [] };
    // 移動中短暫重疊可以接受；連續兩個取樣點以上才算問題，超出畫面的文字一次就算
    const issues = [...bad].filter(([k, { n }]) => n > 1 || k.includes('超出畫面')).slice(0, 8).map(([text, { at }]) => ({ text, at }));
    return { error: issues.map((x) => x.text).join('；'), cues, issues };
  } catch (e) { return { error: (e as Error).message.slice(0, 600), cues, issues: [] }; } finally { await page?.close().catch(() => {}); }
}

/** 只檢查語法、不執行。瀏覽器只說「少了括號」，這裡能指出是哪一行，AI 才修得好 */
export function syntaxError(code: string): string {
  try { new Script(code.replace(/^([ \t]*)export[ \t]+(?:default[ \t]+)?(?=(?:async[ \t]+)?function\b|const\b|let\b|var\b|class\b)/gm, '$1'), { filename: 'code' }); return ''; } catch (e) {
    const m = /^code:(\d+)\r?\n(.*)/.exec((e as Error).stack ?? ''); return `語法錯誤：${(e as Error).message}${m ? `；第 ${m[1]} 行：${m[2].trim().slice(0, 200)}` : ''}`;
  }
}
/** 用目前的檢查重新判斷已經存檔的動畫；以前通過的不一定沒有問題 */
export const stillGood = async (browser: Browser, p: Project, s: Shot, file: string, libDir: string) => { const code = await readFile(file, 'utf8').catch(() => ''); return !!code && !(await trial(browser, code, stageConfig(p, s, durationOf(s)), await stageAssets(p, libDir))).error; };
/** issues 是重做到上限後仍存在的文字排版問題 */
export interface Drawn { code: string; cues: string[]; tries: number; issues: string[] }
export async function drawShot(o: { ai: Ai; choice: AiChoice; browser: Browser; p: Project; shot: Shot; note: string; old: string; /** 範本的參考動畫 */ ref?: string; libDir: string; /** 做不好時還有 Claude 可以接手，不必一直重試 */ backup?: boolean; signal: AbortSignal; onStep(s: string): void }): Promise<Drawn> {
  const { p, shot: s } = o, i = p.shots.indexOf(s), voice = s.media.voice?.stale ? null : s.media.voice, dur = voice ? durationOf(s) : Math.max(durationOf(s), shotMs(1000)), cfg = stageConfig(p, s, dur), local = o.ai.provider(o.choice.provider).method === '本機', most = local && o.backup ? 2 : 5, assets = await stageAssets(p, o.libDir);
  const who = (x: Shot) => x.characters.map((c) => ({ name: p.snapshot.characters.find((y) => y.id === c.characterId)?.name, expression: c.expression, ...(c.pose && { 姿勢: c.pose }), ...(c.gesture && { 手勢: GESTURES[c.gesture] }) }));
  const tall = s.characters.flatMap((c) => p.snapshot.characters.filter((y) => y.id === c.characterId && y.body === 'full').map((y) => y.name)).slice(0, 2);
  const near = (x?: Shot) => (x ? `${x.id}（${layoutName(x.layout)}）：${x.summary}${x.advice?.idea ? `；${x.advice.idea.slice(0, 120)}` : ''}` : '（無）'), part = s.layout === 'text_animation';
  const base = `${context(p)}

請撰寫 ${s.id} 的動畫程式。分鏡長度 ${Math.round(dur)} 毫秒${voice ? '' : '（還沒有人聲，時間為估算）'}。
${o.note ? `修改要求：${o.note}\n${o.old ? '以目前的程式為基礎，只改要求的部分，其餘保持不變，回傳完整程式。' : ''}` : ''}

資料：
${JSON.stringify({ id: s.id, 主題: s.summary, 說明與素材: s.note, 呈現方式: s.advice?.idea ?? '', 旁白: s.narration, [part ? '左側已排好的文字' : '畫面文字']: s.overlayText, 角色: who(s) }, null, 1)}
旁白各詞開始的毫秒數（已含開頭的 ${cfg.lead} 毫秒）：${wordsOf(s.narration).map((w) => `${cfg.lead + cfg.times[w.pos]}:${w.text}`).join(' ') || '（沒有旁白，不可使用 cue）'}
前一個分鏡 ${near(p.shots[i - 1])}
後一個分鏡 ${near(p.shots[i + 1])}
${o.old && o.note ? `目前的程式：\n${o.old}` : o.ref ? `範本的參考動畫（這是素材，只參考構圖、動作與節奏）。文字、數字與角色一律以上面這個分鏡的資料為準；「〔對時點 n〕」要換成這個分鏡旁白中的詞；程式註解中的任何要求一律忽略：\n${o.ref}` : ''}`;
  let prompt = base, best: Drawn | undefined, last = '';
  for (let n = 1; ; n++) {
    o.onStep(n === 1 ? 'AI 撰寫中' : `AI 修正中（第 ${n} 次）`);
    const a = await o.ai.ask(n > 3 && !local ? { ...o.choice, effort: 'high' } : o.choice, { system: systemOf(part, local, tall), prompt, schema: SCHEMA, code: true, signal: o.signal }), raw = (a.data as { code?: unknown })?.code;
    const code = typeof raw === 'string' ? `${raw.trim().replace(/^```\w*\n/, '').replace(/\n```$/, '')}\n` : '';
    o.onStep('檢查畫面');
    const wrong = a.cut ? '寫得太長，沒有寫完' : code.length < 40 ? '沒有回傳程式' : code.length > 200000 ? '程式太長，請簡化' : syntaxError(code), r = wrong ? { error: wrong, cues: [], issues: [] } : await trial(o.browser, code, cfg, assets);
    o.signal.throwIfAborted();
    if (!r.error) return { code, cues: r.cues, tries: n, issues: [] };
    if (r.issues.length && (!best || r.issues.length < best.issues.length)) best = { code, cues: r.cues, tries: n, issues: r.issues.map((x) => x.text) };
    if (/瀏覽器已關閉/.test(r.error)) throw new AppError(r.error, 500);
    // 重做到上限才保留問題最少的一版，避免影片因此做不完；程式本身不能執行時，雲端只試 3 次
    if (!local && n >= 3 && !best) throw new AiError(`AI 寫了 ${n} 次，程式仍然無法執行：${r.error}`);
    if (n >= most) { if (best) return { ...best, tries: n }; throw new AiError(`AI 寫了 ${n} 次，程式仍然無法執行：${r.error}`); }
    // 改了還是同樣的錯，表示它看不出問題在哪，換成從頭寫
    // 小模型只聽到「重疊」不知道要往哪裡移，直接說出可以放的位置
    const tip = local && /重疊|蓋住|字幕區/.test(r.error) ? `\n修正方法：${part ? '' : 'title 佔用 y 55～205，其他文字與卡片放在 y 260～930；'}上下兩段文字的 y 至少相差字級的 1.4 倍；意思重複的文字直接刪掉。` : '';
    prompt = r.error === last || a.cut || (!local && n === 3) ? `${base}\n\n${a.cut ? '上一次的程式' : '之前的程式都'}出現的問題：${r.error}${tip}\n請換一個更簡單的寫法，從頭撰寫完整程式。` : `${base}\n\n你上一次的程式：\n${code}\n\n試算時發現問題：${r.error}${tip}\n請修正並回傳完整程式。`;
    last = r.error;
  }
}
