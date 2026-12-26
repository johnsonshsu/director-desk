// 旁白對時：把「詞在旁白中的位置」換算成「聲音裡的時間」。前後端共用
import { drawPage, PHOTO, type Box, type PageView } from '../stage/page.js';
import { acts, picOf, TALK_FPS, type Act, type Speech } from '../stage/figure.js';
import { beatTimes, isDrawn, pageOf } from './page.ts';
import type { Anchor, CastPose, Expression, Gesture, Palette, Project, Shot, VoiceTake } from './types.ts';
import { speakerOf } from './voices.ts';

/** 分鏡開頭與結尾各留一點安靜 */
export const LEAD = 400, TAIL = 500, FPS = 30;
/** 分鏡長度對齊到整格 */
export const shotMs = (voiceMs: number) => (Math.ceil(((LEAD + voiceMs + TAIL) / 1000) * FPS) / FPS) * 1000;

const LETTER = /[\p{L}\p{N}]/u;
const segmenter = new Intl.Segmenter('zh-Hant', { granularity: 'word' });
export interface Word { pos: number; text: string; key: boolean }

/** 斷詞。key 是必須標記的詞：每個語句的第一個詞，以及動畫用來對時的詞 */
export function wordsOf(text: string, cues: string[] = []): Word[] {
  const at = new Set(cues.map((c) => text.indexOf(c)).filter((i) => i >= 0)), out: Word[] = [];
  let first = true;
  for (const { segment, index } of segmenter.segment(text)) {
    if (!LETTER.test(segment)) { if (/[，。？！；：、,?!;:…—]/.test(segment)) first = true; continue; }
    // 動畫對時的位置可能在詞的中間，從那裡切開，標記才會落在正確的字上
    const cuts = [0, ...[...at].map((p) => p - index).filter((p) => p > 0 && p < segment.length).sort((a, b) => a - b), segment.length];
    for (let i = 0; i + 1 < cuts.length; i++) { const pos = index + cuts[i]; out.push({ pos, text: segment.slice(cuts[i], cuts[i + 1]), key: first || at.has(pos) }); first = false; }
  }
  return out;
}

/** 綁定的詞現在在旁白的第幾個字；旁白改過時找最近的同一個詞。-1 表示那個詞已經不在了 */
export function placeIn(narration: string, word: { pos: number; text: string }): number {
  let best = -1; if (word.text) for (let i = narration.indexOf(word.text); i >= 0; i = narration.indexOf(word.text, i + 1)) if (best < 0 || Math.abs(i - word.pos) < Math.abs(best - word.pos)) best = i;
  return best;
}
/** 旁白依標點分成的語句；換姿勢時從中挑選 */
export const phrasesOf = (narration: string): { pos: number; text: string }[] => [...narration.matchAll(/[^，。！？；：、,!?;:\s][^，。！？；：,!?;:]*/g)].filter((m) => LETTER.test(m[0])).map((m) => ({ pos: m.index, text: m[0].trim() }));

/** 合併人工標記與自動對齊；有衝突時一律以人工標記為準 */
export function anchorsOf(human: Anchor[], auto: Anchor[]): Anchor[] {
  const H = [...human].sort((a, b) => a.pos - b.pos), used = new Set(H.map((x) => x.pos));
  const keep = auto.filter((a) => !used.has(a.pos) && !H.some((h) => (h.pos < a.pos ? h.at >= a.at : h.at <= a.at)));
  return [...H, ...keep].sort((a, b) => a.pos - b.pos);
}

/** 估算每個字佔的時間比例，用來推算沒有標記的字；標點代表停頓 */
const weight = (c: string) => (/[。！？!?]/.test(c) ? 2 : /[，、；：,;:…—]/.test(c) ? 1.3 : c.charCodeAt(0) > 0x2e7f ? 1 : LETTER.test(c) ? 0.6 : 0);

