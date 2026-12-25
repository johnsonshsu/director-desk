// 剪輯螢幕錄影與圖片：使用範圍、速度、放大與標示。只存設定，不改動原始檔
import { useEffect, useRef, useState, type PointerEvent } from 'react';
import { camOf, enlarge, holdMs, IMAGE_EXT, speedOf, VIDEO_EXT } from '../shared/clip.ts';
import { durationOf, seconds } from '../shared/rules.ts';
import type { Clip, ClipMark, ClipZoom, Shot } from '../shared/types.ts';
import { api, projectPath, useApp, useProject } from './api.ts';
import { ClipView, tc } from './player.tsx';
import { PlayIcon } from './stage.tsx';
import { Dialog, Field, pickFile } from './ui.tsx';

const NAMES = { box: '框線', text: '文字', cover: '遮蓋' } as const, VIDEO = '.mp4,.mov,.webm,.mkv,.m4v', IMAGE = '.png,.jpg,.jpeg,.webp';
/** 以秒輸入時間 */
function Sec({ label, ms, max, onChange }: { label: string; ms: number; max?: number; onChange(ms: number): void }) {
  const [v, setV] = useState((ms / 1000).toString()), own = useRef(false);
  useEffect(() => { if (!own.current) setV((ms / 1000).toString()); }, [ms]);
  return <label className="field"><span>{label}</span><input type="number" min={0} max={max === undefined ? undefined : max / 1000} step={0.1} value={v} onFocus={() => { own.current = true; }} onBlur={() => { own.current = false; setV((ms / 1000).toString()); }} onChange={(e) => { setV(e.target.value); const n = Number(e.target.value); if (e.target.value !== '' && n >= 0) onChange(Math.round(Math.min(max ?? Infinity, n * 1000))); }} /></label>;
}
type Sel = { k: 'zooms' | 'marks'; i: number } | null;

