// 混音：每個聲音在什麼時間、用多大的音量播放。預覽（瀏覽器）與成片（後端）用同一份計畫
import { timeline } from './rules.ts';
import { speedOf } from './clip.ts';
import { LEAD } from './timing.ts';
import type { AudioItem, Shot, Sound } from './types.ts';

export const SOUND: Sound = { voice: 0, sfx: 0, sfxAt: 0, music: 0, clip: 0 };
/** 人聲先調成一樣大聲（分貝）；其他聲音以人聲為基準 */
const REF = -20, SFX_PEAK = -9;
/** 音樂比人聲小多少：沒有人說話時、有人說話時 */
export const MUSIC_ALONE = -9, MUSIC_UNDER = -19;
const RAMP = 200, FADE_IN = 800, FADE_OUT = 1500;
const gain = (db: number) => 10 ** (db / 20);

export interface Point { t: number; g: number }
export interface SoundCue {
  kind: 'voice' | 'sfx' | 'music' | 'clip'; shotId: string; file: string;
  /** 在全片的開始時間與長度（毫秒） */
  at: number; ms: number;
  /** 從聲音檔的哪裡開始；loop 表示播完從頭接續 */
  offset: number; loop: boolean; rate: number;
  /** 音量變化，兩點之間直線變化；時間是全片時間 */
  points: Point[];
}

/** 全片的聲音。樣片與單一章節也用全片計算，再截取需要的範圍 */
export function soundPlan(shots: Shot[], audio: AudioItem[]): SoundCue[] {
  const T = timeline(shots), out: SoundCue[] = [], item = (id?: string) => audio.find((a) => a.id === id), flat = (at: number, ms: number, db: number): Point[] => [{ t: at, g: gain(db) }, { t: at + ms, g: gain(db) }];
  const talk: [number, number][] = [];
  for (const { shot: s, start, end } of T) {
    const v = s.media.voice, c = s.media.clip, snd = s.media.sound, fx = item(s.sfx?.id);
    if (v && !v.stale) {
      const at = start + LEAD; out.push({ kind: 'voice', shotId: s.id, file: v.file, at, ms: v.ms, offset: 0, loop: false, rate: 1, points: flat(at, v.ms, snd.voice) });
      // 兩段旁白之間的短暫停頓不把音樂拉大，避免忽大忽小
      const last = talk.at(-1); if (last && at - RAMP - last[1] < 1500) last[1] = at + v.ms; else talk.push([at - RAMP, at + v.ms]);
    }
    if (fx) { const at = start + Math.min(snd.sfxAt, end - start), ms = fx.seconds > 0 ? fx.seconds * 1000 : 60000; out.push({ kind: 'sfx', shotId: s.id, file: fx.file, at, ms, offset: 0, loop: false, rate: 1, points: flat(at, ms, snd.sfx) }); }
    if (c?.keepSound && s.visualType === 'screen_recording') { const rate = speedOf(c, end - start), ms = Math.min(end - start, (c.end - c.start) / rate); out.push({ kind: 'clip', shotId: s.id, file: c.file, at: start, ms, offset: c.start, loop: false, rate, points: flat(start, ms, snd.clip) }); }
  }
  // 連續幾個分鏡選同一首音樂時，接續播放不中斷
  for (let i = 0; i < T.length; i++) {
    const m = item(T[i].shot.music?.id); if (!m) continue;
    let j = i; while (T[j + 1]?.shot.music?.id === m.id) j++;
    const at = T[i].start, end = T[j].end, cuts = [...new Set([at, end, ...T.slice(i, j + 1).map((x) => x.start), ...talk.flat().filter((t) => t > at && t < end)])].sort((a, b) => a - b), parts: { a: number; b: number; g: number }[] = [];
    for (let k = 0; k + 1 < cuts.length; k++) {
      const a = cuts[k], b = cuts[k + 1], mid = (a + b) / 2, under = talk.some(([x, y]) => mid >= x && mid < y), g = gain((under ? MUSIC_UNDER : MUSIC_ALONE) + T.find((x) => mid >= x.start && mid < x.end)!.shot.media.sound.music), last = parts.at(-1);
      if (last && last.g === g) last.b = b; else parts.push({ a, b, g });
    }
    const len = end - at, points: Point[] = [{ t: at, g: 0 }], fi = Math.min(FADE_IN, len / 3), fo = Math.min(FADE_OUT, len / 3);
    points.push({ t: at + fi, g: parts[0].g });
    parts.slice(1).forEach((p, k) => { const q = parts[k], r = Math.min(RAMP, (q.b - q.a) / 2, (p.b - p.a) / 2); points.push({ t: p.a - r, g: q.g }, { t: p.a + r, g: p.g }); });
    // 淡入淡出期間的變化省略，避免時間倒退
    const body = points.slice(2).filter((x) => x.t > at + fi && x.t < end - fo), g = parts.at(-1)!.g;
    out.push({ kind: 'music', shotId: T[i].shot.id, file: m.file, at, ms: len, offset: 0, loop: true, rate: 1, points: [points[0], points[1], ...body, { t: end - fo, g }, { t: end, g: 0 }] });
    i = j;
  }
  return out;
}
/** 某個時間的音量 */
export function gainAt(P: Point[], t: number) {
  if (t <= P[0].t) return P[0].g;
  for (let i = 1; i < P.length; i++) if (t <= P[i].t) { const a = P[i - 1], b = P[i]; return b.t === a.t ? b.g : a.g + ((b.g - a.g) * (t - a.t)) / (b.t - a.t); }
  return P.at(-1)!.g;
}

/** 量出聲音的平均音量與最大音量（分貝）；安靜的片段不列入平均。at 回傳第 i 個取樣（-1～1） */
export function measure(length: number, rate: number, at: (i: number) => number): { level: number; peak: number } {
  const win = Math.max(1, Math.round(rate * 0.05)), P: number[] = []; let peak = 0;
  for (let i = 0; i < length; i += win) { let sum = 0, n = 0; for (let k = i; k < Math.min(length, i + win); k++) { const v = at(k); sum += v * v; n++; if (v > peak) peak = v; else if (-v > peak) peak = -v; } P.push(sum / n); }
  const top = P.reduce((a, b) => Math.max(a, b), 0), loud = P.filter((x) => x > top * 0.003);
  return { level: loud.length && top > 0 ? 10 * Math.log10(loud.reduce((a, b) => a + b, 0) / loud.length) : -Infinity, peak: peak > 0 ? 20 * Math.log10(peak) : -Infinity };
}
/** 先把音量調成一致；最多放大 24 分貝，避免把雜音放大 */
export function baseGain(kind: SoundCue['kind'], m: { level: number; peak: number }) {
  if (kind === 'clip') return 1;
  const v = kind === 'sfx' ? SFX_PEAK - m.peak : REF - m.level;
  return Number.isFinite(v) ? gain(Math.min(24, v)) : 0;
}
