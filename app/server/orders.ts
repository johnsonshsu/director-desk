// 修改單：把使用者的說明交給 AI，換成「只動勾選軌道」的具體設定，再由後端逐項比對
import { randomUUID } from 'node:crypto';
import { cleanClip } from '../shared/clip.ts';
import { charCount, durationOf, hasPicture, MAX_OVERLAY, numberIssues, numbersIn, seconds, VISUAL_NAMES } from '../shared/rules.ts';
import { CHARTS, isLayout, isPage, layoutName, LAYOUTS, pageOf, pageProblem, screenText } from '../shared/page.ts';
import { captionsOf, saidOf } from '../shared/timing.ts';
import { cuesNow, pinAt } from '../shared/sound.ts';
import { voiceFor } from '../shared/voices.ts';
import type { AudioItem, ChangeOrder, ChangeSet, Clip, JobInput, Project, Region, Settings, SfxCue, Shot, TrackKind } from '../shared/types.ts';
import { AppError, now } from './files.ts';
import { context, DATA_NOTE, Rejected, type Plan } from './jobs.ts';
import { orderBase } from './projects.ts';
import { sfxText, stateOf } from './tracks.ts';

const str = { type: 'string' }, num = { type: 'number' }, bool = { type: 'boolean' }, arr = (items: object) => ({ type: 'array', items });
const obj = (properties: Record<string, object>) => ({ type: 'object', properties, required: Object.keys(properties), additionalProperties: false });
export const TRACK_NAMES: Record<TrackKind, string> = { voice: '人聲', picture: '畫面', sfx: '音效' };
const KINDS = Object.keys(TRACK_NAMES) as TrackKind[];

/** 依這個專案過去的製作時間估計；還沒有紀錄時用實測的一般值 */
function usual(p: Project, k: 'voice' | 'picture', cloud = false) {
  const L = p.shots.flatMap((s) => { const t = s.media[k]?.took; return t ? [t] : []; }).sort((a, b) => a - b);
  return L[Math.floor(L.length / 2)] ?? (k === 'picture' ? 45000 : cloud ? 5000 : 30000);
}
const placeOf = (r: Region) => `左 ${Math.round(r.x * 100)}%、上 ${Math.round(r.y * 100)}%、寬 ${Math.round(r.w * 100)}%、高 ${Math.round(r.h * 100)}%`;