/** 每個字開始的時間（毫秒，從聲音開頭起算） */
export function charTimes(text: string, human: Anchor[], auto: Anchor[], ms: number): number[] {
  const sum = [0]; for (let i = 0; i < text.length; i++) sum.push(sum[i] + weight(text[i]));
  const A = [...anchorsOf(human, auto).filter((a) => a.pos < text.length)], out: number[] = [];
  if (A[0]?.pos !== 0) A.unshift({ pos: 0, at: 0 });
  // 句尾標點的停頓不算進聲音長度
  let end = text.length; while (end > 0 && !LETTER.test(text[end - 1])) end--;
  A.push({ pos: Math.max(end, A.at(-1)!.pos + 1), at: ms });
  let k = 0;
  for (let i = 0; i < text.length; i++) {
    while (k + 2 < A.length && A[k + 1].pos <= i) k++;
    const a = A[k], b = A[k + 1], w = sum[Math.min(b.pos, text.length)] - sum[a.pos];
    out.push(Math.round(Math.min(ms, a.at + (b.at - a.at) * (w ? Math.min(1, (sum[i] - sum[a.pos]) / w) : 0))));
  }
  return out;
}

/** 檢查標記；回傳有問題的位置與說明，沒問題回傳 null */
export function checkMarks(text: string, cues: string[], human: Anchor[], auto: Anchor[], ms: number): { pos: number; message: string } | null {
  const W = wordsOf(text, cues), name = (pos: number) => W.findLast((w) => w.pos <= pos)?.text ?? text[pos], H = [...human].sort((a, b) => a.pos - b.pos);
  for (let i = 0; i < H.length; i++) {
    if (!Number.isInteger(H[i].pos) || H[i].pos < 0 || H[i].pos >= text.length || !Number.isFinite(H[i].at)) return { pos: 0, message: '標記的格式不正確' };
    if (H[i].at < 0 || H[i].at > ms) return { pos: H[i].pos, message: `「${name(H[i].pos)}」的時間超出聲音長度（${(ms / 1000).toFixed(2)} 秒）` };
    if (i && H[i].pos === H[i - 1].pos) return { pos: H[i].pos, message: `「${name(H[i].pos)}」重複標記` };
    if (i && H[i].at <= H[i - 1].at) return { pos: H[i].pos, message: `「${name(H[i].pos)}」必須晚於前面的「${name(H[i - 1].pos)}」` };
  }
  const have = new Set(anchorsOf(H, auto).map((a) => a.pos)), miss = W.find((w) => w.key && !have.has(w.pos));
  return miss ? { pos: miss.pos, message: `「${miss.text}」還沒有標記` } : null;
}

export type AlignState = 'none' | 'stale' | 'estimate' | 'auto' | 'human';
export const ALIGN_NAMES: Record<AlignState, string> = { none: '還沒有人聲', stale: '旁白或讀音改過，需要重新製作', estimate: '時間為推算，建議對齊', auto: '已自動對齊', human: '已手動對齊' };
export function alignState(s: Shot): AlignState {
  const v = s.media.voice;
  if (!v) return 'none';
  if (v.stale) return 'stale';
  if (checkMarks(s.narration, cuesOf(s), v.marks, v.auto, v.ms)) return 'estimate';
  return v.marks.length ? 'human' : 'auto';
}
export const cuesOf = (s: Shot) => (isDrawn(s) && s.media.picture && !s.media.picture.stale ? s.media.picture.cues : []);

