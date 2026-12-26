// 播放器：動畫、錄影、圖片、人聲與配樂一起播放。聲音的時間與音量和成片使用同一份計畫
import { type ReactNode, useEffect, useMemo, useRef, useState } from 'react';
import { clipProblem, camCss, lookAt, sourceAt, speedOf } from '../shared/clip.ts';
import { isPage } from '../shared/page.ts';
import { durationOf, hasPicture, needsPicture, needsVoice, seconds, type timeline, VISUAL_NAMES } from '../shared/rules.ts';
import { baseGain, gainAt, measure, soundPlan, type SoundCue } from '../shared/sound.ts';
import { captionsOf, photoPage, stageConfig } from '../shared/timing.ts';
import type { Clip, Project, Shot } from '../shared/types.ts';
import { assetFile, libFile, shotFile, snapFile, useApp, useProject } from './api.ts';
import { fontStack, ShotFrame } from './figure.tsx';
import { audioContext, loadVoice, PlayIcon, type StageLink, StageView, useLatest, useMessage } from './stage.tsx';

export const tc = (ms: number) => `${String(Math.floor(ms / 60000)).padStart(2, '0')}:${(Math.floor((ms % 60000) / 100) / 10).toFixed(1).padStart(4, '0')}`;

/* ---------- 錄影與圖片 ---------- */
export function ClipView({ p, c, dur, t, on, gain = 0, flat, hidden, page, onError }: { p: Project; /** 圖片加說明：圖片下層的版面與圖片的位置 */ page?: ReturnType<typeof photoPage>; c: Clip; dur: number; t: number; on: boolean; /** 錄影原音的音量，0 為靜音 */ gain?: number; /** 編輯標示時不套用放大 */ flat?: boolean; hidden?: boolean; onError?(m: string): void }) {
  const ref = useRef<HTMLVideoElement>(null), look = lookAt(c, dur, t, p.snapshot.style!.palette, p.snapshot.fonts?.body.family ?? ''), src = assetFile(p.folder, c.file), at = sourceAt(c, dur, t) / 1000, over = at * 1000 >= c.end - 1;
  useEffect(() => {
    const v = ref.current; if (!v) return;
    v.playbackRate = speedOf(c, dur); v.volume = Math.min(1, gain); v.muted = !gain;
    if (on && !over && !hidden) { if (Math.abs(v.currentTime - at) > 0.2) v.currentTime = at; if (v.paused) v.play().catch(() => {}); } else { if (!v.paused) v.pause(); if (Math.abs(v.currentTime - at) > 0.015) v.currentTime = at; }
  }, [on, at, over, hidden, gain, c, dur]);
  const view = <div className="clip" style={{ transform: flat ? undefined : camCss(look), visibility: hidden ? 'hidden' : undefined }}>
    {c.kind === 'video' ? <video ref={ref} src={src} preload="auto" playsInline onError={() => onError?.('瀏覽器無法播放這個錄影的格式，因此看不到預覽；輸出影片不受影響')} /> : <img src={src} alt="" onError={() => onError?.('讀不到這張圖片')} />}
    <svg viewBox="0 0 1920 1080" aria-hidden="true" dangerouslySetInnerHTML={{ __html: look.svg }} />
  </div>;
  if (!page) return view;
  const { x, y, w, h } = page.box;
  return <div className="photo" style={{ visibility: hidden ? 'hidden' : undefined }}><svg viewBox="0 0 1920 1080" aria-hidden="true" dangerouslySetInnerHTML={{ __html: page.page }} /><div style={{ left: `${x / 19.2}%`, top: `${y / 10.8}%`, width: `${w / 19.2}%`, height: `${h / 10.8}%` }}>{view}</div></div>;
}

