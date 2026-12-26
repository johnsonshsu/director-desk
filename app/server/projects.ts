// 專案服務：每個專案一個資料夾，所有修改都在這裡檢查規則後才寫入
import { randomInt, randomUUID } from 'node:crypto';
import { cp, lstat, mkdir, readdir, readFile, rename, stat } from 'node:fs/promises';
import { join } from 'node:path';
import { cleanClip } from '../shared/clip.ts';
import { HEADING, joined, MAX_MANUSCRIPT, scriptText } from '../shared/lines.ts';
import { approveBlockers, durationOf, isCode, needsPicture, needsVoice, nextStep, PROJECT_TYPES, renderOf, sampleBlockers, sampleShots, soundBlockers, STATUS_NAMES, stepDone, STEPS, timeline, totalMs, usedChapters } from '../shared/rules.ts';
import { cleanReading } from '../shared/readings.ts';
import { cueTimes, NO_MUSIC, SOUND } from '../shared/sound.ts';
import { upgradeSound } from './upgrade.ts';
import { checkMarks, cuesOf } from '../shared/timing.ts';
import { isLayout, oldOf, pageOf, screenText, upgradeShot, visualOf } from '../shared/page.ts';
import { PROJECT_SCHEMA, SCHEMA } from '../shared/types.ts';
import type { Anchor, Bounds, CastPick, ChangeOrder, Chapter, ChapterReview, Character, Clip, Component, Finding, FontSet, Handoff, Job, Manuscript, Mix, Music, Note, Op, PictureTake, PlanProposal, Project, ProjectSummary, ProjectType, ProofFinding, Reading, Render, RenderPart, RenderTarget, ReviewStatus, SfxCue, Shot, ShotCheck, ShotPatch, SkeletonShot, Sound, Snapshot, SourceRef, Style, VersionDiff, VersionInfo, VoiceTake } from '../shared/types.ts';
import type { Recycled } from './recycle.ts';
import { AppError, inside, now, readJson, safeName, stamp, toTrash, writeAtomic, writeJson } from './files.ts';
import { probe } from './ffmpeg.ts';
import { missingChars } from './glyphs.ts';
import { gestureOf } from '../stage/figure.js';
import { bodyKey, picsOf } from '../shared/voices.ts';
import { talkOf } from './wav.ts';
import { handoffMarkdown } from './handoff.ts';
import type { LibraryStore } from './library.ts';
import { activeOf, emptyMix, type From, hash, lookOf, mergeMix, pictureHash, record, stateOf, trackList, switchTake, voiceStale } from './tracks.ts';
import { diffOf, type Side } from './versions.ts';

export { pictureHash };

/* 磁碟上的格式：講稿與求證紀錄在 script.json，分鏡欄位在 storyboard.json，旁白只存一份 */
interface ProjectFile { schema: number; name: string; type: ProjectType; aspect: '16:9'; createdAt: string; updatedAt: string; bounds: Bounds; noCharacters: boolean; /** 舊專案沒有這個欄位 */ readings?: Reading[]; /** 整部片的背景音樂 */ music?: Music; nextShot: number; sample?: { passed: { at: string; by: string; hash: string } | null; notes: Note[] }; /** 配樂與音效通過；沒有這個欄位表示還沒通過 */ soundPass?: { at: string; by: string; hash: string } | null; renders?: SavedRender[]; reviews?: Record<string, SavedReview>; keepAssets?: boolean; /** 從範本帶入的動畫；程式在 components/<id>.js */ components?: Component[] }
type SavedRender = Omit<Render, 'parts' | 'stale'> & { parts: Omit<RenderPart, 'stale'>[] };
type SavedReview = Omit<ChapterReview, 'stale'> & { hash: string };
interface ScriptFile { schema: number; /** 使用者的原始文稿；沒有儲存過時沒有這個欄位 */ manuscript?: Manuscript; finalized: boolean; finalizedAt: string | null; chapters: Chapter[]; paragraphs: Pick<Shot, 'id' | 'chapterId' | 'narration' | 'sources'>[]; aiCheck: { at: string; textHash: string; findings: Finding[] } | null }
type BoardShot = Omit<Shot, 'chapterId' | 'narration' | 'sources' | 'media'>;
interface BoardFile { schema: number; shots: BoardShot[] }
interface Loaded { file: ProjectFile; script: ScriptFile; shots: Shot[]; snapshot: Snapshot; handoff: Handoff | null; mixes: Map<string, Mix>; proof: ProofFile; /** 有變動、需要存檔的聲音與剪輯設定 */ dirty: Set<string>; /** 讀到舊格式的分鏡；第一次存檔前先備份原檔 */ upgraded?: boolean }
/** 修改單與自動檢查結果，存在 proof.json；第一次使用校對台時才建立 */
type SavedCheck = Omit<ShotCheck, 'stale'> & { hash: string };
interface ProofFile { schema: number; orders: ChangeOrder[]; checks: Record<string, SavedCheck> }
/** 專案版本：只有設定與檔案參照。人聲、動畫、素材與影片檔都不複製，因為這些檔案不會被改寫 */
interface VersionData { file: ProjectFile; script: ScriptFile; board: BoardFile; snapshot: Snapshot; mixes: Record<string, Mix>; proof: ProofFile }
interface VersionFile { schema: number; id: string; name: string; note: string; at: string; auto: boolean; data: VersionData }
/** 範本要套用的內容，已對應到這台電腦的素材庫 */
const used = (code: string) => new AppError(`專案代號「${code}」已經使用過，或這個位置已有同名的資料夾，請換一個`, 409);
const randomCode = () => Array.from({ length: 10 }, () => String.fromCharCode(97 + randomInt(26))).join('');
export interface TemplateSet { style?: Style; fonts?: FontSet; characters?: Character[]; castOf?: Record<string, string>; noCharacters?: boolean; bounds?: Bounds; components?: (Component & { code: string })[]; chapters?: string[]; shots?: (Omit<SkeletonShot, 'sfx' | 'idea'> & Pick<Shot, 'visualType' | 'advice' | 'sfx'> & { component?: string })[]; music?: Music }

/** 影響審核的內容；狀態與人工求證的勾選不算內容 */
const contentOf = (s: Shot) => hash([s.narration, s.durationMs, s.layout, s.chart, s.summary, s.note, s.advice?.idea ?? '', s.overlayText, s.characters, s.sources.map((x) => [x.claim, x.url, x.quote, x.calc])]);
/** 修改單依據的內容；提出之後又改過，就要重新產生。出處不算，因為補上出處不影響修改內容 */
export const orderBase = (s: Shot) => {
  const old = oldOf(s), rest = [s.characters, s.sfx ?? [], s.media.voice?.version, s.media.voice?.stale, s.media.picture?.version, s.media.clip, s.media.sound];
  return hash(old ? [s.narration, s.durationMs, s.visualType, s.summary, old.motion, old.overlayText ?? s.overlayText, ...rest] : [2, s.narration, s.durationMs, s.layout, s.chart, s.summary, s.note, s.advice?.idea ?? '', s.overlayText, ...rest]);
};
/** 修改單還沒做完的部分 */
export const orderLeft = (o: ChangeOrder): ChangeOrder['done'] => (['set', ...(o.set.voice?.redo ? ['voice' as const] : []), ...(o.set.picture?.instruction ? ['picture' as const] : [])] as ChangeOrder['done']).filter((k) => !o.done.includes(k));
/** 分鏡的聲音設定。排列方式和第 2 版相同，沒有用音效的舊專案，樣片、輸出與校對才不會變成過期 */
const soundKey = (s: Shot) => { const d: object = s.media.sound, L = s.sfx ?? []; return [null, null, 'sfx' in d ? d : { voice: s.media.sound.voice, sfx: 0, sfxAt: 0, music: 0, clip: s.media.sound.clip }, ...(L.length ? [L.map((c, i) => [c.id, c.db, cueTimes(s)[i]])] : [])]; };
/** 樣片通過時的內容；之後有變動就要重新確認。背景音樂是整部片的設定，不影響樣片 */
/** 分鏡用到、但角色沒有的姿勢 */
const missingPose = (c: Character, y: Pick<CastPick, 'pose' | 'turns'>): string | undefined => [y.pose, ...(y.turns ?? []).map((t) => t.pose)].find((n) => n && !c.poses?.some((x) => x.name === n));
const sampleHash = ({ shots, snapshot: n }: { shots: Shot[]; snapshot: Snapshot }) => hash([n.style?.palette, n.fonts && Object.values(n.fonts).map((f) => f.family), n.characters.map((c) => [c.look, c.expressions, ...bodyKey(c)]), sampleShots(shots).map(({ shot: s }) => [s.id, s.narration, s.visualType, s.durationMs, s.media.voice?.stale ? null : s.media.voice?.version, s.media.voice?.marks, s.media.voice?.auto, lookOf(s), ...soundKey(s)])]);
/** 配樂與音效通過時的內容；換音樂、改音效或分鏡的長度改變，就要重新確認。畫面不影響 */
const soundHash = (x: Loaded) => hash([x.file.music?.pick ? [x.file.music.pick.id, x.file.music.db] : null, x.shots.map((s) => [s.id, durationOf(s), (s.sfx ?? []).map((c, i) => [c.id, c.db, cueTimes(s)[i]])])]);
/** 一章（或樣片）輸出時的內容；之後有變動，影片就是舊的。只看分鏡本身是否改過時，不傳 music */
export const renderHash = (shots: Shot[], n: Snapshot, music = NO_MUSIC) => hash([n.style?.palette, n.fonts && Object.values(n.fonts).map((f) => f.family), n.characters.map((c) => [c.look, c.expressions, ...bodyKey(c)]), shots.map((s) => [s.id, s.narration, s.visualType, durationOf(s), s.media.voice?.stale ? null : s.media.voice?.version, s.media.voice?.marks, s.media.voice?.auto, lookOf(s), ...soundKey(s)]), ...(music.pick ? [[music.pick.id, music.db]] : [])]);
/** 輸出範圍內的每一章；樣片只有一段，chapterId 是空字串 */
export function partsOf(p: { chapters: Chapter[]; shots: Shot[]; snapshot: Snapshot; music?: Music }, target: RenderTarget, chapterId = ''): (Omit<RenderPart, 'stale'> & { shots: Shot[] })[] {
  const T = timeline(p.shots), part = (id: string, L: typeof T) => ({ chapterId: id, start: L[0].start, end: L.at(-1)!.end, hash: renderHash(L.map((x) => x.shot), p.snapshot, p.music), shots: L.map((x) => x.shot) });
  if (target === 'sample') { const L = sampleShots(p.shots); return L.length ? [part('', L)] : []; }
  return usedChapters(p).filter((c) => target === 'film' || target === 'final' || c.id === chapterId).map((c) => part(c.id, T.filter((x) => x.shot.chapterId === c.id)));
}
function mediaOf(s: Shot, m: Mix, readings: Reading[], cast: Character[]): Shot['media'] {
  const v = activeOf(m.voice), c = activeOf(m.picture);
  const media: Shot['media'] = { ...s.media, voice: v && { ...v, stale: !!voiceStale(v, s, readings, cast) }, picture: c && { ...c, stale: c.inputHash !== pictureHash(s) }, clip: m.clip ?? null, sound: m.sound ?? SOUND };
  // 音效的時間要用實際的人聲計算
  return { ...media, tracks: trackList({ ...s, media }, m, readings, cast) };
}
export const textHashOf = (shots: Shot[]) => hash(shots.map((s) => [s.id, s.narration]));
const text = (v: unknown, max = 5000) => { if (typeof v !== 'string') throw new AppError('資料格式不正確'); if (v.length > max) throw new AppError(`文字太長，上限 ${max} 字`); return v; };
/** 音量調整（分貝） */
const level = (v: unknown) => { if (typeof v !== 'number' || !Number.isFinite(v)) throw new AppError('音量設定不正確'); return Math.round(Math.max(-30, Math.min(12, v)) * 10) / 10; };
const newShot = (n: number, chapterId: string): Shot => ({
  id: `S${String(n).padStart(2, '0')}`, chapterId, narration: '', sources: [], durationMs: null, visualType: 'animation', summary: '',
  note: '', layout: 'auto', chart: 'bar', overlayText: [], advice: null, characters: [], sfx: null, storyboardStatus: 'pending', proofStatus: 'pending', reason: '', media: { tracks: { voice: { active: 0, list: [] }, picture: { active: 0, list: [] }, sfx: { active: 0, list: [] } }, voice: null, picture: null, clip: null, sound: SOUND },
});

