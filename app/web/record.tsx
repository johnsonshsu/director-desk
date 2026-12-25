// 錄音與匯入：在瀏覽器剪掉前後空白、轉成 WAV 後才送出，不需要其他程式
import { useEffect, useRef, useState } from 'react';
import type { Project, Shot } from '../shared/types.ts';
import { api, projectPath, useApp, useProject } from './api.ts';
import { audioContext } from './stage.tsx';
import { Dialog, pickFile } from './ui.tsx';

interface Clip { samples: Float32Array; rate: number; source: 'record' | 'import'; url: string; blob: Blob; cut: number }
/** 剪掉前後的空白，保留一點起音與尾音 */
function trim(b: AudioBuffer): { samples: Float32Array; cut: number } {
  const mono = new Float32Array(b.length); for (let c = 0; c < b.numberOfChannels; c++) { const d = b.getChannelData(c); for (let i = 0; i < d.length; i++) mono[i] += d[i] / b.numberOfChannels; }
  const w = Math.round(b.sampleRate / 100), loud: number[] = []; for (let i = 0; i + w <= mono.length; i += w) { let e = 0; for (let k = i; k < i + w; k++) e += mono[k] ** 2; loud.push(Math.sqrt(e / w)); }
  const max = Math.max(0, ...loud); if (max < 0.004) throw new Error('幾乎沒有聲音，請確認麥克風或檔案');
  const at = Math.max(0.003, max * 0.05), a = Math.max(0, loud.findIndex((x) => x > at) - 6), z = Math.min(loud.length, loud.findLastIndex((x) => x > at) + 16);
  return { samples: mono.slice(a * w, z * w), cut: (mono.length - (z - a) * w) / b.sampleRate };
}
function wav(s: Float32Array, rate: number) {
  const b = new DataView(new ArrayBuffer(44 + s.length * 2)), t = (o: number, x: string) => { for (let i = 0; i < x.length; i++) b.setUint8(o + i, x.charCodeAt(i)); };
  t(0, 'RIFF'); b.setUint32(4, 36 + s.length * 2, true); t(8, 'WAVEfmt '); b.setUint32(16, 16, true); b.setUint16(20, 1, true); b.setUint16(22, 1, true); b.setUint32(24, rate, true); b.setUint32(28, rate * 2, true); b.setUint16(32, 2, true); b.setUint16(34, 16, true); t(36, 'data'); b.setUint32(40, s.length * 2, true);
  for (let i = 0; i < s.length; i++) b.setInt16(44 + i * 2, Math.max(-1, Math.min(1, s[i])) * 32767, true);
  return new Blob([b.buffer as ArrayBuffer], { type: 'audio/wav' });
}

export function RecordDialog({ p, s, onClose }: { p: Project; s: Shot; onClose(): void }) {
  const { attempt, toast } = useApp(), { reload, refreshTasks } = useProject(), [state, setState] = useState<'idle' | 'wait' | 'rec' | 'busy'>('idle'), [clip, setClip] = useState<Clip | null>(null), [bad, setBad] = useState(''), [ms, setMs] = useState(0), level = useRef<HTMLElement>(null), live = useRef<{ stop(): void } | null>(null), gone = useRef(false);
  useEffect(() => { gone.current = false; return () => { gone.current = true; live.current?.stop(); }; }, []);
  useEffect(() => () => { if (clip) URL.revokeObjectURL(clip.url); }, [clip]);
  const take = async (data: ArrayBuffer, source: Clip['source']) => {
    setState('busy'); setBad('');
    try { const b = await audioContext().decodeAudioData(data).catch(() => { throw new Error('讀不懂這個聲音檔，請改用 mp3、wav、m4a、ogg 或 flac'); }), { samples, cut } = trim(b), blob = wav(samples, b.sampleRate); if (!gone.current) setClip({ samples, rate: b.sampleRate, source, cut, blob, url: URL.createObjectURL(blob) }); } catch (e) { setBad((e as Error).message); } finally { setState('idle'); }
  };
  const start = async () => {
    setBad(''); setClip(null); setState('wait');
    let stream: MediaStream;
    try { stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: false } }); } catch (e) { setState('idle'); return setBad((e as Error).name === 'NotFoundError' ? '找不到麥克風' : '沒有麥克風權限。請點網址列左邊的圖示，允許使用麥克風'); }
    if (gone.current) return stream.getTracks().forEach((t) => t.stop());
    const ac = audioContext(); await ac.resume();
    const src = ac.createMediaStreamSource(stream), an = ac.createAnalyser(), buf = new Float32Array(an.fftSize = 1024), rec = new MediaRecorder(stream, { audioBitsPerSecond: 256000 }), parts: Blob[] = [], t0 = performance.now(); src.connect(an);
    let raf = 0; const meter = () => { an.getFloatTimeDomainData(buf); const v = Math.max(...buf.map(Math.abs)); if (level.current) level.current.style.width = `${Math.min(100, v * 100)}%`; setMs(performance.now() - t0); if (performance.now() - t0 > 118000) rec.stop(); else raf = requestAnimationFrame(meter); };
    rec.ondataavailable = (e) => parts.push(e.data);
    rec.onstop = async () => { cancelAnimationFrame(raf); src.disconnect(); stream.getTracks().forEach((t) => t.stop()); live.current = null; if (!gone.current) await take(await new Blob(parts, { type: rec.mimeType }).arrayBuffer(), 'record'); };
    live.current = { stop: () => { if (rec.state !== 'inactive') rec.stop(); } };
    rec.start(); setState('rec'); meter();
  };
  const save = async () => { const ok = await attempt(() => api('POST', `${projectPath(p.folder)}/voice?shot=${s.id}&source=${clip!.source}`, clip!.blob)); if (!ok) return false; await reload(); await refreshTasks(); toast(`${s.id} 的人聲已儲存`); };
  return <Dialog wide title={`${s.id} 的人聲`} submit="使用這段聲音" disabled={!clip || state !== 'idle'} onClose={onClose} onSubmit={save}>
    <p className="reading">{s.narration}</p>
    <div className="row">{state === 'rec' ? <button type="button" className="btn pri" onClick={() => live.current?.stop()}>停止錄音</button> : <button type="button" className="btn" data-focus disabled={state !== 'idle'} onClick={start}>{clip?.source === 'record' ? '重新錄音' : '開始錄音'}</button>}<button type="button" className="btn" disabled={state !== 'idle'} onClick={async () => { const [f] = await pickFile('.mp3,.wav,.m4a,.ogg,.flac,.webm'); if (f) await take(await f.arrayBuffer(), 'import'); }}>匯入聲音檔</button>
      <span className="tc" role="status">{state === 'rec' ? `錄音中 ${(ms / 1000).toFixed(1)} 秒` : state === 'wait' ? '等待麥克風權限…' : state === 'busy' ? '處理中…' : ''}</span></div>
    {state === 'rec' && <div className="bar" aria-hidden="true"><i ref={level} style={{ width: 0 }} /></div>}
    {bad && <p className="err" role="alert">{bad}</p>}
    {clip && <><audio controls src={clip.url} style={{ width: '100%' }} /><p className="small muted">長度 {(clip.samples.length / clip.rate).toFixed(1)} 秒{clip.cut > 0.15 && `，已剪掉前後空白 ${clip.cut.toFixed(1)} 秒`}。請先試聽再使用。</p></>}
    <p className="small muted">聲音只存在這個專案的資料夾，不會上傳。原本的人聲版本會保留。</p>
  </Dialog>;
}
