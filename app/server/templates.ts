// 範本：把專案的設定、結構與動畫元件存成 .dtpl（ZIP），並套用到其他專案。
// 範本檔可能來自別人，因此匯入時只取認得的欄位、逐一檢查，再用整理後的內容重新打包；裡面的動畫程式只給 AI 參考，不會直接執行
import { createHash, randomUUID } from 'node:crypto';
import { readdir, readFile, stat } from 'node:fs/promises';
import { extname, join } from 'node:path';
import { PROJECT_TYPES } from '../shared/rules.ts';
import { isLayout, motionLines, oldOf, upgradeShot, visualOf } from '../shared/page.ts';
import { gestureOf, GLASSES, HAIRS, MOVE_KEYS, WEARS } from '../stage/figure.js';
import { PROJECT_SCHEMA } from '../shared/types.ts';
import { castVoice, isGender, lookKey } from '../shared/voices.ts';
import type { Applied, AudioItem, CastPose, Character, ExportRequest, Expression, Fit, Font, FontSet, Gesture, Motion, Moves, ProjectType, Shot, SkeletonShot, Style, Template, TemplateInfo, TemplatePart, VoiceChoice } from '../shared/types.ts';
import { isVoice } from './azure.ts';
import { AppError, inside, now, toTrash, writeAtomic } from './files.ts';
import type { LibraryStore } from './library.ts';
import type { ProjectStore, TemplateSet } from './projects.ts';
import { hash } from './tracks.ts';
import { EXT, looksRight } from './upload.ts';
import { type Files, unzip, zip } from './zip.ts';

export const PARTS: TemplatePart[] = ['style', 'fonts', 'characters', 'bounds', 'structure', 'animations', 'audio'];
export const MAX_BYTES = 300e6;
/** 表情用到的每一張圖都換成新的檔名 */
const eachPic = async <T extends Pick<Expression, 'image' | 'moves'>>(e: T, f: (name: string) => Promise<string>): Promise<T> => (!e.image ? e : { ...e, image: await f(e.image), ...(e.moves && { moves: Object.fromEntries(await Promise.all(Object.entries(e.moves).map(async ([k, v]) => [k, await f(v)]))) as Moves }) });
const ALLOW = /^(template\.json|files\/[a-f0-9]{64}\.(png|jpe?g|webp|svg|ttf|otf|mp3|wav|m4a|ogg|flac)|animations\/\d{3}\.js)$/, MAX_CODE = 100000;
const BUILTIN = Object.keys(PROJECT_TYPES) as ProjectType[], NAMES: Record<string, string> = { 1: '專業知識教學', 2: '工作宣導片', 3: '系統操作教學片' };
const sha = (b: Buffer) => createHash('sha256').update(b).digest('hex');
const quote = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** 對時用的詞取自旁白，放進範本前換成編號，講稿內容才不會跟著流出 */
export const scrub = (code: string, cues: string[]) => cues.map((c, i) => [c, `〔對時點 ${i + 1}〕`] as const).filter(([c]) => c).sort((a, b) => b[0].length - a[0].length).reduce((s, [c, mark]) => s.replace(new RegExp(`(['"\`])${quote(c)}\\1`, 'g'), (_m, q) => `${q}${mark}${q}`), code);