/** 從範本帶入、還沒寫旁白的分鏡；之後填入講稿時沿用畫面設計 */
const isSkeleton = (x: Loaded) => x.shots.length > 0 && !x.mixes.size && x.shots.every((s) => !s.narration.trim());

export class ProjectStore {
  lib: LibraryStore;
  #locks = new Map<string, Promise<unknown>>();
  constructor(lib: LibraryStore) { this.lib = lib; }
  get root() { return this.lib.settings.projectsRoot; }

  /** 同一個專案的讀寫依序執行，避免互相覆蓋 */
  #lock<T>(folder: string, fn: () => Promise<T>): Promise<T> {
    const run = (this.#locks.get(folder) ?? Promise.resolve()).then(fn, fn);
    this.#locks.set(folder, run.catch(() => {}));
    return run;
  }
  dir(folder: string) {
    if (!folder || folder !== safeName(folder, 200)) throw new AppError('專案名稱不正確');
    return inside(this.root, folder);
  }

  /** 是不是導演台的專案。專案和使用者的其他資料夾放在一起，別的軟體也可能有 project.json，不能列出或刪除 */
  async #ours(dir: string) {
    const has = (f: string) => stat(join(dir, f)).then((s) => s.isFile(), () => false);
    if (!(await has('project.json'))) return false;
    if (await has('script.json') || await has('storyboard.json')) return true;
    return readJson<ProjectFile>(join(dir, 'project.json')).then((f) => !!f && f.schema >= 1 && Object.hasOwn(PROJECT_TYPES, String(f.type)), () => false);
  }

  async list(): Promise<ProjectSummary[]> {
    const entries = await readdir(this.root, { withFileTypes: true }).catch(() => []);
    const all = await Promise.all(entries.filter((e) => e.isDirectory()).map(async (e): Promise<ProjectSummary | null> => {
      if (!(await this.#ours(join(this.root, e.name)))) return null;
      try {
        const x = await this.#read(e.name);
        if (!x) return null;
        const v = this.#status(x);
        return { folder: e.name, name: x.file.name, type: x.file.type, updatedAt: x.file.updatedAt, shotCount: x.shots.length, totalMs: totalMs(x.shots), doneSteps: STEPS.filter((s) => stepDone(v, s.key)).length, next: nextStep(v), style: x.snapshot.style, first: x.shots[0] ?? null, characters: x.snapshot.characters };
      } catch (err) {
        return { folder: e.name, name: e.name, type: '', updatedAt: '', shotCount: 0, totalMs: 0, doneSteps: 0, next: null, style: null, first: null, characters: [], error: (err as Error).message };
      }
    }));
    return all.filter((x) => x !== null).sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
  }

  /** 檢查並整理專案代號；同一位置已有同名的資料夾或檔案時擋下，即使不是導演台的專案。沒填時回傳空字串 */
  async checkCode(code: unknown = ''): Promise<string> {
    const c = String(code ?? '').trim().toLowerCase();
    if (c && (!isCode(c) || safeName(c) !== c)) throw new AppError('專案代號只能用英文字母、數字與連字號（-），最多 40 個字，例如 beer-game');
    if (c && await lstat(join(this.root, c)).catch(() => null)) throw used(c);
    return c;
  }

  /** code：專案代號，直接當成資料夾名稱與網址；沒填時用 10 個小寫英文字母的亂數 */
  async create(name: string, type: ProjectType, code = ''): Promise<Project> {
    name = text(name, 80).trim();
    if (!name) throw new AppError('請輸入專案名稱');
    const preset = PROJECT_TYPES[type];
    if (!preset) throw new AppError('請選擇影片類型');
    code = await this.checkCode(code);
    await mkdir(this.root, { recursive: true }).catch(() => { throw new AppError(`無法建立專案存放位置：${this.root}。請到「設定 → 一般」更換`); });
    // 自己填的代號重複時擋下，不加序號也不改名；亂數剛好重複時換一組
    let folder = code || randomCode();
    for (;;) {
      try { await mkdir(join(this.root, folder)); break; } catch (e) { if ((e as NodeJS.ErrnoException).code !== 'EEXIST') throw e; if (code) throw used(code); folder = randomCode(); }
    }
    const at = now();
    const file: ProjectFile = { schema: PROJECT_SCHEMA, name, type, aspect: '16:9', createdAt: at, updatedAt: at, noCharacters: false, nextShot: 1, bounds: { never: [...preset.never], free: [...preset.free], rules: ['旁白語速以每秒 4.5 字估算'] } };
    const script: ScriptFile = { schema: SCHEMA, finalized: false, finalizedAt: null, chapters: preset.structure.map((s) => ({ id: `c-${randomUUID().slice(0, 8)}`, name: s })), paragraphs: [], aiCheck: null };
    const x: Loaded = { file, script, shots: [], snapshot: { characters: [], style: null, fonts: null }, handoff: null, mixes: new Map(), proof: { schema: SCHEMA, orders: [], checks: {} }, dirty: new Set() };
    await Promise.all(['assets', 'shots', 'renders', 'versions', 'trash'].map((d) => mkdir(join(this.root, folder, d), { recursive: true })));
    await this.#saveSnapshot(folder, x);
    await this.#write(folder, x);
    await (this.#registering = this.#registering.catch(() => {}).then(() => this.lib.register(join(this.root, folder), at)));
    return this.#view(folder, x);
  }
  #registering: Promise<void> = Promise.resolve();

  /** 整個專案移到資源回收筒。登記資料保留，從資源回收筒還原後可以直接繼續使用 */
  remove = (folder: string, recycle: (dir: string) => Promise<Recycled>) => this.#lock(folder, async () => {
    const dir = this.dir(folder), at = await lstat(dir).catch(() => null);
    if (!at?.isDirectory() || !(await this.#ours(dir))) throw new AppError('找不到這個專案', 404);
    // 先試著改名：有檔案正在使用時整個不動，避免只刪掉一部分
    const probe = `${dir}~`; try { await rename(dir, probe); await rename(probe, dir); } catch { throw new AppError('專案裡有檔案正在使用。請關閉正在播放的影片，或開著這個資料夾的程式，再試一次', 409); }
    const r = await recycle(dir);
    if (r === 'cancel') throw new AppError('已取消，專案沒有刪除', 409);
    if (r !== 'ok') throw new AppError(`無法移到資源回收筒，專案可能還在原位置：${dir}`, 500);
  });

  get = (folder: string) => this.#lock(folder, async () => this.#view(folder, await this.#must(folder)));

  /** 執行一個動作；job 只在套用 AI 建議時傳入 */
  update = (folder: string, op: Op, job?: Job) => this.#edit(folder, (x) => this.#apply(folder, x, op, job), { keep: op.op === 'take' });
  /** 所有修改的共同流程：只退回被改動的分鏡、記錄軌道版本、存檔。keep 表示是校對台的修改，分鏡不必重審 */
  #edit(folder: string, fn: (x: Loaded) => Promise<unknown> | unknown, o: { keep?: boolean; from?: From; /** 只允許動到這個分鏡 */ only?: string } = {}): Promise<Project> {
    return this.#lock(folder, async () => {
      const x = await this.#must(folder), before = new Map(x.shots.map((s) => [s.id, contentOf(s)])), was = new Map(x.shots.map((s) => [s.id, stateOf(s, x.mixes.get(s.id))]));
      const others = () => JSON.stringify(x.shots.filter((s) => s.id !== o.only).map((s) => [s.id, s.chapterId, contentOf(s), x.mixes.get(s.id)])), rest = o.only && others();
      await fn(x);
      if (o.only && others() !== rest) throw new AppError(`修改超出範圍：只能更動 ${o.only}`, 409);
      // 內容改動後自動退回待審核；只退回被改動的分鏡
      for (const s of x.shots) if (before.get(s.id) !== contentOf(s)) {
        s.proofStatus = 'pending';
        if (s.storyboardStatus === 'approved' && !o.keep) s.storyboardStatus = 'pending';
      }
      for (const s of x.shots) { const m = x.mixes.get(s.id), w = was.get(s.id); if (m && w && record(s, m, w, o.from)) x.dirty.add(s.id); }
      for (const s of x.shots) if (s.storyboardStatus === 'approved' && approveBlockers(s).length) s.storyboardStatus = 'pending';
      // 章節連續排列，才能分章節檢查
      const order = new Map(x.script.chapters.map((c, i) => [c.id, i]));
      x.shots.sort((a, b) => order.get(a.chapterId)! - order.get(b.chapterId)!);
      await this.#save(folder, x);
      return this.#view(folder, x);
    });
  }

  /** 依最新的旁白與分鏡內容，重新判斷人聲與動畫是否還能用 */
  #link(x: Loaded) {
    for (const s of x.shots) {
      s.media = mediaOf(s, x.mixes.get(s.id) ?? emptyMix(), x.file.readings ?? [], x.snapshot.characters);
      // 校對通過後，畫面、聲音、風格或角色有任何變動，都要重新校對
      if (s.proofStatus === 'approved' && s.proofHash !== renderHash([s], x.snapshot)) s.proofStatus = 'pending';
      if (s.proofStatus !== 'approved') delete s.proofHash;
      if (s.proofStatus !== 'needs_changes') delete s.proofReason;
    }
  }
  #sample(x: Loaded): Project['sample'] {
    const { passed = null, notes = [] } = x.file.sample ?? {};
    return { passed: passed && { at: passed.at, by: passed.by }, stale: !!passed && passed.hash !== sampleHash(x), notes };
  }
  #soundPass(x: Loaded): Project['soundPass'] { const y = x.file.soundPass; return { passed: y ? { at: y.at, by: y.by } : null, stale: !!y && y.hash !== soundHash(x) }; }
  #status(x: Loaded) { return { snapshot: x.snapshot, noCharacters: x.file.noCharacters, finalized: x.script.finalized, shots: x.shots, chapters: x.script.chapters, sample: this.#sample(x), soundPass: this.#soundPass(x), ...this.#outputs(x) }; }
  /** 每個輸出與章節檢查，和目前內容比對後標示是否已過期 */
  #outputs(x: Loaded): Pick<Project, 'renders' | 'reviews'> {
    const p = { chapters: x.script.chapters, shots: x.shots, snapshot: x.snapshot, music: x.file.music }, film = partsOf(p, 'film'), sample = partsOf(p, 'sample')[0]?.hash, now = new Map(film.map((y) => [y.chapterId, y.hash])), own = new Map(partsOf({ ...p, music: undefined }, 'film').map((y) => [y.chapterId, y.hash]));
    const renders = (x.file.renders ?? []).map((r): Render => {
      const parts = r.parts.map((y) => ({ ...y, stale: (r.target === 'sample' ? sample : now.get(y.chapterId)) !== y.hash }));
      return { ...r, parts, stale: parts.some((y) => y.stale) || (['film', 'final'].includes(r.target) && film.map((y) => y.chapterId).join() !== parts.map((y) => y.chapterId).join()) };
    });
    return { renders, reviews: Object.fromEntries(Object.entries(x.file.reviews ?? {}).map(([id, { hash: h, ...r }]) => [id, { ...r, stale: own.get(id) !== h }])) };
  }
  /** 登記一次輸出；同一個目標只留最新一筆，回傳被取代的紀錄 */
  addRender = (folder: string, r: SavedRender) => this.#lock(folder, async () => {
    const x = await this.#must(folder), same = (y: SavedRender) => y.target === r.target && (r.target !== 'chapter' || y.parts[0].chapterId === r.parts[0].chapterId), old = (x.file.renders ?? []).filter(same);
    x.file.renders = [...(x.file.renders ?? []).filter((y) => !same(y)), r]; await this.#write(folder, x);
    return old;
  });
  shotDir = (folder: string, id: string) => { if (!/^S\d{2,}$/.test(id)) throw new AppError('分鏡編號不正確'); return inside(this.dir(folder), 'shots', id); };

  /** 新增一版人聲或動畫；舊版一律保留。用內容產生檔案，成功後才登記為採用版本 */
  #addTake<T extends 'voice' | 'picture'>(folder: string, id: string, track: T, ext: string, data: string | Uint8Array, make: (version: number, file: string, s: Shot, mix: Mix) => Mix[T]['versions'][number], orderId?: string) {
    return this.#lock(folder, async () => {
      const x = await this.#must(folder), s = x.shots.find((y) => y.id === id) ?? fail(`分鏡 ${id} 已不存在`), mix = x.mixes.get(id) ?? emptyMix(), t = mix[track];
      const version = Math.max(0, ...t.versions.map((v) => v.version)) + 1, file = `${track}.v${version}.${ext}`, dir = this.shotDir(folder, id);
      await writeAtomic(join(dir, file), data);
      (t.versions as unknown[]).push(make(version, file, s, mix)); t.active = version;
      x.mixes.set(id, mix); x.dirty.add(id); this.#link(x);
      // 版本說明用修改單的摘要，不用寫給 AI 的完整指示
      if (orderId) { t.versions.at(-1)!.note = this.#order(x, orderId).summary; this.#link(x); this.#step(x, orderId, track); }
      await this.#save(folder, x);
      return version;
    });
  }
  /** 登記聲音與剪輯設定有變動；由 #save 一起存檔 */
  #touch(x: Loaded, s: Shot, mix: Mix) { x.mixes.set(s.id, mix); x.dirty.add(s.id); }
  async #save(folder: string, x: Loaded) {
    for (const id of x.dirty) { const s = x.shots.find((y) => y.id === id); if (!s) continue; await writeJson(join(this.shotDir(folder, id), 'mix.json'), x.mixes.get(id)); s.proofStatus = 'pending'; }
    x.dirty.clear(); this.#link(x);
    x.file.updatedAt = now(); await this.#write(folder, x);
  }
  addVoice = (folder: string, id: string, wav: Uint8Array, v: Pick<VoiceTake, 'source' | 'speaker' | 'narration' | 'readings' | 'ms' | 'took' | 'orderId' | 'note'> & { auto?: Anchor[] }) => this.#addTake(folder, id, 'voice', 'wav', wav, (version, file, _s, mix) => ({ version, file, ...v, by: v.orderId ? 'ai' : 'human', db: mix.sound?.voice ?? 0, createdAt: now(), marks: [], auto: v.auto ?? [], check: null }), v.orderId);
  addPicture = (folder: string, id: string, code: string, v: Pick<PictureTake, 'inputHash' | 'model' | 'note' | 'cues' | 'issues' | 'took' | 'orderId'>) => this.#addTake(folder, id, 'picture', 'js', code, (version, file, s) => ({ version, file, ...v, by: 'ai', overlayText: [...s.overlayText], durationMs: s.durationMs, createdAt: now() }), v.orderId);
  /** 寫入自動對齊結果；人工標記不受影響 */
  saveAuto = (folder: string, id: string, version: number, auto: Anchor[], check: VoiceTake['check']) => this.#lock(folder, async () => {
    const x = await this.#must(folder), s = x.shots.find((y) => y.id === id), mix = x.mixes.get(id), v = mix?.voice.versions.find((y) => y.version === version);
    if (!s || !mix || !v) return;
    v.auto = auto; v.check = check;
    this.#touch(x, s, mix); await this.#save(folder, x);
  });
  /** 自動檢查時聽到的內容；不改動時間，因此校對狀態不變 */
  saveHeard = (folder: string, id: string, version: number, check: VoiceTake['check']) => this.#lock(folder, async () => {
    const x = await this.#must(folder), mix = x.mixes.get(id), v = mix?.voice.versions.find((y) => y.version === version);
    if (mix && v) { v.check = check; await writeJson(join(this.shotDir(folder, id), 'mix.json'), mix); }
  });

  /* ---------- 專案版本 ---------- */
  #pack(x: Loaded): VersionData {
    x.file.schema = PROJECT_SCHEMA; const board = boardOf(x); // 先整理講稿段落，下面才會存到最新的內容
    return structuredClone({ file: x.file, script: x.script, board, snapshot: x.snapshot, mixes: Object.fromEntries(x.mixes), proof: x.proof });
  }
  /** 用來判斷兩個版本的內容是否相同。還原時一律以目前為準的項目，以及沒有採用的軌道版本，都不算內容 */
  #mark = ({ file: { updatedAt: _u, renders: _r, nextShot: _n, keepAssets: _k, components: _c, schema: _v, ...file }, mixes, board, ...d }: VersionData) => hash([file, d, board.shots.map((s) => Object.entries(upgradeShot(s)).sort()), board.shots.map((s) => { const m = mixes[s.id]; return m && [activeOf(m.voice), activeOf(m.picture), m.clip, m.sound]; })]);
  #open(d: VersionData): Loaded {
    const y: Loaded = { file: d.file, script: d.script, shots: shotsOf(d.script, d.board), snapshot: d.snapshot, handoff: null, mixes: new Map(Object.entries(d.mixes)), proof: d.proof, dirty: new Set() };
    this.#link(y); return y;
  }
  async #versions(folder: string): Promise<(Partial<VersionFile> & { id: string; error?: string })[]> {
    const dir = join(this.dir(folder), 'versions'), names = (await readdir(dir).catch(() => [])).filter((n) => /^\d{8}-\d{4}-[a-f0-9]{4}\.json$/.test(n));
    return (await Promise.all(names.map(async (n) => {
      const id = n.slice(0, -5);
      try { const v = await readJson<VersionFile>(join(dir, n)); if (!v?.data?.script || !v.data.board || !v.data.file) throw new AppError('版本檔內容不完整'); if (v.schema > PROJECT_SCHEMA) throw new AppError('這個版本由較新版的導演台建立，請更新程式'); upgradeSound(v.data.file, v.data.board.shots, (y) => v.data.mixes[y]); return { ...v, id }; } catch (e) { return { id, error: (e as Error).message }; }
    }))).sort((a, b) => ('at' in b ? b.at! : '').localeCompare('at' in a ? a.at! : '') || b.id.localeCompare(a.id));
  }
  async #version(folder: string, id: string) { const v = (await this.#versions(folder)).find((y) => y.id === id) ?? fail('找不到這個版本'); if (v.error) throw new AppError(`無法讀取這個版本：${v.error}`, 422); return v as VersionFile; }
  /** 自動儲存時，已有內容相同的版本就不重複存 */
  async #keep(folder: string, x: Loaded, name: string, note: string, auto: boolean) {
    const data = this.#pack(x), h = auto && this.#mark(data);
    if (auto && (await this.#versions(folder)).some((v) => v.data && this.#mark(v.data) === h)) return;
    const id = stamp(); await writeJson(join(this.dir(folder), 'versions', `${id}.json`), { schema: PROJECT_SCHEMA, id, name, note, at: now(), auto, data } satisfies VersionFile);
  }
  saveVersion = (folder: string, name: string, note = '', auto = false) => this.#lock(folder, async () => {
    name = text(name, 120).trim(); if (!name) throw new AppError('請輸入版本名稱');
    await this.#keep(folder, await this.#must(folder), name, text(note, 1000).trim(), auto);
  });
  versions = (folder: string) => this.#lock(folder, async () => {
    const cur = this.#mark(this.#pack(await this.#must(folder)));
    return (await this.#versions(folder)).map((v): VersionInfo => {
      const base = { id: v.id, name: v.name ?? v.id, note: v.note ?? '', at: v.at ?? '', auto: !!v.auto, shots: 0, ms: 0, approved: 0, proofed: 0, same: !!v.data && this.#mark(v.data) === cur };
      if (v.error) return { ...base, error: v.error };
      const { shots } = this.#open(v.data!); return { ...base, shots: shots.length, ms: totalMs(shots), approved: shots.filter((s) => s.storyboardStatus === 'approved').length, proofed: shots.filter((s) => s.proofStatus === 'approved').length };
    });
  });
  /** from、to 是版本代號；now 表示目前內容 */
  compare = (folder: string, from: string, to: string): Promise<VersionDiff> => this.#lock(folder, async () => {
    const cur = await this.#must(folder), side = async (id: string): Promise<Side> => { const x = id === 'now' ? cur : this.#open((await this.#version(folder, id)).data), s = this.#sample(x); return { name: x.file.name, type: x.file.type, bounds: x.file.bounds, readings: x.file.readings ?? [], music: x.file.music ?? NO_MUSIC, noCharacters: x.file.noCharacters, finalized: x.script.finalized, manuscript: x.script.manuscript?.text ?? '', passed: !!s.passed && !s.stale, notes: s.notes, chapters: x.script.chapters, shots: x.shots, snapshot: x.snapshot }; };
    return diffOf(await side(from), await side(to));
  });
  /** 還原到某一版；目前內容先自動存一版。影片檔、素材與接手文件不受影響，之後才做的人聲與動畫仍留在軌道版本裡 */
  restore = (folder: string, id: string) => this.#lock(folder, async () => {
    const x = await this.#must(folder), v = await this.#version(folder, id), d = v.data, dir = this.dir(folder);
    await this.#keep(folder, x, '還原前的內容', `還原到「${v.name}」之前自動儲存`, true);
    const parts = new Map([...(d.file.components ?? []), ...(x.file.components ?? [])].map((c) => [c.id, c]));
    // 素材不得上傳是保護設定，以目前的為準；分鏡編號不能重複使用，因此取較大的
    d.file = { ...d.file, renders: x.file.renders, keepAssets: x.file.keepAssets, components: [...parts.values()], nextShot: Math.max(d.file.nextShot, x.file.nextShot), updatedAt: now() };
    // 舊版本還沒有文稿欄位時，保留目前的文稿
    if (!d.script.manuscript && x.script.manuscript) d.script.manuscript = x.script.manuscript;
    for (const s of shotsOf(d.script, d.board)) {
      const at = join(this.shotDir(folder, s.id), 'mix.json'), m = mergeMix(s, d.mixes[s.id], await readJson<Mix>(at)); if (!m) continue;
      d.mixes[s.id] = m; await writeJson(at, m);
    }
    const y = this.#open(d); y.handoff = x.handoff;
    await this.#saveSnapshot(folder, y); await writeJson(join(dir, 'proof.json'), y.proof); await this.#write(folder, y);
    return this.#view(folder, y);
  });

  /* ---------- 範本 ---------- */
  /** replace 表示邊界與規則以範本為準（新專案）；現有專案只補上缺少的，不移除原有的規則 */
  applyTemplate = (folder: string, a: TemplateSet, replace: boolean) => this.#edit(folder, async (x) => {
    const { file, script, shots, snapshot } = x;
    if (a.chapters && shots.length) throw new AppError('這個專案已經有分鏡，不能套用章節與分鏡結構', 409);
    if (a.style) snapshot.style = a.style;
    if (a.fonts) snapshot.fonts = a.fonts;
    if (a.characters?.length) {
      for (const c of a.characters) for (const s of shots) for (const y of s.characters) if (y.characterId === c.id && !c.expressions.some((e) => e.name === y.expression)) throw new AppError(`${s.id} 使用的表情「${y.expression}」不在範本的角色中，請先更換`, 409); else if (y.characterId === c.id) { const gone = missingPose(c, y); if (gone) throw new AppError(`${s.id} 使用的姿勢「${gone}」不在範本的角色中，請先更換`, 409); }
      snapshot.characters = [...snapshot.characters.map((c) => a.characters!.find((y) => y.id === c.id) ?? c), ...a.characters.filter((c) => !snapshot.characters.some((y) => y.id === c.id))]; file.noCharacters = false;
    } else if (a.noCharacters && !snapshot.characters.length) file.noCharacters = true;
    if (a.bounds) for (const k of ['never', 'free', 'rules'] as const) file.bounds[k] = replace ? a.bounds[k] : [...new Set([...file.bounds[k], ...a.bounds[k]])];
    for (const { id, name, code } of a.components ?? []) { await writeAtomic(join(this.dir(folder), 'components', `${id}.js`), code); if (!file.components?.some((c) => c.id === id)) file.components = [...(file.components ?? []), { id, name }]; }
    if (a.music) file.music = a.music;
    if (a.chapters) {
      script.chapters = a.chapters.map((name) => ({ id: `c-${randomUUID().slice(0, 8)}`, name }));
      for (const { chapter, animation: _a, component, ...s } of a.shots ?? []) shots.push({ ...newShot(file.nextShot++, script.chapters[chapter].id), ...s, ...(component && { component }) });
    }
    await this.#saveSnapshot(folder, x);
  });

  /* ---------- 校對台：修改單與檢查結果 ---------- */
  addOrder = (folder: string, o: ChangeOrder) => this.#lock(folder, async () => {
    const x = await this.#must(folder);
    // 同一個分鏡還沒確認的舊修改單，由新的一張取代
    for (const y of x.proof.orders) if (y.shotId === o.shotId && y.state === 'draft') y.state = 'rejected';
    x.proof.orders = [...x.proof.orders, o].slice(-400); await this.#write(folder, x);
  });
  saveProof = (folder: string, id: string, base: string, c: Pick<ShotCheck, 'findings' | 'skipped' | 'ai'>) => this.#lock(folder, async () => {
    const x = await this.#must(folder), old = x.proof.checks[id]?.findings.filter((f) => f.done) ?? [], key = (f: ProofFinding) => `${f.kind}|${f.problem}`;
    // 同樣的問題之前已標示處理過，就不再重複提醒
    x.proof.checks[id] = { ...c, findings: c.findings.map((f) => ({ ...f, done: old.some((y) => key(y) === key(f)) })), at: now(), hash: base }; await this.#write(folder, x);
  });
  #order = (x: Loaded, id: string) => x.proof.orders.find((o) => o.id === id) ?? fail('找不到這張修改單');
  /** 完成修改單的一個部分；全部完成就是已套用 */
  #step(x: Loaded, id: string, k: ChangeOrder['done'][number]) {
    const o = this.#order(x, id); if (!o.done.includes(k)) o.done.push(k);
    o.base = orderBase(x.shots.find((s) => s.id === o.shotId)!); o.error = ''; o.state = orderLeft(o).length ? 'accepted' : 'applied';
  }
  orderFailed = (folder: string, id: string, error: string) => this.#lock(folder, async () => { const x = await this.#must(folder), o = this.#order(x, id); if (o.state === 'accepted') o.error = error; await this.#write(folder, x); });
  /** 確認修改單：先寫入設定類的修改，回傳還要重做的部分。只會動到這個分鏡勾選的軌道 */
  async acceptOrder(folder: string, id: string, fit?: Clip['fit']): Promise<{ p: Project; order: ChangeOrder }> {
    const y = (await this.get(folder)).orders.find((o) => o.id === id) ?? fail('找不到這張修改單');
    const p = await this.#edit(folder, (x) => {
      const o = this.#order(x, id), s = x.shots.find((z) => z.id === o.shotId) ?? fail(`分鏡 ${o.shotId} 已不存在`);
      if (o.state !== 'draft' && o.state !== 'accepted') throw new AppError('這張修改單已經處理過了', 409);
      if (o.base !== orderBase(s)) throw new AppError(`${s.id} 在提出修改單之後又改過，請重新產生修改單`, 409);
      if (!x.script.finalized || s.storyboardStatus !== 'approved') throw new AppError(`${s.id} 的分鏡還沒審核通過，請先到分鏡確認`, 409);
      if (o.done.includes('set')) return;
      const mix = x.mixes.get(s.id) ?? emptyMix(), was = stateOf(s, mix), snd = { ...(mix.sound ?? SOUND) }, { voice, picture: c, sfx } = o.set;
      if (voice) snd.voice = voice.db;
      if (c?.overlayText || c?.layout) patchShot(s, { ...(c.layout && { layout: c.layout }), ...(c.chart && { chart: c.chart }), ...(c.overlayText && { overlayText: c.overlayText }) }, x);
      if (c?.durationMs !== undefined) patchShot(s, { durationMs: c.durationMs }, x);
      if (c?.clip) mix.clip = structuredClone(c.clip);
      if (c?.db !== undefined) snd.clip = c.db;
      if (sfx) s.sfx = structuredClone(sfx.cues);
      // 人聲長度改變時錄影怎麼配合，由人在確認時選擇
      if (voice?.redo && fit && mix.clip?.kind === 'video') mix.clip = { ...mix.clip, fit };
      mix.sound = snd; this.#touch(x, s, mix);
      const is = stateOf(s, mix), T = (k: ChangeOrder['tracks'][number], a: unknown, b: unknown) => { if (!o.tracks.includes(k) && hash(a) !== hash(b)) throw new AppError('修改超出勾選的軌道，已停止套用', 409); };
      T('voice', was.voice, is.voice); T('sfx', was.sfx, is.sfx); if (!(voice?.redo && fit)) T('picture', [was.clip, was.page, was.durationMs, was.overlayText], [is.clip, is.page, is.durationMs, is.overlayText]);
      // 版本紀錄要在換算雜湊之前完成，之後才能判斷分鏡有沒有再被改過
      record(s, mix, was, { by: 'ai', orderId: o.id, note: o.summary }); this.#link(x); this.#step(x, id, 'set');
    }, { keep: true, only: y.shotId, from: { by: 'ai', orderId: id, note: y.summary } });
    return { p, order: p.orders.find((o) => o.id === id)! };
  }

  async #apply(folder: string, x: Loaded, op: Op, job?: Job) {
    const { file, script, shots, snapshot } = x, lib = this.lib.library;
    const shot = (id: string) => { const s = shots.find((y) => y.id === id); if (!s) throw new AppError(`找不到分鏡 ${id}`, 404); return s; };
    const open = () => { if (script.finalized) throw new AppError('講稿已定稿。要修改請先到「講稿」解除定稿', 409); };
    const add = (chapterId: string, at = shots.length) => { const s = newShot(file.nextShot++, chapterId); shots.splice(at, 0, s); return s; };
    const chapterEnd = (id: string) => { const i = shots.findLastIndex((s) => s.chapterId === id); return i < 0 ? shots.length : i + 1; };
    switch (op.op) {
      case 'meta': {
        const name = text(op.name, 80).trim();
        if (!name || !PROJECT_TYPES[op.type]) throw new AppError('名稱與類型不能空白');
        file.name = name; file.type = op.type; return;
      }
      case 'bounds': {
        if (!['never', 'free', 'rules'].includes(op.key)) throw new AppError('資料格式不正確');
        file.bounds[op.key] = [...new Set(op.items.map((s) => text(s, 200).trim()).filter(Boolean))]; return;
      }
      case 'readings': {
        if (!Array.isArray(op.items) || op.items.length > 200) throw new AppError('破音字最多 200 個');
        const L = op.items.map((r) => { try { return cleanReading(r); } catch (e) { throw new AppError((e as Error).message); } }), twice = L.find((r, i) => L.findIndex((y) => y.word === r.word) !== i);
        if (twice) throw new AppError(`「${twice.word}」重複了`);
        file.readings = L; return;
      }
      case 'pickCharacters': {
        const picked = op.none ? [] : op.ids.map((id) => snapshot.characters.find((c) => c.id === id) ?? structuredClone(lib.characters.find((c) => c.id === id)) ?? fail('找不到角色'));
        const used = shots.filter((s) => s.characters.some((c) => !picked.some((y) => y.id === c.characterId)));
        if (used.length) throw new AppError(`${used.map((s) => s.id).join('、')} 正在使用要移除的角色，請先在分鏡中更換，或到「講稿」清空講稿及分鏡`, 409);
        snapshot.characters = picked; file.noCharacters = op.none;
        return this.#saveSnapshot(folder, x);
      }
      case 'pickStyle': snapshot.style = structuredClone(lib.styles.find((s) => s.id === op.id) ?? fail('找不到風格')); return this.#saveSnapshot(folder, x);
      case 'pickFonts': {
        const f = (id: string) => structuredClone(lib.fonts.find((y) => y.id === id) ?? fail('請選擇字體'));
        snapshot.fonts = { title: f(op.title), body: f(op.body), number: f(op.number) }; return this.#saveSnapshot(folder, x);
      }
      case 'refreshSnapshot': {
        const all = this.#latest(snapshot), latest = op.character === undefined ? all : { ...snapshot, characters: snapshot.characters.map((c, i) => (c.id === op.character ? all.characters[i] : c)) };
        if (op.character !== undefined && !snapshot.characters.some((c) => c.id === op.character)) fail('這個專案沒有選用這個角色');
        for (const s of shots) for (const c of s.characters) {
          const y = latest.characters.find((z) => z.id === c.characterId);
          if (y && !y.expressions.some((e) => e.name === c.expression)) throw new AppError(`${s.id} 使用的表情「${c.expression}」在最新設定中已移除，請先更換`, 409);
          const gone = y && missingPose(y, c); if (gone) throw new AppError(`${s.id} 使用的姿勢「${gone}」在最新設定中已移除，請先更換`, 409);
        }
        Object.assign(snapshot, latest); return this.#saveSnapshot(folder, x);
      }
      case 'chapters': {
        const items = op.items.map((c) => ({ id: script.chapters.some((y) => y.id === c.id) ? c.id : `c-${randomUUID().slice(0, 8)}`, name: text(c.name, 60).trim() || '未命名章節' }));
        if (!items.length) throw new AppError('至少要有一個章節');
        const gone = script.chapters.filter((c) => !items.some((y) => y.id === c.id) && shots.some((s) => s.chapterId === c.id));
        if (gone.length) throw new AppError(`「${gone[0].name}」裡還有分鏡，請先移走或刪除`, 409);
        script.chapters = items; return;
      }
      case 'addShot': {
        const c = op.chapterId ?? shots.at(-1)?.chapterId ?? script.chapters[0].id;
        if (!script.chapters.some((y) => y.id === c)) throw new AppError('找不到章節', 404);
        add(c, chapterEnd(c)); return;
      }
      case 'manuscript': {
        const t = text(op.text, MAX_MANUSCRIPT); if (t === script.manuscript?.text) return;
        script.manuscript = { text: t, savedAt: now(), used: script.manuscript?.used ?? null }; return;
      }
      case 'clearScript': {
        open(); if (!shots.length) throw new AppError('目前沒有分鏡，不需要清空');
        await this.#keep(folder, x, '清空前的內容', '清空講稿及分鏡之前自動儲存', true);
        // 沒有儲存過文稿時，先把目前的旁白存成文稿，之後才能重新產生
        const t = script.manuscript?.text.trim() ? script.manuscript.text : scriptText({ chapters: script.chapters, shots });
        if (t) script.manuscript = { text: t, savedAt: script.manuscript?.text === t ? script.manuscript.savedAt : now(), used: null };
        await this.#clear(folder, x);
        script.chapters = PROJECT_TYPES[file.type].structure.map((name) => ({ id: `c-${randomUUID().slice(0, 8)}`, name })); script.aiCheck = null;
        file.sample = { passed: null, notes: [] }; file.soundPass = null; file.reviews = {}; return;
      }
      case 'pasteScript': {
        open();
        // 空行分段；段落太長時依句子拆開，讓每段約 10 秒內
        const swap = op.replace === true && shots.some((s) => s.narration.trim()), parts = text(op.text, MAX_MANUSCRIPT).split(/\r?\n\s*\r?\n|\r?\n/).map((p) => p.trim()).filter(Boolean).flatMap(splitLong);
        const said = parts.filter((p) => !HEADING.test(p));
        if (!said.length) throw new AppError('沒有可以匯入的文字');
        if (said.length > 300) throw new AppError('一次最多匯入 300 段');
        markUsed(script, op.text, swap);
        // 範本的空白分鏡依序填入旁白，沿用範本的章節
        if (isSkeleton(x)) {
          for (const s of shots) { const p = said.shift(); if (!p) break; s.narration = p; }
          const c = shots.at(-1)!.chapterId; for (const p of said) add(c, chapterEnd(c)).narration = p; return;
        }
        if (swap) await this.#clear(folder, x);
        // 「# 標題」只用來命名章節，不會唸出來
        const chapter = (name: string) => { const id = `c-${randomUUID().slice(0, 8)}`; script.chapters.push({ id, name }); return id; };
        let c = swap ? '' : shots.at(-1)?.chapterId ?? script.chapters[0].id;
        for (const p of parts) if (HEADING.test(p)) c = chapter(p.replace(HEADING, '').trim().slice(0, 60) || '未命名章節'); else { c ||= chapter('未命名章節'); add(c, chapterEnd(c)).narration = p; }
        return;
      }
      case 'deleteShot': {
        const s = shot(op.id);
        if (s.narration.trim()) open();
        await writeJson(join(this.dir(folder), 'trash', `${stamp()}_${s.id}.json`), s);
        shots.splice(shots.indexOf(s), 1);
        if (file.sample) file.sample.notes = file.sample.notes.filter((n) => n.shotId !== s.id);
        // 有專案版本用到這個分鏡的人聲或動畫時，檔案留在原處，之後才能還原
        if (!(await this.#versions(folder)).some((v) => v.data?.mixes[s.id])) await toTrash(join(this.dir(folder), 'trash'), this.shotDir(folder, s.id), s.id).catch((e) => { if (e.code !== 'ENOENT') throw e; });
        return;
      }
      case 'moveShot': {
        const s = shot(op.id), from = shots.indexOf(s), to = Math.max(0, Math.min(shots.length - 1, Math.trunc(op.to)));
        if (!Number.isFinite(to) || from === to) return;
        s.chapterId = shots[to].chapterId; // 移到別的章節時，歸到該章節
        shots.splice(from, 1); shots.splice(to, 0, s); return;
      }
      case 'splitShot': {
        open();
        const s = shot(op.id), a = s.narration.slice(0, op.at).trim(), b = s.narration.slice(op.at).trim();
        if (!a || !b) throw new AppError('請把游標放在要拆開的位置');
        const n = add(s.chapterId, shots.indexOf(s) + 1);
        s.narration = a; n.narration = b;
        n.sources = s.sources.map((y) => ({ ...y, id: randomUUID() })); return;
      }
      case 'narration': open(); shot(op.id).narration = text(op.text, 2000).replace(/\s*\r?\n\s*/g, '').trim(); return;
      case 'finalize': {
        if (op.on) {
          if (!shots.some((s) => s.narration.trim())) throw new AppError('講稿還是空的');
          script.finalized = true; script.finalizedAt = now();
        } else script.finalized = false;
        return;
      }
      case 'shot': patchShot(shot(op.id), op.patch, x); return;
      case 'sources': {
        const s = shot(op.id), old = new Map(s.sources.map((y) => [y.id, y]));
        s.sources = op.sources.map((y): SourceRef => {
          const n = { id: old.has(y.id) ? y.id : randomUUID(), claim: text(y.claim, 300).trim(), url: text(y.url, 2000).trim(), quote: text(y.quote, 2000).trim(), calc: text(y.calc, 300).trim(), verifiedByHuman: false };
          if (n.url && !/^https?:\/\//i.test(n.url)) throw new AppError('出處連結要以 http:// 或 https:// 開頭');
          const o = old.get(n.id); // 內容沒變才保留求證結果
          return o && o.claim === n.claim && o.url === n.url && o.quote === n.quote && o.calc === n.calc ? o : n;
        });
        return;
      }
      case 'verify': {
        const y = shot(op.id).sources.find((z) => z.id === op.sourceId) ?? fail('找不到出處');
        if (op.on && (!y.claim || !y.quote)) throw new AppError('請先填寫「說法」與「原文摘句」，再標示已求證');
        y.verifiedByHuman = op.on; y.checkedAt = op.on ? now() : undefined; y.verifiedBy = op.on ? this.lib.settings.reviewer || '本機使用者' : undefined; return;
      }
      case 'status': case 'statuses': {
        if (op.op === 'statuses' && (!Array.isArray(op.ids) || !op.ids.length)) throw new AppError('請先選取分鏡');
        const L = op.op === 'status' ? [shot(op.id)] : [...new Set(op.ids)].map(shot);
        if (!(op.status in STATUS_NAMES)) throw new AppError('狀態不正確');
        // 先全部確認過才寫入，不會只改到一半
        if (op.status === 'approved') for (const s of L) {
          const why = approveBlockers(s);
          if (!script.finalized) why.unshift('講稿還沒定稿');
          if (why.length) throw new AppError(`${s.id} 還不能審核通過：${why.join('；')}`, 409);
        }
        const reason = text(op.reason ?? '', 500).trim();
        if (op.status === 'needs_changes' && !reason) throw new AppError('請填寫需要修改的原因');
        for (const s of L) { s.storyboardStatus = op.status as ReviewStatus; s.reason = op.status === 'needs_changes' ? reason : ''; }
        return;
      }
      case 'marks': {
        const s = shot(op.id), mix = x.mixes.get(s.id), v = mix?.voice.versions.find((y) => y.version === op.version);
        if (!mix || !v || mix.voice.active !== op.version || s.media.voice?.stale) throw new AppError('人聲或旁白已經改變，請重新對齊', 409);
        const marks = op.marks.map((m) => ({ pos: m.pos, at: Math.round(m.at) })).sort((a, b) => a.pos - b.pos), bad = checkMarks(s.narration, cuesOf(s), marks, v.auto, v.ms);
        if (bad) throw new AppError(bad.message);
        v.marks = marks;
        return this.#touch(x, s, mix);
      }
      case 'note': {
        const s = shot(op.shotId), t = text(op.text, 1000).trim();
        if (!t) throw new AppError('請先輸入留言');
        if (!Number.isFinite(op.offsetMs)) throw new AppError('時間不正確');
        file.sample ??= { passed: null, notes: [] };
        file.sample.notes.push({ id: randomUUID(), shotId: s.id, offsetMs: Math.round(Math.max(0, Math.min(durationOf(s), op.offsetMs))), text: t, at: now(), done: false }); return;
      }
      case 'noteDone': (file.sample?.notes.find((n) => n.id === op.id) ?? fail('找不到這則留言')).done = !!op.on; return;
      case 'deleteNote': if (file.sample) file.sample.notes = file.sample.notes.filter((n) => n.id !== op.id); return;
      case 'passSample': {
        file.sample ??= { passed: null, notes: [] };
        if (!op.on) { file.sample.passed = null; return; }
        const why = sampleBlockers(await this.#view(folder, x));
        if (why.length) throw new AppError(`樣片還不能通過：${why.join('；')}`, 409);
        file.sample.passed = { at: now(), by: this.lib.settings.reviewer || '本機使用者', hash: sampleHash(x) }; return;
      }
      case 'passSound': {
        if (!op.on) { file.soundPass = null; return; }
        const why = soundBlockers(await this.#view(folder, x), this.lib.library.audio);
        if (why.length) throw new AppError(`配樂與音效還不能通過：${why.join('；')}`, 409);
        file.soundPass = { at: now(), by: this.lib.settings.reviewer || '本機使用者', hash: soundHash(x) }; return;
      }
      case 'clip': {
        const s = shot(op.id), mix = x.mixes.get(s.id) ?? emptyMix();
        if (op.clip) {
          const name = text(op.clip.file, 200), at = inside(this.dir(folder), 'assets', name); if (name !== safeName(name, 200)) throw new AppError('檔名不正確');
          const info = await probe(at); let clip: Clip;
          try { clip = cleanClip(op.clip, info); } catch (e) { throw new AppError((e as Error).message); }
          if ((clip.kind === 'video') !== (s.visualType === 'screen_recording') || s.visualType === 'animation') throw new AppError(`${s.id} 的畫面類型不是${clip.kind === 'video' ? '螢幕錄影' : '圖片'}，請先到分鏡修改`, 409);
          mix.clip = clip;
        } else mix.clip = null;
        return this.#touch(x, s, mix);
      }
      case 'sound': {
        const s = shot(op.id), mix = x.mixes.get(s.id) ?? emptyMix(), db = (k: keyof Sound, max: number) => { const v = op.sound?.[k]; if (typeof v !== 'number' || !Number.isFinite(v)) throw new AppError('音量設定不正確'); return Math.round(Math.max(-30, Math.min(max, v)) * 10) / 10; };
        // 錄影原音在預覽時無法放大，因此上限是原本的大小
        mix.sound = { voice: db('voice', 12), clip: db('clip', 0) };
        return this.#touch(x, s, mix);
      }
      case 'music': {
        const a = op.music?.pick && (this.lib.library.audio.find((y) => y.id === op.music.pick!.id && y.kind === 'music') ?? fail('素材庫找不到這首音樂'));
        file.music = { pick: a ? { id: a.id, name: a.name } : null, db: level(op.music?.db) }; return;
      }
      case 'sfx': {
        if (!Array.isArray(op.items) || new Set(op.items.map((y) => y.id)).size !== op.items.length) throw new AppError('音效設定不正確');
        for (const y of op.items) this.#setSfx(x, shot(y.id), y.cues); return;
      }
      case 'chapterStatus': {
        const part = partsOf({ chapters: script.chapters, shots, snapshot }, 'film').find((y) => y.chapterId === op.id) ?? fail('找不到這個章節');
        if (!(op.status in STATUS_NAMES)) throw new AppError('狀態不正確');
        const reason = text(op.reason ?? '', 500).trim();
        if (op.status === 'needs_changes' && !reason) throw new AppError('請填寫需要修改的原因');
        if (op.status === 'approved') { const r = renderOf(this.#outputs(x), op.id); if (!r || r.part.stale) throw new AppError(r ? '輸出後內容又有變動，請重新算這一章再檢查' : '這一章還沒有輸出影片', 409); }
        file.reviews = { ...file.reviews, [op.id]: { status: op.status, reason: op.status === 'needs_changes' ? reason : '', at: now(), by: this.lib.settings.reviewer || '本機使用者', hash: part.hash } }; return;
      }
      case 'privacy': file.keepAssets = op.keepAssets === true; return;
      case 'component': { const s = shot(op.id); if (op.component && !file.components?.some((c) => c.id === op.component)) throw new AppError('找不到這個範本動畫', 404); if (op.component) s.component = op.component; else delete s.component; return; }
      case 'take': {
        const s = shot(op.id), mix = x.mixes.get(s.id); if (!mix || !['voice', 'picture', 'sfx'].includes(op.track)) throw new AppError('找不到這個版本', 404);
        switchTake(s, mix, op.track, op.version, file.readings ?? [], snapshot.characters); return this.#touch(x, s, mix);
      }
      case 'proofStatus': {
        const s = shot(op.id), reason = text(op.reason ?? '', 500).trim();
        if (!(op.status in STATUS_NAMES)) throw new AppError('狀態不正確');
        if (op.status === 'needs_changes' && !reason) throw new AppError('請填寫需要修改的原因');
        if (op.status === 'approved') {
          const why = [...(s.storyboardStatus !== 'approved' ? ['分鏡還沒審核通過'] : []), ...(needsVoice(s) ? ['還沒有符合旁白的人聲'] : []), ...(needsPicture(s) ? ['畫面還沒完成'] : [])];
          if (why.length) throw new AppError(`${s.id} 還不能通過校對：${why.join('；')}`, 409);
          s.proofHash = renderHash([s], snapshot);
        }
        s.proofStatus = op.status; s.proofReason = reason; return;
      }
      case 'dropOrder': { const o = this.#order(x, op.id); if (o.state === 'draft' || o.state === 'accepted') { o.state = 'rejected'; o.error = ''; } return; }
      case 'finding': (x.proof.checks[op.shotId]?.findings.find((f) => f.id === op.id) ?? fail('找不到這筆檢查結果')).done = !!op.done; return;
      case 'applyJob': return this.#applyJob(folder, x, job ?? fail('找不到這筆 AI 建議，請重新產生'), op.ids, op.mute);
      case 'handoff': {
        x.handoff = { at: now(), step: nextStep(this.#status(x)) ?? 'proof', next: text(op.next, 1000).trim(), unresolved: text(op.unresolved, 3000).trim() };
        const dir = this.dir(folder);
        await writeJson(join(dir, 'handoff.json'), { schema: SCHEMA, ...x.handoff });
        await writeAtomic(join(dir, '接手文件.md'), handoffMarkdown(await this.#view(folder, x))); return;
      }
      default: throw new AppError('不支援的動作');
    }
  }

  /** 清空講稿與分鏡，原內容先備份；回傳範本的空白分鏡，讓新的分鏡沿用 */
  async #clear(folder: string, x: Loaded) {
    const { script, shots, file } = x;
    if (shots.length) await writeJson(join(this.dir(folder), 'trash', `${stamp()}_原講稿與分鏡.json`), { chapters: script.chapters, shots });
    const keep = isSkeleton(x) ? { chapters: script.chapters, shots: [...shots] } : null;
    shots.length = 0; script.chapters = [];
    // 還沒有任何算圖結果時，編號從 S01 重新開始
    if (!(await readdir(join(this.dir(folder), 'shots')).catch(() => [])).length && !(await this.#versions(folder)).length) file.nextShot = 1;
    return (chapter: string, k: number) => { const from = keep?.chapters.find((y) => y.name === chapter); return from && keep!.shots.filter((y) => y.chapterId === from.id)[k]; };
  }
  /** 套用 AI 建議；只能動到請求範圍內的內容，不能改狀態、不能標示已求證 */
  async #applyJob(folder: string, x: Loaded, job: Job, ids?: string[], mute: string[] = []) {
    const r = job.result, { script, shots, file } = x;
    if (job.folder !== folder || job.state !== 'done' || !r) throw new AppError('這筆 AI 建議無法套用', 409);
    if (r.kind === 'revise') throw new AppError('修改單請到校對台確認');
    if (r.kind === 'sfx') throw new AppError('音效設計好就會直接套用');
    if (job.applied && r.kind !== 'plan' && r.kind !== 'sources') throw new AppError('這筆建議已經套用過了', 409);
    const shot = (id: string) => shots.find((s) => s.id === id) ?? fail(`分鏡 ${id} 已不存在，請重新產生建議`);
    const source = (claim: string, url = '', quote = ''): SourceRef => ({ id: randomUUID(), claim, url, quote, calc: '', verifiedByHuman: false });
    if ((r.kind === 'draft' || r.kind === 'rewrite' || r.kind === 'split') && script.finalized) throw new AppError('講稿已定稿，AI 不能更動', 409);
    const adopt = async (s: Shot, { file: name, ...patch }: Omit<PlanProposal, 'id'>) => {
      patchShot(s, patch, x);
      // 說明中指定的素材直接選好；已經選過同一個檔案時，保留原本的剪輯
      if (!name || s.visualType === 'animation' || s.media.clip?.file === name) return;
      const info = await probe(inside(this.dir(folder), 'assets', name)).catch(() => null), mix = x.mixes.get(s.id) ?? emptyMix();
      if (info && (info.kind === 'video') === (s.visualType === 'screen_recording')) { mix.clip = cleanClip({ ...info, file: name, start: 0, end: info.srcMs, fit: 'hold', keepSound: false, zooms: [], marks: [] }, info); this.#touch(x, s, mix); }
    };
    const clear = () => this.#clear(folder, x);
    switch (r.kind) {
      case 'split': {
        // 使用者在預覽改成不唸的句子；旁白仍照原文，整個分鏡都不唸就不建立
        let n = 0; const chapters = r.chapters.map((c) => ({ ...c, shots: c.shots.flatMap(({ lines, ...s }) => { const at = n++, L = lines.filter((_, i) => !mute.includes(`${at}-${i}`)); return L.length ? [{ ...s, narration: joined(L) }] : []; }) })).filter((c) => c.shots.length);
        if (!chapters.length) throw new AppError('所有句子都設成不唸了，沒有分鏡可以採用');
        const fresh = r.replace || !shots.some((s) => s.narration.trim()), old = fresh ? await clear() : () => undefined;
        if (job.input.kind === 'split') markUsed(script, job.input.text, fresh);
        for (const c of chapters) {
          const id = `c-${randomUUID().slice(0, 8)}`; script.chapters.push({ id, name: c.name });
          for (const [k, { narration, note, ...plan }] of c.shots.entries()) {
            const s = newShot(file.nextShot++, id), from = old(c.name, k); shots.push(s);
            s.narration = text(narration, 2000); s.note = text(note, 4000);
            if (from) Object.assign(s, { sfx: from.sfx, ...(from.component && { component: from.component }) });
            await adopt(s, plan);
          }
        }
        script.aiCheck = null; return;
      }
      case 'draft': {
        const old = await clear();
        script.chapters = r.chapters.map((c) => ({ id: `c-${randomUUID().slice(0, 8)}`, name: c.name }));
        r.chapters.forEach((c, i) => c.paragraphs.forEach((p, k) => {
          const s = newShot(file.nextShot++, script.chapters[i].id), plan = old(c.name, k);
          if (plan) { const { visualType, summary, note, layout, chart, advice, characters, sfx, component } = plan; Object.assign(s, { visualType, summary, note, layout, chart, advice, characters, sfx, ...(component && { component }) }); }
          s.narration = p.text; s.sources = p.claims.map((y) => source(y)); shots.push(s);
        }));
        script.aiCheck = null; return;
      }
      case 'rewrite': {
        const s = shot(r.id);
        if (s.narration !== r.before) throw new AppError(`${r.id} 在 AI 作業期間已被修改，請重新產生建議`, 409);
        s.narration = r.after; return;
      }
      case 'plan': {
        for (const p of r.plans) if (!ids || ids.includes(p.id)) {
          const s = shot(p.id), { id: _id, ...patch } = p;
          await adopt(s, patch);
          if (s.storyboardStatus === 'needs_changes') { s.storyboardStatus = 'pending'; s.reason = ''; }
        }
        return;
      }
      case 'sources': {
        const s = shot(r.id);
        r.sources.forEach((y, i) => {
          if (ids && !ids.includes(String(i))) return;
          const empty = s.sources.find((z) => !z.url && !z.quote && z.claim === y.claim);
          if (empty) Object.assign(empty, { url: y.url, quote: y.quote }); else if (!s.sources.some((z) => z.url === y.url && z.quote === y.quote && z.claim === y.claim)) s.sources.push(source(y.claim, y.url, y.quote));
        });
        return;
      }
      case 'check': fail('檢查結果不需要套用');
    }
  }
  /** 換掉一個分鏡的音效；音效本身沒變時只記下已經設計過，不影響校對 */
  #setSfx(x: Loaded, s: Shot, L: unknown) {
    if (!Array.isArray(L) || L.length > 20) throw new AppError('一個分鏡最多 20 個音效');
    const was = hash(s.sfx ?? []), cues = L.map((c: SfxCue): SfxCue => {
      const a = this.lib.library.audio.find((y) => y.id === c?.id && y.kind === 'sfx') ?? s.sfx?.find((y) => y.id === c?.id) ?? fail('素材庫找不到這個音效'), w = c.word, at = (v: unknown, lo: number) => (typeof v === 'number' && Number.isFinite(v) ? Math.round(Math.max(lo, Math.min(120000, v))) : (() => { throw new AppError('音效的時間不正確'); })());
      return { id: a.id, name: a.name, db: level(c.db), at: at(c.at, 0), ...(w && { word: { pos: at(w.pos, 0), text: text(w.text, 40), shift: at(w.shift, -120000) } }), ...(c.why && { why: text(c.why, 200) }) };
    });
    s.sfx = cues; const t = cueTimes({ ...s, media: mediaOf(s, x.mixes.get(s.id) ?? emptyMix(), x.file.readings ?? [], x.snapshot.characters) }), order = cues.map((_, i) => i).sort((a, b) => t[a] - t[b]); s.sfx = order.map((i) => cues[i]);
    if (hash(s.sfx) !== was) this.#touch(x, s, x.mixes.get(s.id) ?? emptyMix());
  }
  /** AI 設計的音效直接寫入；設計期間旁白改過的分鏡不寫入，回傳它們的編號 */
  saveSfx = async (folder: string, items: { id: string; cues: SfxCue[]; narration: string }[]) => {
    const late: string[] = [];
    await this.#edit(folder, (x) => { for (const y of items) { const s = x.shots.find((z) => z.id === y.id); if (!s) continue; if (s.narration !== y.narration) late.push(s.id); else this.#setSfx(x, s, y.cues); } }, { keep: true, from: { by: 'ai', note: 'AI 設計音效' } });
    return late;
  };
  /** AI 檢查的結果直接記錄在專案，不改動講稿 */
  saveCheck = (folder: string, textHash: string, findings: Finding[]) => this.#lock(folder, async () => {
    const x = await this.#must(folder);
    x.script.aiCheck = { at: now(), textHash, findings };
    await this.#write(folder, x);
  });

  #latest(s: Snapshot): Snapshot {
    const l = this.lib.library, pick = <T extends { id: string }>(list: T[], x: T) => structuredClone(list.find((y) => y.id === x.id) ?? x);
    return { characters: s.characters.map((c) => pick(l.characters, c)), style: s.style && pick(l.styles, s.style), fonts: s.fonts && { title: pick(l.fonts, s.fonts.title), body: pick(l.fonts, s.fonts.body), number: pick(l.fonts, s.fonts.number) } };
  }
  /** 角色圖片一併複製到專案；字體只記名稱與授權，避免散布沒有授權的字體檔 */
  async #saveSnapshot(folder: string, x: Loaded) {
    const dir = join(this.dir(folder), 'snapshot');
    await mkdir(dir, { recursive: true });
    for (const f of picsOf(x.snapshot.characters)) await cp(inside(this.lib.filesDir, f), inside(dir, f), { force: false }).catch((e) => { if (e.code !== 'ENOENT') throw e; });
    await Promise.all([writeJson(join(dir, 'characters.json'), x.snapshot.characters), writeJson(join(dir, 'style.json'), x.snapshot.style), writeJson(join(dir, 'fonts.json'), x.snapshot.fonts)]);
  }

  async #read(folder: string): Promise<Loaded | null> {
    const dir = this.dir(folder), file = await readJson<ProjectFile>(join(dir, 'project.json'));
    if (!file) return null;
    if (!(file.schema >= 1)) throw new AppError('不是導演台的專案檔', 422);
    if (file.schema > PROJECT_SCHEMA) throw new AppError('這個專案由較新版的導演台建立，請更新程式後再開啟', 409);
    const [script, board, characters, style, fonts, handoff, proof] = await Promise.all([
      readJson<ScriptFile>(join(dir, 'script.json')), readJson<BoardFile>(join(dir, 'storyboard.json')), readJson<Snapshot['characters']>(join(dir, 'snapshot/characters.json')),
      readJson<Snapshot['style']>(join(dir, 'snapshot/style.json')), readJson<FontSet>(join(dir, 'snapshot/fonts.json')), readJson<Handoff>(join(dir, 'handoff.json')), readJson<ProofFile>(join(dir, 'proof.json')),
    ]);
    if (!script || !board) throw new AppError('專案缺少 script.json 或 storyboard.json', 422);
    const mixes = new Map((await Promise.all(script.paragraphs.map(async (s): Promise<[string, Mix | null]> => [s.id, await readJson<Mix>(join(this.shotDir(folder, s.id), 'mix.json'))]))).filter((m): m is [string, Mix] => !!m[1]));
    const old = board.shots.some((s) => !s.layout), changed = upgradeSound(file, board.shots, (id) => mixes.get(id)), shots = shotsOf(script, board);
    const x: Loaded = { file, script, shots, snapshot: { characters: characters ?? [], style, fonts }, handoff, mixes, proof: proof ?? { schema: SCHEMA, orders: [], checks: {} }, dirty: new Set(), upgraded: old || changed };
    this.#link(x);
    return x;
  }
  async #must(folder: string) { const x = (await this.#read(folder)) ?? fail('找不到這個專案'); await this.#fillCast(folder, x); return x; }
  /** 專案裡的角色缺性別或聲音時，用全域設定補上；已經指定的不改。補上後會讓做好的人聲失效時不補聲音，由人決定要不要更新 */
  async #fillCast(folder: string, x: Loaded) {
    const cast = x.snapshot.characters, take = (s: Shot) => activeOf((x.mixes.get(s.id) ?? emptyMix()).voice); let any = false;
    for (const [i, c] of cast.entries()) {
      const g = this.lib.library.characters.find((y) => y.id === c.id); if (!g || (c.gender || !g.gender) && (c.voice || !g.voice)) continue;
      const gender = c.gender ?? g.gender, full: Character = { ...structuredClone(g), ...c, gender, voice: c.voice ?? (gender === g.gender ? structuredClone(g.voice) : undefined) };
      cast[i] = full;
      if (!c.voice && full.voice && x.shots.some((s) => { const v = take(s); return !!v && !s.media.voice?.stale && !!voiceStale(v, s, x.file.readings ?? [], cast); })) full.voice = undefined;
      if (full.gender !== c.gender || full.voice !== c.voice) any = true;
    }
    if (any) { this.#link(x); await writeJson(join(this.dir(folder), 'snapshot/characters.json'), cast); }
  }

  async #write(folder: string, x: Loaded) {
    const dir = this.dir(folder), board = boardOf(x);
    if (x.upgraded) { await cp(join(dir, 'storyboard.json'), join(dir, 'trash', `${stamp()}_舊版分鏡.json`)); x.upgraded = false; }
    x.file.schema = PROJECT_SCHEMA;
    // 先寫分鏡再寫講稿：中途中斷時，分鏡以講稿為準重新對應
    await writeJson(join(dir, 'storyboard.json'), board);
    await writeJson(join(dir, 'script.json'), x.script);
    await writeJson(join(dir, 'project.json'), x.file);
    if (x.proof.orders.length || Object.keys(x.proof.checks).length) await writeJson(join(dir, 'proof.json'), x.proof);
  }

  /** 每份人聲的嘴巴開合；聲音檔不會改變，算過就記住 */
  #talk = new Map<string, string>();
  async #mouths(folder: string, shots: Shot[]) {
    await Promise.all(shots.map(async (s) => {
      const v = s.media.voice; if (!v) return;
      const file = join(this.shotDir(folder, s.id), v.file), key = `${file}|${v.createdAt}|${v.ms}`;
      // 讀不到聲音檔時，嘴型改用推算的時間
      if (!this.#talk.has(key)) { const t = await readFile(file).then(talkOf).catch(() => null); if (t === null) return; if (this.#talk.size > 2000) this.#talk.clear(); this.#talk.set(key, t); }
      v.talk = this.#talk.get(key);
    }));
  }
  async #view(folder: string, x: Loaded): Promise<Project> {
    await this.#mouths(folder, x.shots);
    const dir = this.dir(folder), { nextShot: _n, sample: _s, renders: _r, reviews: _w, ...meta } = x.file, latest = this.#latest(x.snapshot), outdated: string[] = [];
    if (hash(latest.characters) !== hash(x.snapshot.characters)) outdated.push('角色');
    if (hash(latest.style) !== hash(x.snapshot.style)) outdated.push('風格');
    if (hash(latest.fonts) !== hash(x.snapshot.fonts)) outdated.push('字體');
    const assets = await Promise.all((await readdir(join(dir, 'assets'), { withFileTypes: true }).catch(() => [])).filter((e) => e.isFile() && !e.name.endsWith('.part')).map(async (e) => ({ name: e.name, size: (await stat(join(dir, 'assets', e.name))).size })));
    const missingGlyphs: Project['missingGlyphs'] = [], all = x.shots.flatMap((s) => [s.narration, ...screenText(s), ...(pageOf(s) && /萬|億/.test(s.overlayText.join()) ? ['萬億'] : [])]).join('');
    for (const f of new Map(Object.values(x.snapshot.fonts ?? {}).map((f) => [f.id, f])).values()) if (f.file) {
      const chars = await missingChars(inside(this.lib.filesDir, f.file), all).catch(() => ['（找不到字體檔）']);
      if (chars.length) missingGlyphs.push({ font: f.name, chars: chars.slice(0, 40).join('') });
    }
    const at = new Map(x.shots.map((s) => [s.id, s]));
    return { ...meta, keepAssets: x.file.keepAssets ?? false, orders: x.proof.orders.filter((o) => at.has(o.shotId)).map((o) => ({ ...o, stale: (o.state === 'draft' || o.state === 'accepted') && o.base !== orderBase(at.get(o.shotId)!) })), checks: Object.fromEntries(Object.entries(x.proof.checks).filter(([id]) => at.has(id)).map(([id, { hash: h, ...c }]) => [id, { ...c, stale: h !== renderHash([at.get(id)!], x.snapshot) }])), readings: x.file.readings ?? [], music: x.file.music ?? NO_MUSIC, components: x.file.components ?? [], folder, path: dir, snapshot: x.snapshot, outdated, missingGlyphs, manuscript: x.script.manuscript ?? null, chapters: x.script.chapters, shots: x.shots, finalized: x.script.finalized, finalizedAt: x.script.finalizedAt, aiCheck: x.script.aiCheck, textHash: textHashOf(x.shots), handoff: x.handoff, sample: this.#sample(x), soundPass: this.#soundPass(x), assets, ...this.#outputs(x) };
  }
}

function fail(message: string): never { throw new AppError(message, 404); }
/** 記下文稿產生到哪裡，之後才能只加入新增的部分 */
function markUsed(script: ScriptFile, t: string, whole: boolean) {
  const m = script.manuscript ??= { text: t, savedAt: now(), used: null }, i = m.text.lastIndexOf(t);
  if (i >= 0) m.used = m.text.slice(0, i + t.length); else if (whole) m.used = t;
}
/** 分鏡拆成講稿與分鏡表兩個檔案存放 */
function boardOf(x: Loaded): BoardFile {
  x.script.paragraphs = x.shots.map(({ id, chapterId, narration, sources }) => ({ id, chapterId, narration, sources }));
  return { schema: PROJECT_SCHEMA, shots: x.shots.map(({ chapterId: _c, narration: _n, sources: _s, media: _m, ...rest }) => rest) };
}
function shotsOf(script: ScriptFile, board: BoardFile): Shot[] {
  const plans = new Map(board.shots.map((s) => [s.id, upgradeShot(s)]));
  return script.paragraphs.map((p): Shot => ({ ...newShot(0, p.chapterId), ...plans.get(p.id), ...p }));
}

function patchShot(s: Shot, p: ShotPatch, x: Loaded) {
  if (p.layout !== undefined) { if (p.layout !== 'auto' && !isLayout(p.layout)) throw new AppError('版面不正確'); s.layout = p.layout; s.visualType = visualOf(p.layout); }
  if (p.chart !== undefined) { if (!['bar', 'line', 'pie'].includes(p.chart)) throw new AppError('圖表種類不正確'); s.chart = p.chart; }
  if (p.summary !== undefined) s.summary = text(p.summary, 500).trim();
  if (p.note !== undefined) s.note = text(p.note, 4000).replace(/\r\n?/g, '\n').trim();
  if (p.overlayText) { const L = p.overlayText.map((t) => text(t, 300).replace(/\s*\n\s*/g, ' ').trim()).filter(Boolean); if (L.length > 12) throw new AppError('畫面文字最多 12 行'); s.overlayText = L; }
  if (p.advice !== undefined) { const a = p.advice, o = a?.other; if (o && !isLayout(o.layout)) throw new AppError('版面不正確'); s.advice = a && { why: text(a.why, 300), idea: text(a.idea, 600), lack: text(a.lack, 300), other: o ? { layout: o.layout, chart: ['bar', 'line', 'pie'].includes(o.chart) ? o.chart : 'bar', lines: o.lines.slice(0, 12).map((t) => text(t, 300)) } : null }; }
  if (p.characters) {
    for (const c of p.characters) if (!x.snapshot.characters.find((y) => y.id === c.characterId)?.expressions.some((e) => e.name === c.expression)) throw new AppError('角色或表情不在這個專案中');
    s.characters = p.characters.map(({ characterId, expression, gesture, pose, turns = [] }) => {
      const g = gestureOf(gesture); if (g === null) throw new AppError('手勢不正確');
      if (!Array.isArray(turns) || turns.length > 6 || turns.some((t) => typeof t?.pose !== 'string' || !Number.isInteger(t.word?.pos) || typeof t.word?.text !== 'string' || !t.word.text)) throw new AppError('換姿勢的設定不正確，一個分鏡最多 6 次');
      const gone = missingPose(x.snapshot.characters.find((y) => y.id === characterId)!, { pose, turns }); if (gone) throw new AppError(`這個專案的角色沒有「${gone}」這個姿勢`);
      return { characterId, expression, ...(g && { gesture: g }), ...(pose && { pose }), ...(turns.length && { turns: turns.map((t) => ({ word: { pos: t.word.pos, text: text(t.word.text, 40) }, pose: t.pose })) }) };
    });
  }
  if (p.durationMs !== undefined) {
    if (p.durationMs !== null && !(p.durationMs >= 1000 && p.durationMs <= 120000)) throw new AppError('長度要在 1～120 秒之間');
    s.durationMs = p.durationMs;
  }
  if (durationOf(s) > 120000) throw new AppError('單一分鏡不可超過 120 秒，請拆成兩段');
}

/** 超過約 12 秒的段落依句子拆開 */
export function splitLong(p: string): string[] {
  if (p.length <= 54) return [p];
  const out: string[] = [];
  for (const s of p.match(/[^。！？!?]+[。！？!?]*[」』"]?/g) ?? [p]) {
    if (out.length && (out.at(-1) + s).length <= 45) out[out.length - 1] += s; else out.push(s);
  }
  return out.map((s) => s.trim()).filter(Boolean);
}
