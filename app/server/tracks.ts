// 軌道版本：人聲、畫面、音效、音樂各自保留歷次版本。這裡負責記錄、列出與切換，舊版一律不刪除
import { createHash } from 'node:crypto';
import { durationOf, seconds } from '../shared/rules.ts';
import { readingsIn } from '../shared/readings.ts';
import { isDrawn, isPage, layoutName, oldOf } from '../shared/page.ts';
import { SOUND } from '../shared/sound.ts';
import { SCHEMA } from '../shared/types.ts';
import { canRead, speakerOf } from '../shared/voices.ts';
import type { AudioPick, Character, Clip, ClipTake, Mix, MusicTake, PageTake, Reading, SfxTake, Shot, TakeFrom, TakeInfo, Track, TrackKind, TrackList, VoiceTake } from '../shared/types.ts';
import { AppError, now } from './files.ts';

export const hash = (v: unknown) => createHash('sha256').update(JSON.stringify(v)).digest('hex').slice(0, 16);
/** 動畫依據的分鏡內容；改了這些就要重做動畫。只換人聲時不必重做，因為動畫會依旁白時間播放 */
/** 手勢由導演台加上，改手勢不必重做動畫 */
const castOf = (s: Shot) => s.characters.map(({ characterId, expression }) => ({ characterId, expression })), handsOf = (s: Shot) => s.characters.flatMap((c) => (c.gesture ? [[c.characterId, c.gesture]] : []));
export const pictureHash = (s: Shot) => {
  const old = oldOf(s); if (old && isDrawn(s)) return hash([s.narration, s.visualType, s.summary, old.motion, s.overlayText, castOf(s)]);
  // 文字加動畫的文字由導演台排版，改文字不必重做動畫
  return hash([2, s.narration, s.layout, s.summary, s.note, s.advice?.idea ?? '', s.layout === 'text_animation' ? [] : s.overlayText, castOf(s)]);
};
/** 輸出時看得到的畫面；內容變動時，之前的輸出與檢查就過期 */
export const lookOf = (s: Shot) => {
  const page = [s.layout, s.chart, s.summary, s.overlayText];
  if (isPage(s)) return [...page, s.characters];
  if (s.visualType !== 'animation') return s.layout === 'image' && s.overlayText.length ? [s.media.clip, ...page] : s.media.clip;
  const hands = handsOf(s), version = s.media.picture?.version;
  return s.layout === 'text_animation' ? [version, ...page, ...(hands.length ? [hands] : [])] : hands.length ? [version, hands] : version;
};
export const activeOf = <T extends { version: number }>(t: Track<T>) => t.versions.find((v) => v.version === t.active) ?? null;
export const emptyMix = (): Mix => ({ schema: SCHEMA, voice: { active: 0, versions: [] }, picture: { active: 0, versions: [] } });
export type From = TakeFrom & { note?: string };

type ClipState = Pick<ClipTake, 'clip' | 'db' | 'durationMs'>;
type PageState = Pick<PageTake, 'layout' | 'chart' | 'summary' | 'overlayText' | 'durationMs'>;
type SfxState = Pick<SfxTake, 'pick' | 'db' | 'at'>;
type MusicState = Pick<MusicTake, 'pick' | 'db'>;
/** 一個分鏡四個軌道目前的設定 */
export interface TrackState { voice: number; clip: ClipState | null; page: PageState | null; durationMs: number | null; overlayText: string[]; sfx: SfxState; music: MusicState }
const pick = (p: AudioPick | null) => p && { id: p.id, name: p.name };
export function stateOf(s: Shot, m: Mix | undefined): TrackState {
  const snd = m?.sound ?? SOUND, c = s.visualType !== 'animation' && m?.clip;
  return structuredClone({ voice: snd.voice, clip: c ? { clip: c, db: snd.clip, durationMs: s.durationMs } : null, page: isPage(s) && s.layout !== 'auto' ? { layout: s.layout, chart: s.chart, summary: s.summary, overlayText: s.overlayText, durationMs: s.durationMs } : null, durationMs: s.durationMs, overlayText: s.overlayText, sfx: { pick: pick(s.sfx), db: snd.sfx, at: snd.sfxAt }, music: { pick: pick(s.music), db: snd.music } });
}
const same = (a: unknown, b: unknown) => hash(a) === hash(b);
const next = (t: Track<{ version: number }>) => Math.max(0, ...t.versions.map((v) => v.version)) + 1;
const stampOf = (from: From) => ({ createdAt: now(), note: from.note ?? '', by: from.by ?? ('human' as const), ...(from.orderId && { orderId: from.orderId }) });