/* ---------- 聲音 ---------- */
const levels = new WeakMap<AudioBuffer, { level: number; peak: number }>();
export function levelOf(b: AudioBuffer) {
  let m = levels.get(b);
  if (!m) { const n = b.numberOfChannels, D = Array.from({ length: n }, (_, i) => b.getChannelData(i)); m = measure(b.length * n, b.sampleRate * n, (i) => D[i % n][Math.floor(i / n)]); levels.set(b, m); }
  return m;
}
/** 播放一段時間範圍的人聲、音效與音樂；回傳開始時間，用來對齊畫面。stopped 為 true 時不播放 */
export async function playSound(p: Project, plan: SoundCue[], from: number, to: number, nodes: AudioScheduledSourceNode[], stopped: () => boolean, onError: (m: string) => void) {
  const ac = audioContext(), L = plan.filter((c) => c.kind !== 'clip' && c.at < to && c.at + c.ms > from); await ac.resume();
  const bufs = await Promise.all(L.map((c) => loadVoice(c.kind === 'voice' ? shotFile(p.folder, c.shotId, c.file) : libFile(c.file)).catch(() => { onError(c.kind === 'voice' ? `讀不到 ${c.shotId} 的人聲` : '讀不到音效或音樂的檔案'); return null; })));
  if (stopped()) return 0;
  const zero = ac.currentTime + 0.08, out = ac.createGain(), when = (ms: number) => zero + (ms - from) / 1000; out.gain.value = 1.7; out.connect(ac.destination);
  L.forEach((c, i) => {
    const b = bufs[i]; if (!b) return;
    const a = Math.max(from, c.at), base = baseGain(c.kind, levelOf(b)), g = ac.createGain(), n = ac.createBufferSource(); let skip = (c.offset + a - c.at) / 1000;
    if (c.loop) { n.loop = true; skip %= b.duration; } else if (skip >= b.duration) return;
    g.gain.setValueAtTime(gainAt(c.points, a) * base, when(a)); for (const x of c.points) if (x.t > a) g.gain.linearRampToValueAtTime(x.g * base, when(x.t));
    n.buffer = b; n.connect(g).connect(out); n.start(when(a), skip); n.stop(when(Math.min(to, c.at + c.ms))); nodes.push(n);
  });
  return zero;
}
export const heard = () => { const ac = audioContext(); return ac.currentTime - (ac.outputLatency || 0); };

/* ---------- 播放器 ---------- */
export type Entry = ReturnType<typeof timeline>[number];
const drawable = (s: Shot) => s.visualType === 'animation' && hasPicture(s);
const missing = (s: Shot) => (s.layout === 'auto' ? '還沒決定版面' : hasPicture(s) ? '還沒選風格，先用灰色預覽' : isPage(s) ? '版面內容還不完整' : `還沒有${s.visualType === 'animation' ? '動畫，先用示意圖代替' : `${VISUAL_NAMES[s.visualType]}，先用示意圖代替`}`);