type Input = Extract<JobInput, { kind: 'revise' }>;
export function revisePlan(p: Project, input: Input, audio: AudioItem[], settings: Pick<Settings, 'voice'>, model: string): Plan {
  const s = p.shots.find((x) => x.id === input.id) ?? (() => { throw new AppError(`找不到分鏡 ${input.id}`, 404); })(), note = String(input.note ?? '').trim(), tracks = KINDS.filter((k) => Array.isArray(input.tracks) && input.tracks.includes(k)), r = input.region;
  if (!note) throw new AppError('請先說明要改什麼');
  if (note.length > 1000) throw new AppError('修改說明太長，上限 1000 字');
  if (!tracks.length) throw new AppError('請先勾選要修改的軌道');
  if (r && !([r.x, r.y, r.w, r.h].every((v) => Number.isFinite(v) && v >= 0 && v <= 1) && r.w > 0 && r.h > 0)) throw new AppError('圈選範圍不正確');
  if (input.screenshot && !/^[\w-]+\.(png|jpe?g|webp)$/i.test(input.screenshot)) throw new AppError('截圖不正確');
  if (!p.finalized || s.storyboardStatus !== 'approved') throw new AppError(`${s.id} 的分鏡還沒審核通過，請先到分鏡確認`, 409);
  const page = isPage(s), photo = s.layout === 'image', PAGES = ['title', 'list', 'table', 'chart', 'steps'], v = s.media.voice, clip = s.visualType === 'animation' ? null : s.media.clip, st = stateOf(s, { schema: 1, voice: { active: 0, versions: [] }, picture: { active: 0, versions: [] }, clip, sound: s.media.sound }), dur = durationOf(s), from = voiceFor(p, s, settings).source, at = Math.round(Math.max(0, Math.min(dur, Number(input.at) || 0)));
  if (tracks.includes('voice') && !v) throw new AppError(`${s.id} 還沒有人聲`, 409);
  if (tracks.includes('picture') && !hasPicture(s)) throw new AppError(`${s.id} 還沒有${page ? '完整的版面內容' : s.visualType === 'animation' ? '動畫' : VISUAL_NAMES[s.visualType]}`, 409);
  const sec = (ms: number | null) => (ms === null ? -1 : Math.round(ms / 10) / 100), area = (x: Clip['zooms'][number]) => ({ from: sec(x.at), to: sec(x.to), x: x.x, y: x.y, w: x.w, h: x.h });
  const now0 = {
    voice: { db: st.voice, redo: false },
    picture: clip ? { start: sec(clip.start), end: sec(clip.end), fit: clip.fit, keepSound: clip.keepSound, soundDb: s.media.sound.clip, seconds: (s.durationMs ?? 0) / 1000, zooms: clip.zooms.map(area), marks: clip.marks.map((m) => ({ kind: m.kind, text: m.text, ...area(m) })), ...(photo && { overlayText: s.overlayText }) }
      : page ? { layout: s.layout, chart: s.chart, overlayText: s.overlayText, seconds: (s.durationMs ?? 0) / 1000 }
      : { instruction: '', overlayText: s.overlayText, seconds: (s.durationMs ?? 0) / 1000 },
    sfx: cuesNow(s).map((c) => ({ name: c.name, at: sec(c.at), db: c.db })),
  };
  const sounds = audio.filter((a) => a.kind === 'sfx'), box = { from: num, to: num, x: num, y: num, w: num, h: num };
  const part: Record<TrackKind, object> = {
    voice: obj({ db: num, redo: bool }),
    picture: clip ? obj({ start: num, end: num, fit: { type: 'string', enum: ['hold', 'speed'] }, keepSound: bool, soundDb: num, seconds: num, zooms: arr(obj(box)), marks: arr(obj({ kind: { type: 'string', enum: ['box', 'text', 'cover'] }, text: str, ...box })), ...(photo && { overlayText: arr(str) }) }) : page ? obj({ layout: { type: 'string', enum: PAGES }, chart: { type: 'string', enum: Object.keys(CHARTS) }, overlayText: arr(str), seconds: num }) : obj({ instruction: str, overlayText: arr(str), seconds: num }),
    sfx: arr(obj({ name: str, at: num, db: num })),
  };
  const guide: Record<TrackKind, string> = {
    voice: `voice：db 是人聲音量（-30～12，0 是原本大小）；redo 為 true 表示用同一段旁白重新產生人聲，只在唸得不好或唸錯時使用。${from === 'record' ? '這個分鏡是自己錄音，redo 必須是 false；需要重錄時寫在 outside。' : ''}旁白文字不能改，要改文字時寫在 outside。`,
    picture: clip ? `picture：${clip.kind === 'video' ? `start、end 是錄影的使用範圍（秒，錄影全長 ${sec(clip.srcMs)}）；fit 是錄影比分鏡短時的做法，hold 停在最後一格、speed 微調速度；` : 'start、end 都是 0；'}zooms 是放大的範圍、marks 是標示（box 框線、text 文字、cover 遮蓋）。x、y、w、h 是佔畫面的比例（0～1，左上角是 0,0）；from、to 是秒，從剪輯的起點算起，to 用 -1 表示直到結尾；放大的時間不可重疊。seconds 是分鏡長度，0 表示依旁白。原始檔不會被改動。${photo ? 'overlayText 是圖片旁邊的說明文字，一行一項，沒有就給空陣列。' : ''}`
      : page ? `picture：這個分鏡由導演台排版，字級、位置與顏色會自動決定，不能指定；使用者要求調整這些時寫在 outside。layout 是版面：${PAGES.map((k) => `${k}＝${LAYOUTS[k as 'list'].name}`).join('、')}。chart 是圖表種類：${Object.entries(CHARTS).map(([k, t]) => `${k}＝${t}`).join('、')}。overlayText 是改完後完整的畫面文字，一行一項；list、steps 寫「重點」或「重點 | 補充」，table 第一行是欄名、用 | 分欄，chart 每行「名稱 | 數值」。需要動畫時不要硬改，寫在 outside，請使用者到分鏡換版面。seconds 是分鏡長度，0 表示依旁白。`
      : `picture：instruction 寫給動畫工程師，具體說明要改什麼、改成什麼、在哪個時間與位置，其他部分保持不變；要能單獨看懂，不要寫「圈選處」；不必改動畫程式時給空字串。overlayText 是改完後完整的畫面文字清單${s.layout === 'text_animation' ? '，由導演台排在左側，只改這些文字時 instruction 給空字串' : ''}。seconds 是分鏡長度，0 表示依旁白。`,
    sfx: `sfx：改完後這個分鏡全部的音效，每個時刻一筆；沒有音效就給空陣列。name 只能用清單中的音效名稱；at 是開始時間（秒，從分鏡開頭算起）；db 是音量（-30～12，一般用 -3）。清單：${sounds.map((a) => `${a.name}${a.mood && `（${a.mood}）`}`).join('、') || '（沒有）'}。旁白各句開始的時間：${captionsOf(s.narration, saidOf(s, dur).times).map((c) => `${sec(c.at)} 秒「${c.text}」`).join('、') || '（沒有旁白）'}`,
  };
  const past = p.orders.filter((o) => o.shotId === s.id).slice(-3).map((o) => ({ 說明: o.instruction, 結果: { draft: '還沒確認', accepted: '套用中', rejected: '沒有採用', applied: '已套用' }[o.state], 修改: o.summary }));
  return {
    look: { shotId: s.id, at, region: r ?? null, screenshot: input.screenshot },
    system: `你是影片剪輯師，把使用者的修改說明換成一張「修改單」。只能修改指定的分鏡與勾選的軌道，其他一律不動。
- 每個勾選的軌道都要回傳「改完後的完整設定」；不需要改的欄位照抄目前的值。
- 只做使用者要求的事，不要順便改其他地方。
- 使用者的要求若需要更動沒有勾選的軌道、其他分鏡或旁白文字，不要硬改，寫在 outside，用一句話說明要到哪裡處理；沒有就給空字串。背景音樂是整部片的設定，要到「配樂與音效」頁面調整。
- summary 用一句話說明這次改了什麼，讓不懂剪輯的人看得懂。
- 不可加入旁白、說明、畫面文字與求證資料中沒有的數字，除非使用者明確寫出。
使用繁體中文（台灣用語）。
${DATA_NOTE}`,
    prompt: `${context(p)}

這次只能修改：${s.id} 的${tracks.map((k) => TRACK_NAMES[k]).join('、')}。shotId 必須是 ${s.id}。
${tracks.map((k) => guide[k]).join('\n')}

使用者的說明：${note}
說明時播放器停在第 ${(at / 1000).toFixed(1)} 秒（分鏡全長 ${(dur / 1000).toFixed(1)} 秒）。${r ? `圈選的範圍：${placeOf(r)}（畫面中的紅框，紅框本身不是影片內容）。` : ''}

資料：
${JSON.stringify({ 分鏡: { id: s.id, 版面: layoutName(s.layout), 主題: s.summary, 說明與素材: s.note, 呈現方式: s.advice?.idea ?? '', 旁白: s.narration, 畫面文字: s.overlayText }, 目前設定: Object.fromEntries(tracks.map((k) => [k, now0[k]])), 沒有勾選的軌道: Object.fromEntries(KINDS.filter((k) => !tracks.includes(k)).map((k) => [k, k === 'picture' ? s.summary : now0[k]])), 之前的修改: past }, null, 1)}`,
    schema: obj({ shotId: str, summary: str, outside: str, ...Object.fromEntries(tracks.map((k) => [k, part[k]])) }),
    read(d) {
      const extra = KINDS.filter((k) => d[k] !== undefined && !tracks.includes(k));
      if (d.shotId !== s.id) throw new Rejected(`只能修改 ${s.id}，不能修改 ${d.shotId}`);
      if (extra.length) throw new Rejected(`超出範圍：沒有勾選${extra.map((k) => TRACK_NAMES[k]).join('、')}`);
      const set: ChangeSet = {}, items: ChangeOrder['items'] = [], effects: string[] = [], put = (track: TrackKind, name: string, before: string, after: string) => { if (before !== after) items.push({ track, name, before, after }); };
      const db = (x: unknown, max = 12) => { if (typeof x !== 'number' || !Number.isFinite(x) || x < -30 || x > max) throw new Rejected(`音量要在 -30～${max} 之間`); return Math.round(x * 10) / 10; }, dbs = (x: number) => `${x > 0 ? '+' : ''}${x} dB`;
      const time = (x: unknown) => { if (typeof x !== 'number' || !Number.isFinite(x) || x < 0) throw new Rejected('時間不可以是負數'); return Math.round(x * 1000); };
      const after = structuredClone(s); let estimateMs = 0;
      const length = (x: unknown) => { const ms = time(x) || null; if (ms !== null && (ms < 1000 || ms > 120000)) throw new Rejected('分鏡長度要在 1～120 秒之間，或用 0 表示依旁白'); after.durationMs = ms; const n = durationOf(after); if (ms !== s.durationMs) put('picture', '分鏡長度', s.durationMs === null ? `依旁白（${seconds(dur)}）` : seconds(s.durationMs), ms === null ? `依旁白（${seconds(n)}）` : seconds(ms)); if (n !== dur && p.shots.at(-1) !== s) effects.push(`後面的分鏡會往${n > dur ? '後' : '前'}移 ${seconds(Math.abs(n - dur))}，內容不變`); return ms; };
      if (tracks.includes('voice')) {
        const x = d.voice, redo = x.redo === true; set.voice = { db: db(x.db), redo };
        if (redo && from === 'record') throw new Rejected('這個分鏡是自己錄音，不能由程式重新產生');
        put('voice', '人聲音量', dbs(st.voice), dbs(set.voice.db));
        if (redo) { put('voice', '人聲', `第 ${v!.version} 版`, '用同一段旁白重新產生一版'); effects.push(clip?.kind === 'video' ? '人聲長度可能改變。錄影會配合新的長度，後面的分鏡只平移時間' : '人聲長度可能改變。畫面會依新的旁白時間重新配速，動畫內容不變；後面的分鏡只平移時間'); estimateMs += usual(p, 'voice', from === 'cloud'); }
      }
      const lines0 = (L: string[]) => L.map((t) => `「${t}」`).join('、') || '（無）';
      /** 檢查改完後的畫面文字；沒有根據的數字與放不下的內容都退回 */
      const words = (raw: string[], shape: Partial<Shot> = {}) => {
        const L = raw.map((t) => t.replace(/\s*\n\s*/g, ' ').trim()).filter(Boolean), to = { ...s, ...shape, overlayText: L }, known = numbersIn([s.narration, note, s.summary, s.note, ...s.overlayText, ...s.sources.flatMap((y) => [y.claim, y.quote, y.calc])].join('\n')), made = numbersIn(screenText(to).join('\n')).filter((n) => !known.includes(n)), why = L.length > 12 ? '畫面文字最多 12 行' : pageProblem(to, s.characters.length);
        if (made.length) throw new Rejected(`畫面文字出現沒有根據的數字：${made.join('、')}`); if (why) throw new Rejected(why);
        after.overlayText = L; Object.assign(after, shape); const bad = numberIssues(after).filter((n) => !numberIssues(s).some((y) => y.n === n.n)); if (bad.length) effects.push(`提醒：${bad.map((n) => n.message).join('；')}。若是事實數字，可以到分鏡補上出處`);
        return L;
      };
      if (tracks.includes('picture') && clip) {
        const x = d.picture, span = (y: any) => ({ at: time(y.from), to: y.to < 0 ? null : time(y.to), x: y.x, y: y.y, w: y.w, h: y.h }); let c: Clip;
        try { c = cleanClip({ ...clip, start: time(x.start), end: time(x.end), fit: x.fit, keepSound: x.keepSound, zooms: x.zooms.map(span), marks: x.marks.map((m: any) => ({ kind: m.kind, text: m.text, ...span(m) })) }, clip); } catch (e) { if (e instanceof TypeError) throw e; throw new Rejected((e as Error).message); }
        const soundDb = db(x.soundDb, 0), durationMs = length(x.seconds), marks = (y: Clip) => y.marks.map((m) => ({ box: '框線', text: `文字「${m.text}」`, cover: '遮蓋' })[m.kind]).join('、') || '沒有', zooms = (y: Clip) => y.zooms.map((z) => `${sec(z.at)}–${z.to === null ? '結尾' : sec(z.to)} 秒`).join('、') || '沒有', J = JSON.stringify;
        set.picture = { instruction: '', ...(J(c) !== J(clip) && { clip: c }), ...(soundDb !== s.media.sound.clip && { db: soundDb }), ...(durationMs !== s.durationMs && { durationMs }) };
        if (photo) { const L = words(x.overlayText); if (J(L) !== J(s.overlayText)) { set.picture.overlayText = L; put('picture', '說明文字', lines0(s.overlayText), lines0(L)); } }
        put('picture', '使用範圍', `${sec(clip.start)}–${sec(clip.end)} 秒`, `${sec(c.start)}–${sec(c.end)} 秒`);
        if (J(c.zooms) !== J(clip.zooms)) items.push({ track: 'picture', name: '放大', before: zooms(clip), after: zooms(c) === zooms(clip) ? `${zooms(c)}（位置改變）` : zooms(c) });
        if (J(c.marks) !== J(clip.marks)) items.push({ track: 'picture', name: '標示', before: marks(clip), after: marks(c) === marks(clip) ? `${marks(c)}（位置或時間改變）` : marks(c) });
        put('picture', '長度不同時', { hold: '停在最後一格', speed: '微調速度' }[clip.fit], { hold: '停在最後一格', speed: '微調速度' }[c.fit]);
        put('picture', '錄影原音', clip.keepSound ? `保留 ${dbs(s.media.sound.clip)}` : '不使用', c.keepSound ? `保留 ${dbs(soundDb)}` : '不使用');
      } else if (tracks.includes('picture') && page) {
        const x = d.picture; if (!isLayout(x.layout) || !PAGES.includes(x.layout)) throw new Rejected('版面不正確');
        const L = words(x.overlayText, { layout: x.layout, chart: x.chart }), durationMs = length(x.seconds), name = (y: Pick<Shot, 'layout' | 'chart'>) => (y.layout === 'chart' ? `圖表：${CHARTS[y.chart]}` : layoutName(y.layout));
        put('picture', '版面', name(s), name({ layout: x.layout, chart: x.chart })); put('picture', '畫面文字', lines0(s.overlayText), lines0(L));
        set.picture = { instruction: '', ...(x.layout !== s.layout && { layout: x.layout }), ...(x.chart !== s.chart && { chart: x.chart }), ...(JSON.stringify(L) !== JSON.stringify(s.overlayText) && { overlayText: L }), ...(durationMs !== s.durationMs && { durationMs }) };
      } else if (tracks.includes('picture')) {
        const x = d.picture, text: string[] = x.overlayText.map((t: string) => t.trim()).filter(Boolean), long = text.find((t) => t.split(/[|｜：]/).some((y) => charCount(y) > MAX_OVERLAY)); let instruction = String(x.instruction).trim().slice(0, 2000);
        if (long || text.length > 6) throw new Rejected(long ? `畫面文字「${long}」超過 ${MAX_OVERLAY} 字` : '畫面文字最多 6 行');
        words(x.overlayText);
        const changed = JSON.stringify(text) !== JSON.stringify(s.overlayText), durationMs = length(x.seconds);
        put('picture', '畫面文字', lines0(s.overlayText), lines0(text));
        if (instruction) put('picture', '動畫', '目前的畫面', instruction);
        // 「文字加動畫」的文字由導演台排版，不必改寫動畫
        if (changed && !pageOf(s)) instruction = `${instruction}\n畫面文字由 ${lines0(s.overlayText)} 改成 ${lines0(text)}。`.trim();
        // 工程師看不到圈選與播放位置，一併寫清楚
        if (instruction) instruction += `\n（使用者說明時停在第 ${(at / 1000).toFixed(1)} 秒${r ? `；圈選的範圍：${placeOf(r)}` : ''}）`;
        set.picture = { instruction, ...(changed && { overlayText: text }), ...(durationMs !== s.durationMs && { durationMs }) };
        if (instruction) { effects.push('AI 會改寫這個分鏡的動畫程式，通過檢查後存成新的一版'); estimateMs += usual(p, 'picture'); }
      }
      if (tracks.includes('sfx')) {
        if (!Array.isArray(d.sfx) || d.sfx.length > 20) throw new Rejected('一個分鏡最多 20 個音效');
        const cur = cuesNow(s), end = durationOf(after), used = new Set<SfxCue>(), cues = d.sfx.map((x: any): SfxCue => {
          const at = time(x.at), level = db(x.db), same = cur.find((c) => !used.has(c) && c.name === x.name && Math.abs(c.at - at) < 60);
          // 時間沒改的音效，仍跟著原本的那個字
          if (same) { used.add(same); return { ...s.sfx![cur.indexOf(same)], db: level }; }
          const a = sounds.find((y) => y.name === x.name) ?? cur.find((c) => c.name === x.name); if (!a) throw new Rejected(`音效清單中沒有「${x.name}」`);
          if (at >= end) throw new Rejected(`音效的開始時間超出分鏡長度（${sec(end)} 秒）`);
          return { id: a.id, name: a.name, db: level, ...pinAt(after, at, end) };
        });
        set.sfx = { cues }; put('sfx', '音效', sfxText({ cues: cur }), sfxText({ cues: cuesNow(after, cues) }));
      }
      // 沒有改變的軌道不列入，套用時也不會去動
      for (const k of tracks) if (!items.some((i) => i.track === k)) delete set[k];
      const outside = String(d.outside ?? '').trim().slice(0, 500), summary = String(d.summary ?? '').trim().slice(0, 300);
      if (!items.length && !outside) throw new Rejected('沒有任何修改。請依說明提出修改，或在 outside 說明為什麼不能改');
      if (items.length && !summary) throw new Rejected('summary 不可空白');
      return { kind: 'revise', order: { id: randomUUID(), at: now(), shotId: s.id, tracks, atMs: at, ...(r && { region: r }), ...(input.screenshot && { screenshot: input.screenshot }), instruction: note, model, summary, outside, items, effects, estimateMs, set, base: orderBase(s), state: items.length ? 'draft' : 'rejected', done: [], error: '' } };
    },
  };
}