/** 設定改變時加入一版；和既有的某一版相同就直接沿用那一版 */
function put<S extends object, T extends S & { version: number }>(old: Track<T> | undefined, was: S | null, is: S, from: From): Track<T> {
  const t = old ?? { active: 0, versions: [] }, keys = Object.keys(is) as (keyof S)[], body = (v: S) => Object.fromEntries(keys.map((k) => [k, v[k]])), add = (v: S, meta: object) => { const version = next(t); t.versions.push({ version, ...meta, ...structuredClone(v) } as unknown as T); t.active = version; };
  if (!t.versions.length && was) add(was, { createdAt: '', note: '', by: 'human' });
  const hit = t.versions.findLast((v) => same(body(v), body(is)));
  if (hit) t.active = hit.version; else add(is, stampOf(from));
  return t;
}
/** 比對前後設定，把有變動的軌道記成新的一版；回傳有沒有記錄 */
export function record(s: Shot, m: Mix, was: TrackState, from: From = {}): boolean {
  const is = stateOf(s, m), v = activeOf(m.voice), c = activeOf(m.picture); let any = false;
  if (v && was.voice !== is.voice) {
    v.db ??= was.voice; any = true;
    const hit = m.voice.versions.findLast((y) => y.file === v.file && y.db === is.voice);
    if (hit) m.voice.active = hit.version;
    else { const { orderId: _o, took: _t, ...rest } = v, version = next(m.voice); m.voice.versions.push({ ...structuredClone(rest), ...stampOf(from), version, db: is.voice }); m.voice.active = version; }
  }
  if (isDrawn(s) && c && was.durationMs !== is.durationMs) {
    // 只改長度時沿用同一個動畫檔，動作會依新的長度播放
    if (c.durationMs === undefined) c.durationMs = was.durationMs;
    c.overlayText ??= was.overlayText; any = true;
    const hit = m.picture.versions.findLast((y) => y.file === c.file && y.durationMs === is.durationMs);
    if (hit) m.picture.active = hit.version;
    else { const { orderId: _o, took: _t, ...rest } = c, version = next(m.picture); m.picture.versions.push({ ...structuredClone(rest), ...stampOf(from), version, durationMs: is.durationMs }); m.picture.active = version; }
  }
  if (isDrawn(s) && c && !c.overlayText && !same(was.overlayText, is.overlayText)) { c.overlayText = was.overlayText; any = true; }
  if (is.clip && !same(was.clip, is.clip)) { m.clips = put<ClipState, ClipTake>(m.clips, was.clip, is.clip, from); any = true; }
  if (is.page && was.page && !same(was.page, is.page)) { m.pages = put<PageState, PageTake>(m.pages, was.page, is.page, from); any = true; }
  if (!same(was.sfx, is.sfx)) { m.sfx = put<SfxState, SfxTake>(m.sfx, was.sfx, is.sfx, from); any = true; }
  if (!same(was.music, is.music)) { m.music = put<MusicState, MusicTake>(m.music, was.music, is.music, from); any = true; }
  return any;
}

