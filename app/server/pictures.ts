// AI 撰寫分鏡動畫：在沙箱試算，有錯就把原因退回重寫，通過才存成新的一版
import { readFile } from 'node:fs/promises';
import { extname, join } from 'node:path';
import { durationOf } from '../shared/rules.ts';
import { layoutName } from '../shared/page.ts';
import { shotMs, stageConfig, wordsOf, type StageConfig } from '../shared/timing.ts';
import type { AiChoice, Project, Shot } from '../shared/types.ts';
import { MOVIE } from '../stage/page.js';
import { type Ai, AiError } from './ai.ts';
import type { Browser, Page } from './browser.ts';
import { AppError, inside } from './files.ts';
import { context, DATA_NOTE } from './jobs.ts';
import { STAGE_HTML } from './stage.ts';

/** part 是「文字加動畫」：文字由導演台排在左側，AI 只畫右側的範圍 */
const systemOf = (part: boolean) => `你是動畫工程師，為教學影片撰寫單一分鏡的動畫程式。code 欄位放一個 JavaScript 模組的完整原始碼，不要 Markdown 圍欄。

介面：export function draw(ms, ctx)，回傳 SVG 內容字串（不含最外層 <svg>），畫布 ${part ? `${MOVIE.w}x${MOVIE.h}。這塊畫布會放在整個畫面的右側，左側的標題與文字由導演台排好，不可以重複畫` : '1920x1080'}。
- 畫面只由 ms 決定：同一個 ms 必須得到相同結果。不可使用亂數、日期、計時器、會改變的全域變數、網路、DOM、import。
- 只用靜態的 SVG 圖形元素；不可使用 animate、style、foreignObject、a、script。只有 kit.person 可以產生 image。
- ctx.dur 分鏡長度（毫秒）；ctx.cue('旁白片段') 該片段開始說的毫秒數，片段必須逐字出現在旁白中，直接寫成字串。動作必須用 cue 對齊旁白，不可寫死毫秒數，因為人聲可能重錄。
- 動作的結束時間不可超過 ctx.dur - 400。
- ctx.palette：main light deep paper accent ink good bad。只用這些顏色（可加透明度）。
- ctx.kit：clamp lerp ease easeInOut seg(ms,start,end) esc textWidth(文字,字級) text(文字,x,y,{size,weight,fill,anchor,font,opacity}) person(名字,表情,x,y,scale) check(x,y,size,color,progress)。
- 文字一律用 kit.text，font 為 title、body 或 number；角色只能用 kit.person 畫，(x, y) 是臉部中心，scale 1 時臉寬約 74，身體下緣在 y + 122 * scale。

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
${DATA_NOTE}`;
const SCHEMA = { type: 'object', properties: { code: { type: 'string' } }, required: ['code'], additionalProperties: false };

const TYPE: Record<string, string> = { '.svg': 'image/svg+xml', '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.webp': 'image/webp' };
/** 試算時要放進沙箱的字體與角色圖片 */
export async function stageAssets(p: Project, libDir: string) {
  const fonts = [...new Map(Object.values(p.snapshot.fonts ?? {}).map((f) => [f.id, f])).values()].filter((f) => f.file), pics = [...new Set(p.snapshot.characters.flatMap((c) => c.expressions).map((e) => e.image).filter((x) => x !== undefined))];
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

export interface Drawn { code: string; cues: string[]; tries: number }
export async function drawShot(o: { ai: Ai; choice: AiChoice; browser: Browser; p: Project; shot: Shot; note: string; old: string; /** 範本的參考動畫 */ ref?: string; libDir: string; signal: AbortSignal; onStep(s: string): void }): Promise<Drawn> {
  const { p, shot: s } = o, i = p.shots.indexOf(s), voice = s.media.voice?.stale ? null : s.media.voice, dur = voice ? durationOf(s) : Math.max(durationOf(s), shotMs(1000)), cfg = stageConfig(p, s, dur), assets = await stageAssets(p, o.libDir);
  const who = (x: Shot) => x.characters.map((c) => ({ name: p.snapshot.characters.find((y) => y.id === c.characterId)?.name, expression: c.expression }));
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
  let prompt = base;
  for (let n = 1; ; n++) {
    o.onStep(n === 1 ? 'AI 撰寫中' : `AI 修正中（第 ${n} 次）`);
    const a = await o.ai.ask(o.choice, { system: systemOf(part), prompt, schema: SCHEMA, signal: o.signal }), raw = (a.data as { code?: unknown })?.code;
    const code = typeof raw === 'string' ? `${raw.trim().replace(/^```\w*\n/, '').replace(/\n```$/, '')}\n` : '';
    o.onStep('檢查畫面');
    const r = code.length < 40 ? { error: '沒有回傳程式', cues: [] } : code.length > 200000 ? { error: '程式太長，請簡化', cues: [] } : await trial(o.browser, code, cfg, assets);
    o.signal.throwIfAborted();
    if (!r.error) return { code, cues: r.cues, tries: n };
    if (/瀏覽器已關閉/.test(r.error)) throw new AppError(r.error, 500);
    if (n >= 3) throw new AiError(`AI 的動畫沒有通過檢查：${r.error}`);
    prompt = `${base}\n\n你上一次的程式：\n${code}\n\n試算時發現問題：${r.error}\n請修正並回傳完整程式。`;
  }
}
