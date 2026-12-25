// 混音：調整單一分鏡的音量與音效時間，可以直接試聽
import { useEffect, useRef, useState } from 'react';
import { durationOf, timeline } from '../shared/rules.ts';
import { SOUND, soundPlan } from '../shared/sound.ts';
import type { Shot, Sound } from '../shared/types.ts';
import { link, useApp, useProject } from './api.ts';
import { heard, playSound, tc } from './player.tsx';
import { PlayIcon } from './stage.tsx';
import { Dialog, Field } from './ui.tsx';

export const hasSound = (s: Shot) => !!(s.sfx || s.music || (s.media.voice && !s.media.voice.stale) || (s.visualType === 'screen_recording' && s.media.clip?.keepSound));
export function SoundDialog({ s, onClose }: { s: Shot; onClose(): void }) {
  const { state } = useApp(), { p, op } = useProject(), [d, setD] = useState<Sound>(s.media.sound), [on, setOn] = useState(false), [t, setT] = useState(0), [bad, setBad] = useState(''), run = useRef<{ nodes: AudioScheduledSourceNode[] } | null>(null), dur = durationOf(s), clip = s.visualType === 'screen_recording' && !!s.media.clip?.keepSound;
  const stop = () => { for (const n of run.current?.nodes ?? []) try { n.stop(); } catch { /* 已停止 */ } run.current = null; setOn(false); };
  useEffect(() => () => stop(), []);
  const play = async () => {
    stop(); setBad(''); const token = { nodes: [] as AudioScheduledSourceNode[] }; run.current = token; setOn(true);
    const shots = p.shots.map((x) => (x.id === s.id ? { ...x, media: { ...x.media, sound: d } } : x)), me = timeline(shots).find((x) => x.shot.id === s.id)!, at = await playSound(p, soundPlan(shots, state.library.audio), me.start, me.end, token.nodes, () => run.current !== token, setBad);
    const tick = () => { if (run.current !== token) return; const ms = Math.max(0, heard() - at) * 1000; if (ms >= dur) { stop(); setT(0); return; } setT(ms); requestAnimationFrame(tick); }; tick();
  };
  const slide = (k: keyof Sound, label: string, max: number) => <div className="field"><span>{label}</span><div className="row" style={{ flexWrap: 'nowrap' }}><input type="range" className="grow" aria-label={label} min={-30} max={max} step={1} value={d[k]} aria-valuetext={`${d[k]} 分貝`} onChange={(e) => { stop(); setD({ ...d, [k]: Number(e.target.value) }); }} /><span className="tc" style={{ width: 72, textAlign: 'right' }}>{d[k] > 0 ? '+' : ''}{d[k]} dB</span></div></div>;
  return <Dialog title={`${s.id} 的聲音`} submit="儲存" onClose={onClose} onSubmit={async () => (await op({ op: 'sound', id: s.id, sound: d }, '已儲存')) ?? false}>
    <p className="small muted">音量已先自動調整到適合的大小，旁白時音樂會自動變小。這裡只需要微調，0 是預設值。</p>
    <div className="ctl" style={{ padding: 0 }}><button type="button" className="btn" onClick={() => (on ? stop() : void play())}><PlayIcon on={on} />{on ? '停止' : '試聽這個分鏡'}</button><span className="tc">{tc(t)} / {tc(dur)}</span></div>
    {bad && <p className="err" role="alert">{bad}</p>}
    {s.media.voice && !s.media.voice.stale && slide('voice', '人聲', 12)}
    {s.music && slide('music', `音樂：${s.music.name}`, 12)}
    {s.sfx && <>{slide('sfx', `音效：${s.sfx.name}`, 12)}<Field label="音效開始的時間（秒，從分鏡開頭算起）"><input type="number" min={0} max={dur / 1000} step={0.1} value={d.sfxAt / 1000} onChange={(e) => { stop(); setD({ ...d, sfxAt: Math.round(Math.max(0, Number(e.target.value)) * 1000) }); }} /></Field></>}
    {clip && <>{slide('clip', '錄影裡的聲音', 0)}<p className="small muted">試聽不包含錄影裡的聲音，請在播放器確認。</p></>}
    <div className="row between"><a className="small" href={`${link(p.folder, 'storyboard')}/${s.id}`} onClick={onClose}>到分鏡更換音效或音樂</a>{JSON.stringify(d) !== JSON.stringify(SOUND) && <button type="button" className="btn sm ghost" onClick={() => { stop(); setD(SOUND); }}>全部恢復預設</button>}</div>
  </Dialog>;
}