/* ---------- 檢查範本內容 ---------- */
type Raw = Record<string, any>;
const wrong = (what: string): never => { throw new AppError(`範本內容不正確：${what}`, 422); };
const obj = (v: unknown, what: string): Raw => (v && typeof v === 'object' && !Array.isArray(v) ? v as Raw : wrong(what));
const arr = (v: unknown, what: string, max: number): unknown[] => (Array.isArray(v) && v.length <= max ? v : wrong(what));
const str = (v: unknown, what: string, max = 500) => (typeof v === 'string' && v.length <= max ? v.replace(/[\u0000-\u0008\u000b-\u001f]/g, '').trim() : wrong(what));
const need = (v: unknown, what: string, max = 80) => str(v, what, max) || wrong(`${what}是空的`);
const color = (v: unknown, what: string): string => (typeof v === 'string' && /^#[0-9a-f]{6}$/i.test(v) ? v : wrong(`${what}的顏色`));
const texts = (v: unknown, what: string) => [...new Set(arr(v, what, 100).map((x) => str(x, what, 200)).filter(Boolean))];

/** 只留下認得的欄位；files 裡沒被引用的檔案也會丟掉 */
export function cleanTemplate(input: unknown, files: Files): { t: Template; files: Files } {
  const r = obj(input, '格式'), used: Files = new Map();
  if (r.kind !== 'director-template' || !(r.schema >= 1)) wrong('不是導演台的範本');
  if (r.schema > PROJECT_SCHEMA) throw new AppError('這個範本由較新版的導演台建立，請更新程式後再匯入', 409);
  if (!(r.type in PROJECT_TYPES)) wrong('影片類型');
  const file = (v: unknown, kind: 'image' | 'font' | 'audio', what: string): string | undefined => {
    if (v === undefined || v === null || v === '') return undefined;
    const name = String(v), data = files.get(name), ext = extname(name).toLowerCase();
    if (!data || !name.startsWith('files/') || !EXT[kind].includes(ext)) return wrong(`${what}的檔案`);
    if (sha(data) !== name.slice(6, 70) || !looksRight(ext, data.subarray(0, 4096))) wrong(`${what}的檔案內容不符`);
    used.set(name, data); return name;
  };
  const voice = (v: any): VoiceChoice | undefined => (v && ['record', 'local', 'cloud'].includes(v.source) && (v.source === 'cloud' ? isVoice(String(v.speaker)) : /^\w{0,40}$/.test(String(v.speaker))) ? { source: v.source, speaker: v.source === 'record' ? '' : String(v.speaker) } : undefined);
  const style = (v: unknown): Style => { const s = obj(v, '風格'), p = obj(s.palette, '風格'), c = (k: string) => color(p[k], '風格'), x = (k: string) => str(s[k] ?? '', '風格'); return { id: str(s.id ?? '', '風格', 60), name: need(s.name, '風格名稱', 60), use: x('use'), palette: { main: c('main'), light: c('light'), deep: c('deep'), paper: c('paper'), accent: c('accent'), ink: c('ink'), good: c('good'), bad: c('bad') }, look: x('look'), light: x('light'), camera: x('camera'), transition: x('transition'), rhythm: x('rhythm'), forbid: x('forbid') }; };
  const font = (v: unknown): Font => { const f = obj(v, '字體'), family = need(f.family, '字體名稱'), at = file(f.file, 'font', '字體'); if (!/^[\p{L}\p{N} ._-]+$/u.test(family)) wrong('字體名稱'); return { id: str(f.id ?? '', '字體', 60), name: need(f.name, '字體名稱'), family, license: str(f.license ?? '', '字體授權'), ...(at && { file: at }) }; };
  const character = (v: unknown): Character => {
    const c = obj(v, '角色'), l = obj(c.look, '角色'), k = (n: string) => color(l[n], '角色'), say = voice(c.voice), gender = isGender(c.gender) ? c.gender : undefined, movesOf = (v: unknown): Moves => Object.fromEntries(MOVE_KEYS.flatMap((k) => { const m = file(obj(v, '角色圖片')[k], 'image', '角色圖片'); return m ? [[k, m]] : []; })), fitOf = (f: unknown) => (Array.isArray(f) && f.length === 7 && f.every((n) => Number.isFinite(n) && n >= 0 && n < 100000) && f[0] > 0 && f[1] > 0 && f[4] > f[2] && f[5] > f[3] ? { fit: f as Fit } : {}), L = arr(c.expressions, '角色表情', 40).map((e) => { const y = obj(e, '角色表情'), image = file(y.image, 'image', '角色圖片'); return { name: need(y.name, '表情名稱', 40), base: str(y.base ?? '平常', '表情', 40), ...(image && { image }), ...(image && y.moves && { moves: movesOf(y.moves) }), ...(image && fitOf(y.fit)) }; });
    const poses = arr(c.poses ?? [], '角色姿勢', 30).map((e): CastPose => { const y = obj(e, '角色姿勢'); return { name: need(y.name, '姿勢名稱', 40), use: str(y.use ?? '', '姿勢的適用時機', 200), image: file(y.image, 'image', '角色圖片') ?? wrong('角色姿勢的圖片'), ...(y.moves && { moves: movesOf(y.moves) }), ...fitOf(y.fit) }; });
    if (!L.length) wrong('角色沒有表情');
    const pick = (n: string, all: object) => (typeof l[n] === 'string' && Object.hasOwn(all, l[n]) ? { [n]: l[n] } : {});
    return { id: need(c.id, '角色', 60), name: need(c.name, '角色名稱', 60), role: str(c.role ?? '', '角色'), desc: str(c.desc ?? '', '角色'), forbid: str(c.forbid ?? '', '角色'), look: { skin: k('skin'), hair: k('hair'), coat: k('coat'), shirt: k('shirt'), long: l.long === true, ...pick('style', HAIRS), ...pick('wear', WEARS), ...pick('glasses', GLASSES), ...(typeof l.lash === 'boolean' && { lash: l.lash }) }, expressions: L, ...(gender && { gender }), ...(say && { voice: say }), ...(c.body === 'full' && { body: 'full' as const }), ...(poses.length && { poses }) };
  };
  const sound = (v: unknown): AudioItem => { const a = obj(v, '音檔'), at = file(a.file, 'audio', '音檔'), url = str(a.sourceUrl ?? '', '音檔來源', 2000); return { id: need(a.id, '音檔', 60), kind: a.kind === 'music' || a.kind === 'sfx' ? a.kind : wrong('音檔類型'), name: need(a.name, '音檔名稱', 100), mood: str(a.mood ?? '', '音檔'), seconds: a.seconds >= 0 && a.seconds < 36000 ? Number(a.seconds) : 0, bpm: a.bpm > 0 && a.bpm < 1000 ? Number(a.bpm) : null, file: at ?? '', sourceUrl: /^https?:\/\//i.test(url) ? url : '', license: str(a.license ?? '', '音檔授權') }; };

  const t: Template = { kind: 'director-template', schema: PROJECT_SCHEMA, name: need(r.name, '名稱'), note: str(r.note ?? '', '說明'), type: r.type, createdAt: Number.isNaN(Date.parse(r.createdAt)) ? '' : new Date(r.createdAt).toISOString() };
  if (r.style) t.style = style(r.style);
  if (r.fonts) { const f = obj(r.fonts, '字體'); t.fonts = { title: font(f.title), body: font(f.body), number: font(f.number) }; }
  if (r.characters) { t.characters = arr(r.characters, '角色', 40).map(character); if (new Set(t.characters.map((c) => c.id)).size !== t.characters.length) wrong('角色重複'); }
  if (r.noCharacters === true && !t.characters?.length) t.noCharacters = true;
  if (r.bounds) { const b = obj(r.bounds, '邊界'); t.bounds = { never: texts(b.never, '邊界'), free: texts(b.free, '邊界'), rules: texts(b.rules, '規則') }; }
  if (r.audio) t.audio = arr(r.audio, '音檔', 300).map(sound);
  if (r.animations) t.animations = arr(r.animations, '動畫元件', 300).map((v, i) => {
    const a = obj(v, '動畫元件'), from = String(a.file), data = files.get(from), to = `animations/${String(i + 1).padStart(3, '0')}.js`;
    if (!data || !from.startsWith('animations/') || data.length > MAX_CODE) return wrong('動畫元件的檔案');
    const code = data.toString('utf8'); if (code.includes('\ufffd') || !/export\s+function\s+draw\s*\(/.test(code)) wrong('動畫元件不是動畫程式');
    used.set(to, data); return { name: need(a.name, '動畫元件名稱', 200), file: to };
  });
  if (r.structure) {
    const s = obj(r.structure, '分鏡結構'), chapters = arr(s.chapters, '章節', 60).map((c) => need(c, '章節名稱', 60)); if (!chapters.length) wrong('沒有章節');
    t.structure = { chapters, shots: arr(s.shots, '分鏡', 300).map((v): SkeletonShot => {
      const x = obj(v, '分鏡'), n = Number(x.animation), m = x.motion === undefined ? {} : obj(x.motion, '分鏡'), g = (k: string) => str(m[k] ?? '', '分鏡', 500);
      if (!Number.isInteger(x.chapter) || x.chapter < 0 || x.chapter >= chapters.length) wrong('分鏡的章節');
      // 第 1 版範本沒有版面，由畫面類型換算
      const old = x.layout === undefined ? upgradeShot<Partial<Shot> & { motion: Motion }>({ visualType: ['animation', 'screen_recording', 'image'].includes(x.visualType) ? x.visualType : wrong('分鏡的畫面類型'), summary: str(x.summary ?? '', '分鏡'), motion: { subject: g('subject'), from: g('from'), to: g('to'), how: g('how') } }) : null, layout = old ? old.layout! : x.layout;
      if (layout !== 'auto' && !isLayout(layout)) wrong('分鏡的版面');
      return { chapter: x.chapter, layout, chart: ['line', 'pie'].includes(x.chart) ? x.chart : 'bar', summary: str(x.summary ?? '', '分鏡'), idea: str(x.idea ?? '', '分鏡', 600), note: old?.note ?? '', durationMs: x.durationMs >= 1000 && x.durationMs <= 120000 ? Math.round(x.durationMs) : null, characters: arr(x.characters ?? [], '分鏡的角色', 10).map((c) => { const y = obj(c, '分鏡的角色'); return { characterId: str(y.characterId, '分鏡的角色', 60), expression: str(y.expression, '分鏡的角色', 40), ...(gestureOf(y.gesture) && { gesture: gestureOf(y.gesture) as Gesture }), ...(y.pose && { pose: str(y.pose, '分鏡的角色', 40) }) }; }), ...(x.sfx && { sfx: str(x.sfx, '分鏡的音效', 60) }), animation: Number.isInteger(n) && n >= 0 && n < (t.animations?.length ?? 0) ? n : -1 };
    }) };
  }
  // 以前的範本把音樂放在各分鏡，改用最多分鏡使用的那一首當整部片的背景音樂
  const old = (Array.isArray(r.structure?.shots) ? r.structure.shots : []).map((x: any) => x?.music).filter((x: unknown) => typeof x === 'string' && x) as string[], most = [...new Set(old)].sort((a, b) => old.filter((x) => x === b).length - old.filter((x) => x === a).length)[0], m = r.music ? obj(r.music, '背景音樂') : most ? { id: most, db: 0 } : null;
  if (m && t.audio?.some((a) => a.id === m.id && a.kind === 'music')) t.music = { id: m.id, db: Number.isFinite(m.db) ? Math.max(-30, Math.min(12, m.db)) : 0 };
  return { t, files: used };
}
const pack = (t: Template, files: Files) => zip(new Map([['template.json', Buffer.from(JSON.stringify(t, null, 1))], ...files]));
function open(b: Buffer) {
  const files = unzip(b, { allow: ALLOW, maxFiles: 1500, maxBytes: MAX_BYTES }), raw = files.get('template.json'); if (!raw) throw new AppError('無法讀取這個範本檔：不是範本檔', 415);
  let v: unknown; try { v = JSON.parse(raw.toString('utf8')); } catch { wrong('格式'); }
  return cleanTemplate(v, files);
}
function infoOf(id: string, t: Template, size: number, builtin = false): TemplateInfo {
  const fonts = t.fonts && [...new Map(Object.values(t.fonts).map((f: Font) => [f.name, f])).values()];
  return { id, builtin, name: t.name, note: t.note, type: t.type, createdAt: t.createdAt, size, ...(t.style && { style: t.style }), ...(fonts && { fonts: fonts.map((f) => ({ name: f.name, file: !!f.file })) }), ...(t.characters?.length && { characters: t.characters.map((c) => ({ name: c.name, role: c.role })) }), ...(t.noCharacters && { noCharacters: true }), ...(t.bounds && { bounds: t.bounds }), ...(t.structure && { structure: { chapters: t.structure.chapters, shots: t.structure.shots.length } }), ...(t.animations?.length && { animations: t.animations.map((a) => a.name) }), ...(t.audio?.length && { audio: t.audio.map((a) => ({ name: a.name, kind: a.kind, file: !!a.file, license: a.license })) }) };
}

export class Templates {
  dir: string; lib: LibraryStore; store: ProjectStore;
  /** 已讀過的範本資訊；檔名就是內容的雜湊，內容不會改變 */
  #known = new Map<string, TemplateInfo>();
  /** 套用範本會修改素材庫，因此一次只做一件 */
  #turn: Promise<unknown> = Promise.resolve();
  constructor(dataDir: string, lib: LibraryStore, store: ProjectStore) { this.dir = join(dataDir, 'templates'); this.lib = lib; this.store = store; }

  file(id: string) { if (!/^[a-f0-9]{16}$/.test(id)) throw new AppError('找不到這個範本', 404); return join(this.dir, `${id}.dtpl`); }
  #builtin(n: string): Template {
    const type = NAMES[n] as ProjectType | undefined, d = type && BUILTIN.includes(type) && PROJECT_TYPES[type]; if (!type || !d) throw new AppError('找不到這個範本', 404);
    const style = this.lib.library.styles.find((s) => s.id === d.styleHint);
    return { kind: 'director-template', schema: PROJECT_SCHEMA, name: type, note: `${d.visual}。`, type, createdAt: '', ...(style && { style }), bounds: { never: [...d.never], free: [...d.free], rules: [] }, structure: { chapters: [...d.structure], shots: [] } };
  }
  async #load(id: string): Promise<{ t: Template; files: Files; builtin: boolean }> {
    if (id.startsWith('std-')) return { t: this.#builtin(id.slice(4)), files: new Map(), builtin: true };
    return { ...open(await readFile(this.file(id)).catch(() => { throw new AppError('找不到這個範本', 404); })), builtin: false };
  }
  async list(): Promise<TemplateInfo[]> {
    const mine = await Promise.all((await readdir(this.dir).catch(() => [])).filter((n) => /^[a-f0-9]{16}\.dtpl$/.test(n)).map(async (n): Promise<TemplateInfo> => {
      const id = n.slice(0, 16), hit = this.#known.get(id); if (hit) return hit;
      try { const b = await readFile(join(this.dir, n)), i = infoOf(id, open(b).t, b.length); this.#known.set(id, i); return i; } catch (e) { return { id, builtin: false, name: n, note: '', type: '專業知識教學', createdAt: '', size: 0, error: (e as Error).message }; }
    }));
    return [...Object.keys(NAMES).map((n) => infoOf(`std-${n}`, this.#builtin(n), 0, true)), ...mine.sort((a, b) => b.createdAt.localeCompare(a.createdAt))];
  }
  async #save(t: Template, files: Files) {
    const b = pack(t, files); if (b.length > MAX_BYTES) throw new AppError('範本超過 300 MB，請取消附上音檔或字體檔', 413);
    const id = sha(b).slice(0, 16), i = infoOf(id, t, b.length); await writeAtomic(this.file(id), b); this.#known.set(id, i); return i;
  }
  /** 匯入後只是放進清單，還沒套用任何內容 */
  import(b: Buffer) { const { t, files } = open(b); return this.#save(t, files); }
  async remove(id: string) { await toTrash(join(this.lib.dir, 'trash'), this.file(id), `${id}.dtpl`).catch((e) => { throw e.code === 'ENOENT' ? new AppError('找不到這個範本', 404) : e; }); this.#known.delete(id); }

  /* ---------- 匯出 ---------- */
  async export(q: ExportRequest): Promise<TemplateInfo> {
    const p = await this.store.get(String(q.folder)), on = (k: TemplatePart) => q.parts.includes(k), files: Files = new Map(), n = p.snapshot;
    const name = String(q.name ?? '').trim(); if (!name || name.length > 80) throw new AppError('請輸入範本名稱，最多 80 字');
    if (!Array.isArray(q.parts) || !q.parts.some((k) => PARTS.includes(k))) throw new AppError('請至少選擇一項內容');
    const add = async (at: string, what: string) => { const b = await readFile(at).catch(() => { throw new AppError(`找不到${what}的檔案，請重新匯入，或取消勾選`, 409); }), f = `files/${sha(b)}${extname(at).toLowerCase()}`; files.set(f, b); return f; };
    const t: Template = { kind: 'director-template', schema: PROJECT_SCHEMA, name, note: String(q.note ?? '').trim().slice(0, 500), type: p.type, createdAt: now() };
    if (on('style') && n.style) t.style = n.style;
    if (on('fonts') && n.fonts) {
      const F = {} as FontSet;
      for (const k of ['title', 'body', 'number'] as const) {
        const { file, ...f } = n.fonts[k]; F[k] = f;
        if (!file || !q.fontFiles) continue;
        // 以設定頁目前填的授權為準，填好後不必重新選字體
        const license = this.lib.library.fonts.find((x) => x.id === f.id)?.license || f.license; if (!license.trim()) throw new AppError(`字體「${f.name}」還沒填授權，不能附上字體檔。請先到「設定 → 字體」填寫`, 409);
        F[k] = { ...f, license, file: await add(inside(this.lib.filesDir, file), `字體「${f.name}」`) };
      }
      t.fonts = F;
    }
    if (on('characters')) { if (p.noCharacters) t.noCharacters = true; t.characters = await Promise.all(n.characters.map(async (c) => ({ ...c, expressions: await Promise.all(c.expressions.map(async (e) => eachPic(e, (f) => add(inside(p.path, 'snapshot', f), `角色「${c.name}」`)))), ...(c.poses && { poses: await Promise.all(c.poses.map((e) => eachPic(e, (f) => add(inside(p.path, 'snapshot', f), `角色「${c.name}」`)))) }) }))); }
    if (on('bounds')) t.bounds = p.bounds;
    const anim = new Map<string, number>();
    if (on('animations')) {
      t.animations = [];
      for (const s of p.shots) {
        const v = s.visualType === 'animation' ? s.media.picture : null, from = v ? join(p.path, 'shots', s.id, v.file) : s.component && p.components.some((c) => c.id === s.component) ? join(p.path, 'components', `${s.component}.js`) : ''; if (!from) continue;
        const code = Buffer.from(scrub(await readFile(from, 'utf8').catch(() => { throw new AppError(`找不到 ${s.id} 的動畫檔`, 409); }), v?.cues ?? [])); if (code.length > MAX_CODE) continue;
        const f = `animations/${String(t.animations.length + 1).padStart(3, '0')}.js`; files.set(f, code); anim.set(s.id, t.animations.length); t.animations.push({ name: s.summary || s.id, file: f });
      }
    }
    if (on('audio')) {
      const ids = new Set(p.shots.flatMap((s) => (s.sfx ?? []).map((c) => c.id))); if (p.music.pick) { ids.add(p.music.pick.id); t.music = { id: p.music.pick.id, db: p.music.db }; } t.audio = [];
      for (const a of this.lib.library.audio) if (ids.has(a.id)) t.audio.push({ ...a, file: q.audioFiles ? await add(inside(this.lib.filesDir, a.file), `音檔「${a.name}」`) : '' });
    }
    // 講稿、出處與螢幕文字不放進範本；有旁白的分鏡，長度由新的旁白決定
    if (on('structure')) t.structure = { chapters: p.chapters.map((c) => c.name), shots: p.shots.map((s) => ({ chapter: p.chapters.findIndex((c) => c.id === s.chapterId), layout: s.layout, chart: s.chart, summary: s.summary, idea: s.advice?.idea || (oldOf(s) ? motionLines(oldOf(s)!.motion).join('；').slice(0, 600) : ''), note: '', durationMs: s.narration.trim() ? null : s.durationMs, /* 換姿勢綁定旁白的字，範本不帶旁白，因此不附上 */ characters: s.characters.map(({ turns: _t, ...c }) => c), animation: anim.get(s.id) ?? -1 })) };
    // 和匯入走同一套檢查：只寫出認得的欄位，也確認之後匯得回來
    const c = cleanTemplate(JSON.parse(JSON.stringify(t)), files);
    if ([...c.files.values()].reduce((a, b) => a + b.length, 0) > MAX_BYTES * 0.98) throw new AppError('範本超過 300 MB，請取消附上音檔或字體檔', 413);
    return this.#save(c.t, c.files);
  }

  /* ---------- 套用 ---------- */
  /** 新增專案並套用範本 */
  create = (id: string, name: string, parts: TemplatePart[], code?: string) => this.#once(async () => { await this.store.checkCode(code); const { t, files, builtin } = await this.#load(id), r = await this.#adopt(t, files, parts), p = await this.store.create(name, t.type, code); return { project: await this.store.applyTemplate(p.folder, r.set, !builtin && parts.includes('bounds')), notes: r.notes }; });
  /** 套用到現有專案；先自動存一版 */
  apply = (id: string, folder: string, parts: TemplatePart[]) => this.#once(async () => {
    const { t, files } = await this.#load(id), p = await this.store.get(folder);
    if (parts.includes('structure') && t.structure && p.shots.length) throw new AppError('這個專案已經有分鏡，不能套用章節與分鏡結構', 409);
    const r = await this.#adopt(t, files, parts); await this.store.saveVersion(folder, `套用「${t.name}」之前`, '套用範本前自動儲存', true);
    return { project: await this.store.applyTemplate(folder, r.set, false), notes: r.notes };
  });
  #once(fn: () => Promise<Applied>): Promise<Applied> { const r = this.#turn.then(fn, fn); this.#turn = r.catch(() => {}); return r; }

  /** 把範本的角色、風格、字體與音檔對應到這台電腦的素材庫；沒有的才新增 */
  async #adopt(t: Template, files: Files, parts: TemplatePart[]): Promise<{ set: TemplateSet; notes: string[] }> {
    if (!Array.isArray(parts) || !parts.some((k) => PARTS.includes(k))) throw new AppError('請至少選擇一項要套用的內容');
    const L = this.lib.library, on = (k: TemplatePart) => parts.includes(k), notes: string[] = [], set: TemplateSet = {}, id = () => randomUUID().slice(0, 8);
    const fresh = (names: string[], name: string) => { let n = name; for (let i = 1; names.includes(n); i++) n = `${name}（${t.name}${i > 1 ? ` ${i}` : ''}）`; return n; };
    const put = async (ref: string) => { const name = `${ref.slice(6, 38)}${extname(ref)}`, at = inside(this.lib.filesDir, name); if (!(await stat(at).catch(() => null))) await writeAtomic(at, files.get(ref)!); return name; };
    const sums = new Map<string, string>(), sum = async (f?: string) => { if (!f) return ''; if (!sums.has(f)) sums.set(f, await readFile(inside(this.lib.filesDir, f)).then(sha, () => '')); return sums.get(f)!; };
    let changed = false;
    if (on('style') && t.style) {
      const { id: _i, name: _n, ...v } = t.style, hit = L.styles.find(({ id: _a, name: _b, ...x }) => hash(Object.entries(x).sort()) === hash(Object.entries(v).sort()));
      if (hit) set.style = structuredClone(hit); else { set.style = { ...t.style, id: id(), name: fresh(L.styles.map((x) => x.name), t.style.name) }; L.styles.push(structuredClone(set.style)); changed = true; }
    }
    if (on('characters') && t.characters) {
      set.characters = []; set.castOf = {};
      for (const c of t.characters) {
        // 圖片以內容比對，因為每台電腦存放的檔名不同；範本沒有指定性別或聲音時不比對，沿用這台電腦的設定；眨眼與嘴型的圖也一樣
        const picsIn = (x: Character): (Expression | CastPose)[] => [...x.expressions, ...(x.poses ?? [])], moving = picsIn(c).some((e) => e.moves), key = (x: Character, img: (string | string[])[]) => hash([x.role, x.desc, x.forbid, lookKey(x.look), c.gender && x.gender, c.voice && [x.voice?.source, x.voice?.speaker], picsIn(x).map((e, i) => [e.name, 'base' in e ? e.base : e.use, img[i]]), x.body ?? '', x.expressions.length]), mark = (e: Expression | CastPose, f: (n?: string) => Promise<string> | string) => Promise.all([f(e.image), ...(moving ? MOVE_KEYS.map((k) => f(e.moves?.[k])) : [])]), want = key(c, await Promise.all(picsIn(c).map((e) => mark(e, (n) => n?.slice(6, 70) ?? ''))));
        let hit: Character | undefined; for (const x of L.characters) if (key(x, await Promise.all(picsIn(x).map((e) => mark(e, sum)))) === want && (!hit || x.name === c.name)) hit = x;
        if (!hit) { hit = { ...c, voice: c.voice ?? castVoice(c.gender), id: id(), name: fresh(L.characters.map((x) => x.name), c.name), expressions: await Promise.all(c.expressions.map(async (e) => eachPic(e, put))), ...(c.poses && { poses: await Promise.all(c.poses.map((e) => eachPic(e, put))) }) }; L.characters.push(hit); changed = true; }
        set.castOf[c.id] = hit.id; if (!set.characters.some((x) => x.id === hit!.id)) set.characters.push(structuredClone(hit));
      }
    }
    if (on('characters') && t.noCharacters) set.noCharacters = true;
    if (on('fonts') && t.fonts) {
      const F: Partial<FontSet> = {}, miss = new Set<string>();
      for (const k of ['title', 'body', 'number'] as const) {
        const f = t.fonts[k], ref = f.file; let hit = L.fonts.find((x) => x.id === f.id && x.name === f.name && !!x.file) ?? L.fonts.find((x) => !x.file && x.family === f.family);
        if (!hit && ref) for (const x of L.fonts) if (x.file && (await sum(x.file)) === ref.slice(6, 70)) hit = x;
        if (!hit && !ref && !f.family.startsWith('DD-')) { hit = { ...f, id: id(), name: fresh(L.fonts.map((x) => x.name), f.name) }; L.fonts.push(hit); changed = true; }
        if (!hit && ref) { const n = id(); hit = { ...f, id: n, family: `DD-${n}`, name: fresh(L.fonts.map((x) => x.name), f.name), file: await put(ref) }; L.fonts.push(hit); changed = true; }
        if (hit) F[k] = structuredClone(hit); else miss.add(f.name);
      }
      if (miss.size) notes.push(`範本沒有附上字體「${[...miss].join('、')}」的檔案，這台電腦也沒有。字體沒有套用，請到「字體」自行選擇。`); else set.fonts = F as FontSet;
    }
    const sounds = new Map<string, AudioItem>();
    if (on('audio') && t.audio) {
      const miss: string[] = [];
      for (const a of t.audio) {
        let hit = L.audio.find((x) => x.id === a.id && x.kind === a.kind) ?? L.audio.find((x) => x.kind === a.kind && x.name === a.name && Math.abs(x.seconds - a.seconds) < 0.2);
        if (!hit && a.file) { hit = { ...a, id: id(), name: fresh(L.audio.map((x) => x.name), a.name), file: await put(a.file) }; L.audio.push(hit); changed = true; }
        if (hit) sounds.set(a.id, hit); else miss.push(a.name);
      }
      if (miss.length) notes.push(`範本只附上音檔清單，這台電腦的素材庫沒有：${miss.join('、')}。需要時請自行匯入。`);
      const tune = t.music && sounds.get(t.music.id); if (tune) set.music = { pick: { id: tune.id, name: tune.name }, db: t.music!.db };
    }
    if (on('bounds')) set.bounds = t.bounds;
    if (on('animations') && t.animations?.length) set.components = t.animations.map((a) => { const code = files.get(a.file)!.toString('utf8'); return { id: hash(code), name: a.name, code }; });
    if (on('structure') && t.structure) {
      const pick = (k = '') => { const a = sounds.get(k); return a ? [{ id: a.id, name: a.name, db: 0, at: 0 }] : null; };
      set.chapters = t.structure.chapters;
      set.shots = t.structure.shots.map(({ idea, ...s }) => ({ ...s, visualType: visualOf(s.layout), advice: idea ? { why: '', idea, lack: '', other: null } : null, characters: s.characters.flatMap((c) => { const to = set.castOf?.[c.characterId]; const y = to && set.characters!.find((x) => x.id === to), { pose, ...z } = c; return y && y.expressions.some((e) => e.name === c.expression) ? [{ ...z, characterId: to, ...(pose && y.poses?.some((x) => x.name === pose) && { pose }) }] : []; }), sfx: pick(s.sfx), component: set.components?.[s.animation]?.id }));
    }
    if (changed) await this.lib.saveLibrary();
    return { set, notes };
  }
}