export interface Caption { text: string; at: number }
/** 字幕：依標點分句，太短的併在一起；時間從分鏡開頭起算 */
export function captionsOf(text: string, times: number[], lead = LEAD): Caption[] {
  const out: { text: string; pos: number }[] = [];
  for (const m of text.matchAll(/[^，。！？；：,!?;:]+[，。！？；：,!?;:」』”"]*/g)) {
    const last = out.at(-1);
    if (last && !/[。！？!?]/.test(last.text) && last.text.length + m[0].length <= 20) last.text += m[0]; else out.push({ text: m[0], pos: m.index });
  }
  return out.map((x) => ({ text: x.text.trim().replace(/[，。；：,;:]+$/, ''), at: lead + (times[x.pos] ?? 0) }));
}

/** 還沒有人聲時，依推算的時間讓嘴巴開合；標點的停頓會閉上 */
function guessTalk(text: string, times: number[], ms: number): string {
  let i = 0, out = '';
  for (let k = 0; k * 1000 < ms * TALK_FPS; k++) {
    const at = (k * 1000) / TALK_FPS; while (i + 1 < times.length && times[i + 1] <= at) i++;
    out += LETTER.test(text[i] ?? '') ? '231'[Math.min(2, Math.floor((at - times[i]) / (1000 / TALK_FPS)))] : '0';
  }
  return out;
}
/** 誰在說話、嘴巴什麼時候動；沒有旁白或角色就沒有 */
function speechOf(p: Project, s: Shot, times: number[], voice: Pick<VoiceTake, 'ms' | 'talk'> | null, ms: number): Speech | undefined {
  const who = speakerOf(p.snapshot.characters, s); if (!who || !LETTER.test(s.narration)) return;
  return { name: who.name, from: LEAD, to: LEAD + ms, talk: voice?.talk ?? guessTalk(s.narration, times, ms), beats: [...s.narration.matchAll(/[^，。！？；：,!?;:]+/g)].filter((m) => LETTER.test(m[0])).map((m) => LEAD + times[m.index]) };
}

/** 旁白每個字開始的時間（毫秒，從旁白開頭算起）；還沒有人聲時用推算的 */
export function saidOf(s: Shot, dur: number, voice: Pick<VoiceTake, 'marks' | 'auto' | 'ms'> | null = s.media.voice?.stale ? null : s.media.voice) {
  const said = voice?.ms ?? Math.max(500, dur - LEAD - TAIL);
  return { said, times: charTimes(s.narration, voice?.marks ?? [], voice?.auto ?? [], said) };
}
/** 純動畫與文字加動畫中的全身人物，最多 2 位 */
const tallOf = (p: Project, s: Shot) => (s.layout === 'animation' || s.layout === 'text_animation' ? s.characters.filter((c) => p.snapshot.characters.some((x) => x.id === c.characterId && x.body === 'full')).slice(0, 2) : []);
/** 角色在這個分鏡站的地方：「幾位:第幾位」由導演台擺放、drawn 由 AI 的動畫決定；空字串表示不在畫面上。文字加動畫沒有位置放全身人物 */
function spotOf(p: Project, s: Shot | undefined, id: string): string {
  if (!s || s.layout === 'image' || s.layout === 'screen' || s.visualType !== 'animation' || !s.characters.some((c) => c.characterId === id)) return '';
  const drawn = s.layout === 'animation' || s.layout === 'text_animation'; if (drawn && !p.snapshot.characters.some((x) => x.id === id && x.body === 'full')) return 'drawn';
  const L = s.layout === 'text_animation' ? [] : drawn ? tallOf(p, s) : s.characters.slice(0, 2), k = L.findIndex((c) => c.characterId === id); return k < 0 ? '' : `${L.length}:${k}`;
}
/** 有姿勢或全身的角色在這個分鏡的動態：前一個分鏡不在畫面上就走進來，站在同一個位置就接著換姿勢，並在指定的詞換姿勢 */
function actsOf(p: Project, s: Shot, times: number[], dur: number): Record<string, Act> | undefined {
  if (!s.characters.some((c) => p.snapshot.characters.some((x) => x.id === c.characterId && acts(x)))) return;
  const i = p.shots.findIndex((x) => x.id === s.id), prev = i > 0 ? p.shots[i - 1] : undefined, out: Record<string, Act> = {};
  s.characters.forEach((c) => {
    const was = spotOf(p, prev, c.characterId), here = spotOf(p, s, c.characterId);
    const who = p.snapshot.characters.find((x) => x.id === c.characterId); if (!who || !acts(who)) return;
    const turns: { at: number; pose: string }[] = [], has = (n: string) => !n || !!who.poses?.some((x) => x.name === n); let pose = c.pose && has(c.pose) ? c.pose : '';
    for (const t of (c.turns ?? []).flatMap((t) => { const n = placeIn(s.narration, t.word); return n >= 0 && has(t.pose) ? [{ at: Math.round(LEAD + times[n]), pose: t.pose }] : []; }).sort((a, b) => a.at - b.at)) {
      // 太接近開頭就直接用那個姿勢；兩次太接近只留後面那次，才不會閃一下
      if (t.at < 700) { pose = t.pose; continue; } if (t.at > dur - 400) break;
      if (turns.length && t.at - turns.at(-1)!.at < 700) turns.pop();
      if ((turns.at(-1)?.pose ?? pose) !== t.pose) turns.push(t);
    }
    const old = was ? prev!.characters.find((x) => x.characterId === c.characterId) : undefined;
    // 前一個分鏡最後的樣子：依時間排最後、而且還在旁白裡的那次換姿勢
    const last = old && [...(old.turns ?? [])].map((t) => ({ n: placeIn(prev!.narration, t.word), pose: t.pose })).filter((t) => t.n >= 0 && has(t.pose)).sort((a, b) => a.n - b.n).at(-1), from = old && { pose: last ? last.pose : old.pose && has(old.pose) ? old.pose : '', expression: old.expression };
    const same = from && was !== 'drawn' && was === here, moved = same && picOf(who, from.expression, from.pose)?.image !== picOf(who, c.expression, pose)?.image;
    out[who.name] = { ...(pose && { pose }), ...(!from && { enter: true as const }), ...(moved && { from }), ...(turns.length && { turns }) };
  });
  return Object.keys(out).length ? out : undefined;
}
/** 動畫程式需要的資料；試算與播放使用同一份 */
export interface StageConfig {
  dur: number; lead: number; narration: string; times: number[]; palette: Palette;
  fonts: { title: string; body: string; number: string };
  characters: { name: string; look: object; expressions: Expression[]; body?: 'full'; poses?: Omit<CastPose, 'use'>[] }[];
  /** 說話的角色；角色會眨眼、動嘴與做手勢 */
  speech?: Speech;
  /** 分鏡中指定的手勢；沒有指定的角色不在裡面 */
  gestures: Record<string, Gesture>;
  /** 姿勢、進場與換姿勢；只有設定了姿勢或全身的角色才有 */
  acts?: Record<string, Act>;
  /** 全身人物：純動畫由導演台站在右側，AI 的動畫放在左側；文字加動畫不放 */
  tall?: { name: string; expression: string }[];
  /** 由導演台排版的內容；純動畫沒有 */
  page?: PageView;
}
export function stageConfig(p: Project, s: Shot, dur: number, voice: Pick<VoiceTake, 'marks' | 'auto' | 'ms' | 'talk'> | null = s.media.voice?.stale ? null : s.media.voice): StageConfig {
  const page = pageOf(s), { said, times } = saidOf(s, dur, voice), named = s.characters.flatMap((c) => { const name = p.snapshot.characters.find((x) => x.id === c.characterId)?.name; return name ? [{ name, expression: c.expression, gesture: c.gesture }] : []; }), cast = named.slice(0, 2).map(({ name, expression }) => ({ name, expression, ...(p.snapshot.characters.find((x) => x.name === name)?.body === 'full' && { full: true }) })), act = actsOf(p, s, times, dur), tall = tallOf(p, s).map((c) => ({ name: p.snapshot.characters.find((x) => x.id === c.characterId)!.name, expression: c.expression })), speech = speechOf(p, s, times, voice, said);
  const f = p.snapshot.fonts, fam = (k: 'title' | 'body' | 'number') => f?.[k].family ?? 'Noto Sans TC';
  return {
    dur, lead: LEAD, narration: s.narration, times,
    palette: { ...p.snapshot.style!.palette }, fonts: { title: fam('title'), body: fam('body'), number: fam('number') },
    characters: p.snapshot.characters.map((c) => ({ name: c.name, look: c.look, expressions: c.expressions.map(({ name, base, image, moves, fit }) => ({ name, base, ...(image && { image, ...(moves && { moves }), ...(fit && { fit }) }) })), ...(c.body && { body: c.body }), ...(c.poses?.length && { poses: c.poses.map(({ use: _u, ...x }) => x) }) })),
    ...(speech && { speech }), gestures: Object.fromEntries(named.flatMap((c) => (c.gesture ? [[c.name, c.gesture]] : []))), ...(act && { acts: act }), ...(tall.length && { tall }),
    ...(page && { page: { ...page, at: beatTimes(page, s.narration, times, LEAD, dur), cast } }),
  };
}
/** 圖片加說明：圖片下層的版面，以及圖片的位置 */
export const photoPage = (cfg: StageConfig, ms: number): { page: string; box: Box } | null => (cfg.page ? { page: drawPage(cfg.page, ms, cfg), box: PHOTO } : null);