const dB = (v: number) => (v ? `${v > 0 ? '+' : ''}${v} dB` : ''), join = (L: (string | false | undefined)[]) => L.filter(Boolean).join('・');
const SOURCE = { record: '錄音', import: '匯入', local: '本機 TTS', cloud: 'Azure' } as const;
export const voiceText = (v: Pick<VoiceTake, 'source' | 'ms' | 'db'>, db = v.db ?? 0) => join([SOURCE[v.source], seconds(v.ms), dB(db)]);
export const clipText = (c: Clip, db = 0) => join([c.file, c.kind === 'video' && `${(c.start / 1000).toFixed(1)}–${(c.end / 1000).toFixed(1)} 秒`, c.zooms.length > 0 && `放大 ${c.zooms.length}`, c.marks.length > 0 && `標示 ${c.marks.length}`, c.keepSound && `保留原音 ${dB(db)}`.trim(), c.kind === 'video' && c.fit === 'speed' && '微調速度']);
export const pageText = (x: PageState) => join([layoutName(x.layout), x.overlayText.length > 0 && `${x.overlayText.length} 行`, x.durationMs ? `指定 ${seconds(x.durationMs)}` : '']);
export const sfxText = (x: SfxState) => (x.pick ? join([x.pick.name, `第 ${(x.at / 1000).toFixed(1)} 秒`, dB(x.db)]) : '沒有音效');
export const musicText = (x: MusicState) => (x.pick ? join([x.pick.name, dB(x.db)]) : '沒有音樂');

/** 說話的角色換了聲音時，用舊聲音做的人聲要重做；自己錄的由使用者決定，不判斷 */
const otherVoice = (v: VoiceTake, s: Shot, cast: Character[]) => { const now = speakerOf(cast, s)?.voice; return !!now && (v.source === 'local' || v.source === 'cloud') && (now.source !== v.source || now.speaker !== v.speaker); };
export const voiceStale = (v: VoiceTake, s: Shot, readings: Reading[], cast: Character[]) => (v.narration !== s.narration ? '旁白已改過' : canRead(v) && JSON.stringify(v.readings ?? []) !== JSON.stringify(readingsIn(s.narration, readings)) ? '指定讀音已改過' : otherVoice(v, s, cast) ? '和角色指定的聲音不同' : '');
/** 目前的動畫是不是要重做 */
const pictureOld = (s: Shot, m: Mix) => { const c = activeOf(m.picture); return !!c && c.inputHash !== pictureHash(s); };

/** 每個軌道的版本清單，給畫面顯示。bad 是不能切換的原因 */
export function trackList(s: Shot, m: Mix, readings: Reading[], cast: Character[]): TrackList {
  const st = stateOf(s, m), info = (v: { version: number; createdAt: string; note?: string } & TakeFrom, text: string, bad = ''): TakeInfo => ({ version: v.version, at: v.createdAt, by: v.by ?? 'human', text, note: v.note ?? '', bad });
  const of = <T extends SfxTake | MusicTake | ClipTake | PageTake>(t: Track<T> | undefined, now: string, text: (v: T) => string, bad: (v: T) => string = () => '') => (t?.versions.length ? { active: t.active, list: t.versions.map((v) => info(v, text(v), bad(v))) } : { active: 1, list: [{ version: 1, at: '', by: 'human' as const, text: now, note: '', bad: '' }] });
  return {
    voice: { active: m.voice.active, list: m.voice.versions.map((v) => info(v, voiceText(v, v.version === m.voice.active ? st.voice : v.db ?? st.voice), voiceStale(v, s, readings, cast))) },
    picture: st.page ? of(m.pages, pageText(st.page), pageText) : s.visualType === 'animation'
      // 內容改過、還沒重做時沒有「目前版本」，這時可以選回任何一版
      ? { active: pictureOld(s, m) ? 0 : m.picture.active, list: m.picture.versions.map((v) => info(v, join([v.model || '動畫', v.durationMs ? `指定 ${seconds(v.durationMs)}` : '']), pictureHash({ ...s, overlayText: v.overlayText ?? s.overlayText }) !== v.inputHash ? '分鏡內容已改過' : '')) }
      : st.clip ? of(m.clips, clipText(st.clip.clip, st.clip.db), (v) => clipText(v.clip, v.db), (v) => ((v.clip.kind === 'video') === (s.visualType === 'screen_recording') ? '' : '畫面類型不同')) : { active: 0, list: [] },
    sfx: of(m.sfx, sfxText(st.sfx), sfxText), music: of(m.music, musicText(st.music), musicText),
  };
}
/** 還原專案版本時合併軌道紀錄：採用版本與設定以舊的為準，之後才做的版本仍留在清單，版本號才不會重複 */
export function mergeMix(s: Shot, old: Mix | undefined, cur: Mix | null): Mix | null {
  if (!old && !cur) return null;
  const m = structuredClone(old ?? emptyMix()), L = <T extends { version: number }>(a: Track<T> | undefined, b: Track<T> | undefined) => [...(a?.versions ?? []), ...structuredClone(b?.versions ?? []).filter((v) => !a?.versions.some((y) => y.version === v.version))].sort((x, y) => x.version - y.version);
  if (cur) { m.voice.versions = L(m.voice, cur.voice); m.picture.versions = L(m.picture, cur.picture); }
  const st = stateOf(s, m), keep = <S extends object, T extends S & { version: number }>(a: Track<T> | undefined, b: Track<T> | undefined, is: S | null): Track<T> | undefined => {
    const versions = L(a, b), keys = Object.keys(is ?? {}) as (keyof S)[], hit = is && versions.findLast((v) => same(Object.fromEntries(keys.map((k) => [k, v[k]])), Object.fromEntries(keys.map((k) => [k, is[k]]))));
    return versions.length && (hit || a) ? { active: hit ? hit.version : a!.active, versions } : undefined;
  };
  const clips = keep<ClipState, ClipTake>(m.clips, cur?.clips, st.clip), sfx = keep<SfxState, SfxTake>(m.sfx, cur?.sfx, st.sfx), pages = keep<PageState, PageTake>(m.pages, cur?.pages, st.page), music = keep<MusicState, MusicTake>(m.music, cur?.music, st.music);
  delete m.clips; delete m.pages; delete m.sfx; delete m.music;
  return { ...m, ...(clips && { clips }), ...(pages && { pages }), ...(sfx && { sfx }), ...(music && { music }) };
}

