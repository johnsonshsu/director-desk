// 校對台的自動檢查：只列出問題與建議，不會修改任何內容
import { randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { clipProblem, holdMs, speedOf } from '../shared/clip.ts';
import { durationOf, hasPicture, needsPicture, needsVoice, numberIssues, numbersIn } from '../shared/rules.ts';
import { isPage, layoutName, pageProblem, screenText } from '../shared/page.ts';
import { cueTimes, measure, wordPos } from '../shared/sound.ts';
import { alignState, captionsOf, stageConfig } from '../shared/timing.ts';
import type { AiChoice, Project, ProofFinding, Shot, ShotCheck } from '../shared/types.ts';
import { poseText } from '../shared/voices.ts';
import { type Ai, AiError } from './ai.ts';
import type { Browser } from './browser.ts';
import { toolPath } from './ffmpeg.ts';
import { AppError } from './files.ts';
import { brightness, grab } from './frames.ts';
import { DATA_NOTE } from './jobs.ts';
import { stageAssets, trial } from './pictures.ts';
import { STAGE_HTML } from './stage.ts';

/** 16 位元 WAV 的取樣（-1～1），多聲道取第一軌 */
function samples(b: Buffer): { rate: number; data: Float32Array } {
  let rate = 48000, block = 2;
  for (let i = 12; i + 8 <= b.length;) {
    const id = b.toString('latin1', i, i + 4), size = b.readUInt32LE(i + 4);
    if (id === 'fmt ') { rate = b.readUInt32LE(i + 12); block = b.readUInt16LE(i + 20); }
    if (id === 'data') { const n = Math.floor(Math.min(size, b.length - i - 8) / block), data = new Float32Array(n); for (let k = 0; k < n; k++) data[k] = b.readInt16LE(i + 8 + k * block) / 32768; return { rate, data }; }
    i += 8 + size + (size % 2);
  }
  return { rate, data: new Float32Array() };
}
const wide = (s: string) => [...s].reduce((w, c) => w + (c.charCodeAt(0) > 0x2e7f ? 1 : 0.6), 0), sec = (ms: number) => `${Math.round(ms / 100) / 10} 秒`;
const obj = (properties: Record<string, object>) => ({ type: 'object', properties, required: Object.keys(properties), additionalProperties: false }), str = { type: 'string' };

export interface Inspect { p: Project; s: Shot; browser: Browser; libDir: string; signal: AbortSignal; /** 沒有做語音比對的原因 */ deaf: string; /** 要不要請 AI 看畫面；字串是不能看的原因 */ look: { ai: Ai; choice: AiChoice } | string; onStep(s: string): void }
export async function inspect({ p, s, browser, libDir, signal, deaf, look, onStep }: Inspect): Promise<Pick<ShotCheck, 'findings' | 'skipped' | 'ai'>> {
  const findings: ProofFinding[] = [], skipped: string[] = [], dur = durationOf(s), v = s.media.voice?.stale ? null : s.media.voice, c = s.visualType === 'animation' ? null : s.media.clip, snd = s.media.sound, anim = s.visualType === 'animation', laid = isPage(s); let seen = false;
  const add = (kind: ProofFinding['kind'], track: ProofFinding['track'], sure: ProofFinding['sure'], problem: string, suggestion: string, at: number | null = null) => { findings.push({ id: randomUUID(), kind, track, at: at === null ? null : Math.round(at), problem, suggestion, sure, done: false }); };

  onStep('檢查聲音');
  if (needsVoice(s)) add('program', 'voice', '高', s.media.voice ? '旁白改過，人聲還是舊的' : '還沒有人聲', '重新製作這個分鏡的人聲');
  if (v) {
    const { rate, data } = samples(await readFile(join(p.path, 'shots', s.id, v.file))), all = measure(data.length, rate, (i) => data[i]);
    if (all.level < -55) add('program', 'voice', '高', '人聲檔幾乎沒有聲音', '重新錄音或重新產生人聲');
    else {
      if (all.level < -44) add('program', 'voice', '中', '人聲錄得太小聲，放大後雜音會很明顯', '靠近麥克風重新錄音');
      const L: { at: number; level: number }[] = [];
      for (let i = 0; i + rate <= data.length; i += rate) { const m = measure(rate, rate, (k) => data[i + k]); if (m.level > all.level - 25) L.push({ at: (i / rate) * 1000, level: m.level }); }
      const lo = L.reduce((a, b) => (b.level < a.level ? b : a), L[0]), hi = L.reduce((a, b) => (b.level > a.level ? b : a), L[0]);
      if (L.length > 2 && hi.level - lo.level > 12) add('program', 'voice', '中', `人聲忽大忽小，最大與最小相差約 ${Math.round(hi.level - lo.level)} 分貝`, '重新錄音，並和麥克風保持固定距離', 400 + lo.at);
    }
    const near = p.shots.filter((x) => x !== s && x.media.voice && !x.media.voice.stale).map((x) => x.media.sound.voice).sort((a, b) => a - b), mid = near[Math.floor(near.length / 2)];
    if (near.length && Math.abs(snd.voice - mid) > 6) add('program', 'voice', '中', `人聲音量比其他分鏡${snd.voice > mid ? '大' : '小'} ${Math.abs(snd.voice - mid)} 分貝`, `把人聲音量調回 ${mid} dB 左右`);
    if (alignState(s) === 'estimate') add('program', 'voice', '中', '旁白時間還是推算的，字幕與動作可能對不上聲音', '按「對齊旁白」，標記每個語句開始的時間');
    if (deaf) skipped.push(`沒有比對漏字與錯字：${deaf}`);
    else if (v.check && (v.check.wrong || v.check.match < 0.95)) add('voice', 'voice', v.check.match < 0.8 ? '高' : '中', `可能漏字或唸錯：「${v.check.wrong.replace(/·+/g, '…') || '部分字詞'}」${v.check.heard && `；聽到的是「${v.check.heard}」`}`, '先試聽確認；若真的唸錯，再重新產生或重新錄音');
  }
  const cues = s.sfx ?? [], rings = cueTimes(s, dur);
  if (!v && !cues.length && !p.music.pick && !c?.keepSound && !s.narration.trim()) add('program', 'sfx', '中', '整個分鏡都沒有聲音', '到「配樂與音效」加上背景音樂或音效，避免觀眾以為影片壞了');
  cues.forEach((x, i) => {
    if (rings[i] >= dur - 100) add('program', 'sfx', '高', `音效「${x.name}」排在分鏡結束之後，不會播出來`, '到「配樂與音效」把時間提前');
    else if (x.word && wordPos(s.narration, x) < 0) add('program', 'sfx', '中', `音效「${x.name}」對應的「${x.word.text}」已經不在旁白裡，時間可能不對`, '到「配樂與音效」重新指定時間，或請 AI 重新設計', rings[i]);
  });

  if (s.narration.trim() && p.snapshot.style) {
    const caps = captionsOf(s.narration, stageConfig(p, s, dur).times);
    for (const [i, x] of caps.entries()) {
      if (wide(x.text) > 33) add('program', 'voice', '高', `字幕「${x.text.slice(0, 12)}…」太長，會折成兩行並蓋住畫面`, '到講稿加上標點，或把這一句拆短', x.at);
      const end = caps[i + 1]?.at ?? dur; if (x.at >= dur || end <= x.at) add('program', 'voice', '高', `字幕「${x.text.slice(0, 12)}」沒有時間可以顯示`, '重新對齊旁白', Math.min(x.at, dur));
    }
  }

  onStep('檢查畫面');
  if (needsPicture(s)) add('program', 'picture', '高', !anim ? clipProblem(s) : laid || s.layout === 'auto' ? pageProblem(s, s.characters.length) || '還沒決定版面' : s.media.picture ? '分鏡內容改過，動畫還是舊的' : '還沒有動畫', !anim ? '到「剪輯」選擇檔案' : laid || s.layout === 'auto' ? '到「分鏡」修改版面內容' : '重新製作這個分鏡的動畫');
  if (c?.kind === 'video') {
    const hold = holdMs(c, dur), used = dur * speedOf(c, dur);
    if (hold > 3000) add('program', 'picture', '中', `錄影播完後會停格 ${sec(hold)}`, '延長錄影的使用範圍，或縮短旁白', dur - hold);
    if (hold < -1000) add('program', 'picture', '低', `錄影最後 ${sec(-hold)} 不會播出來`, '如果後面有重要畫面，請把起點往後移，或加長這個分鏡');
    const late = [...c.zooms, ...c.marks].filter((x) => x.at >= used).length; if (late) add('program', 'picture', '高', `有 ${late} 個放大或標示排在分鏡結束之後，不會顯示`, '到「剪輯」調整開始時間');
  }
  const ready = p.snapshot.style && p.snapshot.fonts && hasPicture(s), text = [s.narration, s.note, s.summary, ...s.overlayText, ...s.sources.flatMap((x) => [x.claim, x.quote, x.calc])].join('\n'), known = numbersIn(text), strange = (L: string[], at: number | null) => {
    for (const n of new Set(L.flatMap(numbersIn))) if (!known.includes(n)) { known.push(n); add('fact', 'picture', Number(n) <= 10 ? '低' : '中', `畫面出現「${n}」，但旁白與求證紀錄都沒有這個數字`, '確認數字是否正確；若是事實，請到分鏡補上出處', at); }
  };
  if (ready) try {
    if (anim) {
      const code = laid ? '' : await readFile(join(p.path, 'shots', s.id, s.media.picture!.file), 'utf8'), cfg = stageConfig(p, s, dur), r = await trial(browser, code, cfg, await stageAssets(p, libDir)); signal.throwIfAborted();
      for (const x of r.issues.length ? r.issues : r.error ? [{ text: r.error, at: null }] : []) add(r.issues.length ? 'picture' : 'program', 'picture', '高', x.text, laid ? '到「分鏡」把畫面文字縮短，或換一個版面' : r.issues.length ? '調整文字的位置或大小' : '請 AI 依這個錯誤修正動畫程式', x.at);
      const page = await browser.page(STAGE_HTML);
      try {
        await page.eval(`director.load('a', ${JSON.stringify(code)}, ${JSON.stringify(cfg)})`, 8000);
        for (const k of [0.1, 0.35, 0.6, 0.95]) { const svg = await page.eval<string>(`director.source('a', ${Math.round(dur * k)})`, 6000); strange([...svg.matchAll(/<text\b[^>]*>([\s\S]*?)<\/text>/g)].map((m) => m[1].replace(/<[^>]+>/g, '').replace(/&#?\w+;/g, ' ')), dur * k); }
      } catch { /* 程式錯誤已在上面列出 */ } finally { await page.close().catch(() => {}); }
    } else strange([...c!.marks.map((m) => m.text), ...screenText(s)], null);
    const at = [0, 0.15, 0.5, 0.85, 1].map((k) => Math.min(dur - 50, dur * k)), pics = await grab(browser, p, s, at, { libDir, signal });
    let tool = true; try { toolPath('ffmpeg'); } catch { tool = false; skipped.push('沒有檢查黑畫面：找不到 FFmpeg'); }
    if (tool) for (const [i, b] of (await brightness(pics, signal)).entries()) {
      const black = b.mean < 10 && b.spread < 6; if (!black && b.spread >= 1.5) continue;
      add('program', 'picture', black ? '高' : '中', black ? '畫面是全黑的' : '畫面只有單一顏色，看不到內容', anim ? '請 AI 確認這個時間要顯示的內容' : '調整錄影的使用範圍，避開沒有內容的地方', at[i]); break;
    }
    if (typeof look === 'string') skipped.push(`AI 沒有看畫面：${look}`);
    else {
      onStep('AI 看畫面');
      const who = s.characters.map((x) => `${p.snapshot.characters.find((y) => y.id === x.characterId)?.name}（${poseText(x)}）`).join('、') || '（沒有角色）', L = [1, 2, 3];
      try {
        const a = await look.ai.ask(look.choice, { signal, images: L.map((i) => ({ type: 'image/jpeg', data: pics[i].toString('base64') })), schema: obj({ findings: { type: 'array', items: obj({ frame: { type: 'integer', enum: [1, 2, 3] }, problem: str, suggestion: str, sure: { type: 'string', enum: ['高', '中', '低'] } }) } }),
          system: `你是影片校對員。比對三張依時間順序的畫面與分鏡描述，只列出觀眾會注意到的真正問題；沒有問題就回傳空陣列，最多 5 筆。\n每個分鏡是一頁簡報，「版面」說明它的形式；文字、表格、圖表或圖片本來就可以沒有動作，不要當成問題。「說明與素材」是給製作者的參考，不必全部出現在畫面上。\n檢查：畫面是否清楚表達主題、說明或呈現方式中指定的動作是否正確、角色與表情是否正確、文字是否重疊或被切掉或看不清楚、畫面的數字與旁白是否矛盾。\n畫面是抽樣的，動作做到一半是正常的；最下方留白是字幕的位置。problem 說明看到什麼、應該是什麼；suggestion 用一句話說明怎麼改。使用繁體中文（台灣用語）。\n${DATA_NOTE}`,
          prompt: `三張畫面分別在第 ${L.map((i) => (at[i] / 1000).toFixed(1)).join('、')} 秒，分鏡全長 ${(dur / 1000).toFixed(1)} 秒。\n\n資料：\n${JSON.stringify({ 主題: s.summary, 版面: layoutName(s.layout), 說明與素材: s.note, 呈現方式: s.advice?.idea ?? '', 畫面文字: s.overlayText, 角色: who, 旁白: s.narration }, null, 1)}` });
        for (const x of ((a.data as any)?.findings ?? []).slice(0, 5)) if (typeof x.problem === 'string' && x.problem.trim()) add('picture', 'picture', ['高', '中', '低'].includes(x.sure) ? x.sure : '中', x.problem.trim().slice(0, 300), String(x.suggestion ?? '').trim().slice(0, 300), at[L[x.frame - 1] ?? 2]);
        seen = true;
      } catch (e) { signal.throwIfAborted(); if (!(e instanceof AiError)) throw e; skipped.push(`AI 沒有看畫面：${e.message}`); }
    }
  } catch (e) { signal.throwIfAborted(); skipped.push(`畫面沒有檢查完：${e instanceof AppError ? e.message : (e as Error).message.slice(0, 200)}`); }
  for (const n of numberIssues(s)) add('fact', numbersIn(s.narration).includes(n.n) ? 'voice' : 'picture', n.kind === 'mismatch' ? '高' : '低', n.message, n.kind === 'none' ? '若是事實數字，可以到分鏡補上出處；不是就略過' : '到分鏡確認出處的內容');
  return { findings, skipped, ai: seen };
}