/** L 必須從影片開頭起算。only 只播放一個分鏡；layer 疊在畫面最上層 */
export function usePlayer(L: Entry[], { only, layer }: { only?: string; layer?: ReactNode } = {}) {
  const { state } = useApp(), { p } = useProject(), one = only ? L.find((x) => x.shot.id === only) : undefined, lo = one?.start ?? 0, total = one?.end ?? L.at(-1)?.end ?? 0;
  const [t, setT] = useState(0), [on, setOn] = useState(false), [subs, setSubs] = useState(true), [stage, setStage] = useState<StageLink | null>(null), err = useMessage(), run = useRef<{ from: number; at: number; nodes: AudioScheduledSourceNode[] } | null>(null), pos = useRef(0);
  const now = Math.max(0, L.findIndex((x) => t < x.end)), cur = one ?? (L[t >= total ? L.length - 1 : now] as Entry | undefined), s = cur?.shot;
  const times = useMemo(() => new Map(p.snapshot.style ? L.map(({ shot, start, end }) => [shot.id, stageConfig(p, shot, end - start)]) : []), [L, p.snapshot]);
  const caps = useMemo(() => (s && times.has(s.id) ? captionsOf(s.narration, times.get(s.id)!.times) : []), [s, times]), cap = cur && caps.findLast((c) => c.at <= t - cur.start);
  const show = useLatest((ms: number) => { const x = L.find((y) => ms < y.end) ?? L.at(-1); if (x && stage && drawable(x.shot)) stage.seek(x.shot.id, Math.min(ms - x.start, x.end - x.start)); });

  // 內容變動時只重新載入有變的分鏡；分鏡很多時只載入目前位置附近的
  const assets = JSON.stringify([p.snapshot.fonts, p.snapshot.characters.map((c) => [c.expressions, c.poses])]), given = useRef(''), few = L.length <= 12, first = few ? 0 : one ? L.indexOf(one) : now;
  useEffect(() => {
    if (!stage || !p.snapshot.style) return; let off = false;
    stage.onError = (id, m) => err.set(id, m); err.clear();
    void (async () => {
      if (given.current !== assets) { given.current = assets; await stage.assets(p).catch((e) => err.set('', e.message)); }
      for (const { shot, start, end } of few ? L : L.slice(first, first + 4)) { if (off) return; if (drawable(shot) && await stage.load(p, shot, times.get(shot.id)!) && pos.current >= start && pos.current < end) show.current(pos.current); }
    })();
    return () => { off = true; };
  }, [stage, L, times, assets, first]);

  const stop = () => { for (const n of run.current?.nodes ?? []) try { n.stop(); } catch { /* 已停止 */ } run.current = null; setOn(false); };
  const seek = (ms: number) => { pos.current = Math.max(lo, Math.min(total - 1, ms)); setT(pos.current); show.current(pos.current); };
  const play = async (from = pos.current) => {
    stop(); if (!total) return;
    if (from >= total - 50 || from < lo) from = lo;
    const token = { from, at: 0, nodes: [] as AudioScheduledSourceNode[] }; run.current = token; err.set('', '');
    token.at = await playSound(p, soundPlan(p.shots, state.library.audio, p.music), from, total, token.nodes, () => run.current !== token, (m) => err.set('', m));
    if (run.current !== token) return;
    setOn(true);
    const tick = () => {
      if (run.current !== token) return;
      const ms = token.from + Math.max(0, heard() - token.at) * 1000;
      if (ms >= total) { stop(); seek(total - 1); return; }
      seek(ms); requestAnimationFrame(tick);
    };
    requestAnimationFrame(tick);
  };
  /** 跳到某個時間；原本在播放就繼續播放 */
  const jump = (ms: number) => { const was = !!run.current; stop(); seek(ms); if (was) void play(); };
  useEffect(() => () => stop(), []);
  // 內容變動或換分鏡時停止播放；同一個分鏡保留原本的相對位置
  const was = useRef({ only, lo });
  useEffect(() => { if (run.current) stop(); if (only) seek(was.current.only === only ? pos.current - was.current.lo + lo : lo); else if (pos.current >= total) seek(0); was.current = { only, lo }; }, [L, only]);
  useEffect(() => { show.current(pos.current); }, [stage]);
  const key = useLatest((e: KeyboardEvent) => { if (e.code === 'Space' && !document.querySelector('dialog[open]') && !(e.target as Element).closest('input,textarea,select,button,a,video,summary')) { e.preventDefault(); run.current ? stop() : void play(); } });
  useEffect(() => { const f = (e: KeyboardEvent) => key.current(e); addEventListener('keydown', f); return () => removeEventListener('keydown', f); }, []);

  const clips = (one ? [one] : L.slice(now, now + 2)).filter(({ shot }) => shot.visualType !== 'animation' && !clipProblem(shot) && p.snapshot.style), drawn = !!s && !err.m[s.id] && hasPicture(s) && !!p.snapshot.style;
  const view = <>
    <div><StageView onLink={setStage}>
      {clips.map((x) => <ClipView key={x.shot.id} p={p} c={x.shot.media.clip!} dur={durationOf(x.shot)} t={x === cur ? t - x.start : 0} on={on} hidden={x !== cur} page={photoPage(times.get(x.shot.id)!, x === cur ? t - x.start : 0)} gain={x.shot.media.clip!.keepSound ? 10 ** (x.shot.media.sound.clip / 20) : 0} onError={(m) => err.set(x.shot.id, m)} />)}
      {s && !drawn && <div className="cover"><ShotFrame shot={s} palette={p.snapshot.style?.palette} fonts={p.snapshot.fonts} characters={p.snapshot.characters} src={(f) => snapFile(p.folder, f)} /><span className="tag">{err.m[s.id] || missing(s)}</span></div>}
      {subs && cap && <div className="sub" style={{ fontFamily: fontStack(p.snapshot.fonts?.body) }}>{cap.text}</div>}
      {layer}
    </StageView>
      <div className="ctl"><button type="button" className="btn icon" aria-label={on ? '暫停' : '播放'} onClick={() => (run.current ? stop() : void play())}><PlayIcon on={on} /></button>
        <input type="range" min={lo} max={total} step={50} value={t} aria-label="播放位置" aria-valuetext={`${tc(t)}，${s?.id}`} onChange={(e) => jump(Number(e.target.value))} />
        <span className="tc">{tc(Math.max(0, t - lo))} / {tc(total - lo)}　{s?.id}</span><label className="check small"><input type="checkbox" checked={subs} onChange={(e) => setSubs(e.target.checked)} />字幕</label></div>
      {err.m[''] && <p className="err" role="alert">{err.m['']}</p>}</div>
    {!only && <div className="strip">{L.map(({ shot: x, start, end }) => <button type="button" key={x.id} className={needsVoice(x) || needsPicture(x) ? 'pending' : 'approved'} style={{ '--d': (end - start) / 1000 } as React.CSSProperties} aria-current={x.id === s?.id || undefined} aria-label={`跳到 ${x.id}`} onClick={() => jump(start)}><span className="row between"><span className="tc">{x.id}</span><span className="tc muted">{seconds(end - start)}</span></span><span className="small line2">{x.summary || x.narration}</span></button>)}</div>}
  </>;
  return { t, on, cur, total, seek, stop, play, view };
}