/** 切換到某一版；直接修改 s 與 m */
export function switchTake(s: Shot, m: Mix, track: TrackKind, version: number, readings: Reading[], cast: Character[]) {
  const row = trackList(s, m, readings, cast)[track]?.list.find((v) => v.version === version);
  if (!row) throw new AppError('找不到這個版本', 404);
  if (row.bad) throw new AppError(`不能切換到第 ${version} 版：${row.bad}`, 409);
  const snd = { ...(m.sound ?? SOUND) }, find = <T extends { version: number }>(t?: Track<T>) => { const v = t?.versions.find((y) => y.version === version); if (t && v) t.active = version; return v && structuredClone(v); };
  if (track === 'voice') { const old = activeOf(m.voice); if (old) old.db ??= snd.voice; snd.voice = find(m.voice)!.db ?? snd.voice; }
  if (track === 'picture' && isPage(s)) { const v = find(m.pages); if (v) Object.assign(s, { layout: v.layout, chart: v.chart, summary: v.summary, overlayText: v.overlayText, durationMs: v.durationMs }); }
  else if (track === 'picture' && s.visualType === 'animation') {
    const old = activeOf(m.picture); if (old && !pictureOld(s, m)) { old.overlayText ??= s.overlayText; if (old.durationMs === undefined) old.durationMs = s.durationMs; }
    const v = find(m.picture)!; if (v.overlayText) s.overlayText = v.overlayText; if (v.durationMs !== undefined) s.durationMs = v.durationMs;
  } else if (track === 'picture') { const v = find(m.clips); if (v) { m.clip = v.clip; snd.clip = v.db; if (v.durationMs !== undefined) s.durationMs = v.durationMs; } }
  if (track === 'sfx') { const v = find(m.sfx); if (v) { s.sfx = v.pick; snd.sfx = v.db; snd.sfxAt = v.at; } }
  if (track === 'music') { const v = find(m.music); if (v) { s.music = v.pick; snd.music = v.db; } }
  m.sound = snd;
  if (durationOf(s) > 120000) throw new AppError('單一分鏡不可超過 120 秒');
}