export function ClipDialog({ s, onClose }: { s: Shot; onClose(): void }) {
  const { attempt } = useApp(), { p, op, reload } = useProject(), video = s.visualType === 'screen_recording', ext = video ? VIDEO_EXT : IMAGE_EXT, dur = durationOf(s), what = video ? '錄影' : '圖片';
  const [c, setC] = useState<Clip | null>(() => (s.media.clip && (s.media.clip.kind === 'video') === video ? s.media.clip : null)), [t, setT] = useState(0), [on, setOn] = useState(false), [sel, setSel] = useState<Sel>(null), [busy, setBusy] = useState(''), [bad, setBad] = useState(''), drag = useRef<{ x: number; y: number } | null>(null);
  const files = p.assets.filter((a) => ext.test(a.name)), item = c && sel ? c[sel.k][sel.i] : null, ct = c ? Math.round(t * speedOf(c, dur)) : 0, hold = c ? holdMs(c, dur) : 0;
  useEffect(() => { if (!on) return; const at = performance.now() - t; let id = 0; const f = () => { const n = performance.now() - at; if (n >= dur) { setT(dur - 1); setOn(false); return; } setT(n); id = requestAnimationFrame(f); }; id = requestAnimationFrame(f); return () => cancelAnimationFrame(id); }, [on]);

  const choose = async (file: string) => { setSel(null); setT(0); setBad(''); if (!file) return setC(null); const i = await attempt(() => api<Clip>('GET', `${projectPath(p.folder)}/probe/${encodeURIComponent(file)}`)); if (i) setC({ file, kind: i.kind, width: i.width, height: i.height, srcMs: i.srcMs, sound: i.sound, start: 0, end: i.srcMs, fit: 'hold', keepSound: false, zooms: [], marks: [] }); };
  const add = async () => { const [f] = await pickFile(video ? VIDEO : IMAGE); if (!f) return; setBusy(f.name); const r = await attempt(() => api('POST', `${projectPath(p.folder)}/asset?name=${encodeURIComponent(f.name)}`, f)); setBusy(''); if (r) { await reload(); await choose(f.name); } };
  const set = (v: Partial<Clip>) => setC((x) => x && { ...x, ...v }), put = (k: 'zooms' | 'marks', i: number, v: Partial<ClipMark>) => setC((x) => x && { ...x, [k]: x[k].map((y, n) => (n === i ? { ...y, ...v } : y)) });
  const make = (k: 'zooms' | 'marks', kind?: ClipMark['kind']) => { if (!c) return; setOn(false); const area: ClipZoom = { at: ct, to: k === 'zooms' ? null : ct + 2000, x: 0.3, y: 0.35, w: 0.4, h: kind === 'text' ? 0.12 : 0.3 }; set({ [k]: [...c[k], kind ? { ...area, kind, text: kind === 'text' ? '說明文字' : '', ...(kind === 'cover' && { at: 0, to: null }) } : area] }); setSel({ k, i: c[k].length }); };
  // 在畫面上拖曳，框出目前選取項目的範圍；靠近邊緣時貼齊，遮蓋才不會留下縫隙
  const where = (e: PointerEvent) => { const r = e.currentTarget.getBoundingClientRect(), f = (v: number) => (v < 0.012 ? 0 : v > 0.988 ? 1 : v); return { x: f((e.clientX - r.left) / r.width), y: f((e.clientY - r.top) / r.height) }; };
  const move = (e: PointerEvent) => { const a = drag.current; if (!a || !sel) return; const b = where(e), w = Math.abs(a.x - b.x), h = Math.abs(a.y - b.y), r = (v: number) => Math.round(v * 1000) / 1000; if (w > 0.01 && h > 0.01) put(sel.k, sel.i, { x: r(Math.min(a.x, b.x)), y: r(Math.min(a.y, b.y)), w: r(w), h: r(h) }); };
  const frame = item && (sel!.k === 'zooms' ? (() => { const z = camOf(item); return { x: z.x, y: z.y, w: z.w, h: z.w }; })() : item), pct = (v: number) => `${v * 100}%`;
  const row = (k: 'zooms' | 'marks', x: ClipZoom | ClipMark, i: number) => { const name = k === 'zooms' ? '放大' : NAMES[(x as ClipMark).kind], open = sel?.k === k && sel.i === i; return <li key={k + i} className="srcbox"><div className="row between"><button type="button" className="btn sm ghost" style={{ paddingLeft: 0 }} aria-expanded={open} onClick={() => { setOn(false); setSel(open ? null : { k, i }); }}>{name}{k === 'marks' && (x as ClipMark).text && `：${(x as ClipMark).text}`}　<span className="tc muted">{tc(x.at)}–{x.to === null ? '結尾' : tc(x.to)}</span></button><button type="button" className="btn sm ghost" aria-label={`移除第 ${i + 1} 個${name}`} onClick={() => { setSel(null); set({ [k]: c![k].filter((_, n) => n !== i) }); }}>移除</button></div>
    {open && <>
      {k === 'marks' && (x as ClipMark).kind === 'text' && <Field label="文字"><input type="text" maxLength={40} value={(x as ClipMark).text} onChange={(e) => put(k, i, { text: e.target.value })} /></Field>}
      <div className="cols c2" style={{ gap: 10 }}><Sec label="開始（秒）" ms={x.at} onChange={(at) => put(k, i, { at })} />{x.to !== null ? <Sec label="結束（秒）" ms={x.to} onChange={(to) => put(k, i, { to })} /> : <div className="field"><span>結束</span><span style={{ padding: '6px 0' }}>到結尾</span></div>}</div>
      <div className="row"><button type="button" className="btn sm" onClick={() => put(k, i, { at: ct })}>從目前位置開始</button><button type="button" className="btn sm" onClick={() => put(k, i, { to: ct })}>到目前位置結束</button>{x.to !== null && <button type="button" className="btn sm" onClick={() => put(k, i, { to: null })}>到結尾</button>}</div>
      <fieldset><legend>範圍（%），也可以直接在畫面上拖曳</legend><div className="row" style={{ flexWrap: 'nowrap' }}>{([['x', '左'], ['y', '上'], ['w', '寬'], ['h', '高']] as const).map(([f, l]) => <label key={f} className="field"><span>{l}</span><input type="number" min={0} max={100} step={1} value={Math.round(x[f] * 1000) / 10} onChange={(e) => put(k, i, { [f]: Math.min(1, Math.max(0, Number(e.target.value) / 100)) })} /></label>)}</div></fieldset></>}</li>; };
  return <Dialog wide title={`${s.id} 的${what}`} submit="儲存" disabled={!!busy} onClose={onClose} onSubmit={async () => (await op({ op: 'clip', id: s.id, clip: c }, '已儲存')) ?? false}>
    <p className="small muted wrap">{s.summary}{s.narration && `　旁白：${s.narration}`}</p>
    <div className="row" style={{ alignItems: 'flex-end' }}><div className="grow"><Field label={`使用的${what}`}><select data-focus value={c?.file ?? ''} onChange={(e) => void choose(e.target.value)}><option value="">{files.length ? '請選擇' : `還沒有匯入${what}`}</option>{c && !files.some((f) => f.name === c.file) && <option value={c.file}>{c.file}（找不到檔案）</option>}{files.map((f) => <option key={f.name}>{f.name}</option>)}</select></Field></div><button type="button" className="btn" disabled={!!busy} onClick={add}>{busy && <span className="spin" />}{busy ? '匯入中' : `匯入${what}`}</button></div>
    {c && p.snapshot.style && <div className="cols clipedit"><div className="stack sm">
      <div className="stage"><ClipView p={p} c={c} dur={dur} t={t} on={on} flat={!!sel && !on} gain={c.keepSound ? 1 : 0} onError={setBad} />
        {sel && !on && <div className="pick" onPointerDown={(e) => { e.currentTarget.setPointerCapture(e.pointerId); drag.current = where(e); }} onPointerMove={move} onPointerUp={(e) => { move(e); drag.current = null; }} onPointerCancel={() => { drag.current = null; }}>{frame && <i style={{ left: pct(frame.x), top: pct(frame.y), width: pct(frame.w), height: pct(frame.h) }} />}</div>}</div>
      <div className="ctl"><button type="button" className="btn icon" aria-label={on ? '暫停' : '播放'} onClick={() => { if (!on && t >= dur - 50) setT(0); setOn(!on); }}><PlayIcon on={on} /></button><input type="range" min={0} max={Math.round(dur) - 1} step={10} value={t} aria-label="播放位置" aria-valuetext={tc(t)} onChange={(e) => { setOn(false); setT(Number(e.target.value)); }} /><span className="tc">{tc(t)} / {tc(dur)}</span></div>
      {bad && <p className="err" role="alert">{bad}</p>}
      <p className="small muted">{sel ? '在畫面上拖曳可框出範圍。播放時會套用放大效果。' : '這裡看到的就是輸出後的樣子。'}{sel?.k === 'zooms' && '虛線內是放大後會看到的部分。'}</p>
      {enlarge(c, 1920) > 1.25 && <p className="small st pending" style={{ whiteSpace: 'normal' }}>原始畫面是 {c.width}×{c.height}，輸出 1080p 時會放大 {enlarge(c, 1920).toFixed(1)} 倍，可能有點模糊。</p>}
    </div><div className="stack">
      {c.kind === 'video' && <section className="stack sm"><h3>使用範圍</h3><p className="small muted">分鏡長 {seconds(dur)}，錄影全長 {seconds(c.srcMs)}</p>
        <div className="cols c2" style={{ gap: 10 }}><Sec label="起點（秒）" ms={c.start} max={c.srcMs} onChange={(start) => set({ start })} /><Sec label="終點（秒）" ms={c.end} max={c.srcMs} onChange={(end) => set({ end })} /></div>
        <div className="row"><button type="button" className="btn sm" disabled={ct < 1} onClick={() => { set({ start: Math.min(c.srcMs, c.start + ct) }); setT(0); setOn(false); }}>從目前畫面開始</button><button type="button" className="btn sm" disabled={ct < 200} onClick={() => { set({ end: Math.min(c.srcMs, c.start + ct) }); setOn(false); }}>到目前畫面結束</button></div>
        <label className="check"><input type="checkbox" checked={c.fit === 'speed'} onChange={(e) => set({ fit: e.target.checked ? 'speed' : 'hold' })} />微調速度配合分鏡（最多 ±10%）</label>
        {c.fit === 'speed' && <p className="small muted">目前是 {Math.round(speedOf(c, dur) * 100)}% 速度</p>}
        {hold > 40 && <p className="small">錄影比分鏡短，最後一格會停留 {seconds(hold)}。</p>}{hold < -40 && <p className="small">後面 {seconds(-hold)}的錄影不會用到。要保留的話，請把分鏡拉長或縮短範圍。</p>}
        {c.sound && <label className="check"><input type="checkbox" checked={c.keepSound} onChange={(e) => set({ keepSound: e.target.checked })} />保留錄影裡的聲音</label>}</section>}
      <section className="stack sm"><h3>放大與標示</h3><div className="row"><button type="button" className="btn sm" onClick={() => make('zooms')}>放大</button>{(['box', 'text', 'cover'] as const).map((k) => <button type="button" className="btn sm" key={k} onClick={() => make('marks', k)}>{NAMES[k]}</button>)}</div>
        <ul className="stack sm">{c.zooms.map((x, i) => row('zooms', x, i))}{c.marks.map((x, i) => row('marks', x, i))}</ul>
        {!c.zooms.length && !c.marks.length && <p className="small muted">畫面中有個資時，請用「遮蓋」擋住。遮蓋會從頭到尾顯示。</p>}</section>
    </div></div>}
  </Dialog>;
}
