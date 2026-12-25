// 輸出影片：設定、檢查清單、進度與結果。樣片、章節與成片共用
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { exportChecks, renderNeed, sampleShots, seconds, stepName, timeline, totalMs, type Check } from '../shared/rules.ts';
import type { OutputSpec, Project, Render, RenderInfo, RenderTask, Shot } from '../shared/types.ts';
import { api, link, projectPath, renderFile, useApp, useProject, when } from './api.ts';
import { fontAvailable } from './figure.tsx';
import { usePlayer } from './player.tsx';
import { Making } from './sample.tsx';
import { Dialog, Empty, Field, Head, Status } from './ui.tsx';

export type Target = { target: 'sample' | 'film' | 'final' } | { target: 'chapter'; chapterId: string };
export type Output = ReturnType<typeof useRenders>;
/** 輸出工作的進度；完成時重新讀取專案 */
export function useRenders() {
  const { attempt, toast } = useApp(), { p, reload } = useProject(), [info, setInfo] = useState<RenderInfo | null>(null), seen = useRef(new Set<string>()), path = `${projectPath(p.folder)}/render`;
  const refresh = useCallback(async () => {
    const i = await api<RenderInfo>('GET', path).catch(() => null); if (!i) return;
    for (const t of i.tasks) { if (['running', 'paused'].includes(t.state)) seen.current.add(t.id); else if (seen.current.delete(t.id)) { await reload(); if (t.state === 'done') toast('影片已輸出完成'); } }
    setInfo(i);
  }, [path, reload, toast]);
  const live = info?.tasks.find((t) => ['running', 'paused'].includes(t.state)), busy = !!live;
  useEffect(() => { void refresh(); }, [refresh]);
  useEffect(() => { if (!busy) return; const t = setInterval(() => void refresh(), 700); return () => clearInterval(t); }, [busy, refresh]);
  const act = (method: string, id: string, what = '') => attempt(async () => { await api(method, `render/${id}${what && `/${what}`}`, method === 'POST' ? {} : undefined); await refresh(); });
  return { info, busy, refresh, act, start: async (t: Target, spec: OutputSpec, workers: number) => { const r = await attempt(() => api<RenderTask>('POST', path, { ...t, spec, workers })); if (r) { seen.current.add(r.id); await refresh(); } return !!r; } };
}

const gb = (n: number) => (n < 1e9 ? `${Math.max(1, Math.round(n / 1e6))} MB` : `${(n / 1e9).toFixed(1)} GB`), span = (ms: number) => { const s = Math.round(ms / 1000); return s < 60 ? `${s} 秒` : `${Math.floor(s / 60)} 分 ${s % 60} 秒`; };
export const lastSpec = (p: Project): OutputSpec => [...p.renders].sort((a, b) => b.at.localeCompare(a.at))[0]?.spec ?? { height: 1080, fps: 30, subs: 'srt' };
export const nameOf = (p: Project, t: { target: string; chapterId?: string }) => (t.target === 'film' ? '成片' : t.target === 'final' ? '定版' : t.target === 'sample' ? '樣片' : `章節「${p.chapters.find((c) => c.id === t.chapterId)?.name ?? ''}」`);

function SpecFields({ spec, set, workers, setWorkers, auto }: { spec: OutputSpec; set(s: OutputSpec): void; workers: number; setWorkers(n: number): void; auto: number }) {
  return <div className="cols c2">
    <Field label="解析度"><select value={spec.height} onChange={(e) => set({ ...spec, height: Number(e.target.value) as 1080 })}><option value={1080}>1080p（1920×1080）</option><option value={2160}>4K（3840×2160）</option></select></Field>
    <Field label="每秒格數"><select value={spec.fps} onChange={(e) => set({ ...spec, fps: Number(e.target.value) as 30 })}><option value={30}>30</option><option value={60}>60（較流暢，時間約兩倍）</option></select></Field>
    <Field label="字幕"><select value={spec.subs} onChange={(e) => set({ ...spec, subs: e.target.value as 'srt' })}><option value="srt">另存 .srt 字幕檔</option><option value="burn">燒入畫面</option><option value="none">不要字幕</option></select></Field>
    <Field label="同時算幾個分鏡"><select value={workers} onChange={(e) => setWorkers(Number(e.target.value))}><option value={0}>自動（目前是 {auto}）</option>{[1, 2, 3, 4, 6, 8].map((n) => <option key={n} value={n}>{n}{n === 1 ? '（最不影響其他工作）' : ''}</option>)}</select></Field>
  </div>;
}

/** 這台電腦缺少的字體只有瀏覽器知道，其他檢查和後端相同 */
export function useChecks(p: Project, shots: Shot[], spec: OutputSpec, free: number | undefined, final = false): Check[] {
  const { state } = useApp();
  return useMemo(() => {
    const L = exportChecks(p, shots, state.library.audio, spec, final), ms = shots.length ? timeline(p.shots).filter((x) => shots.includes(x.shot)).reduce((a, x) => a + x.end - x.start, 0) : 0, need = renderNeed(ms, spec);
    for (const f of new Map(Object.values(p.snapshot.fonts ?? {}).map((x) => [x.id, x])).values()) if (!f.file && !fontAvailable(f.family)) L.push({ text: `這台電腦沒有字體「${f.name}」`, step: 'fonts', block: true });
    if (free !== undefined && free < need) L.push({ text: `磁碟空間不足：約需要 ${gb(need)}，目前剩 ${gb(free)}`, step: 'assets', block: true });
    return L;
  }, [p, shots, state.library.audio, spec, free, final]);
}
const PLACE = { assets: '素材', 'settings/audio': '音效與音樂', 'settings/fonts': '字體設定' } as Record<string, string>;
export function Checks({ list, here = 'export' }: { list: Check[]; here?: string }) {
  const { p } = useProject(), row = (c: Check) => <li key={c.text} className="wrap">{c.text}{c.step !== here && <>　<a href={c.step.startsWith('settings/') ? `#/${c.step}` : link(p.folder, c.step)}>前往{PLACE[c.step] ?? stepName(c.step as 'sample')}</a></>}</li>, bad = list.filter((c) => c.block), warn = list.filter((c) => !c.block);
  return <>{bad.length > 0 && <div className="note bad stack sm"><strong>輸出前必須處理</strong><ul>{bad.map(row)}</ul></div>}{warn.length > 0 && <div className="note stack sm"><strong>提醒（仍可輸出）</strong><ul>{warn.map(row)}</ul></div>}{!list.length && <div className="note good">檢查都通過，可以輸出。</div>}</>;
}

export function Progress({ out }: { out: Output }) {
  const { p } = useProject(), L = out.info?.tasks.filter((t) => t.state !== 'done') ?? [];
  return <>{L.map((t) => {
    const all = t.items.reduce((a, i) => a + i.frames, 0), done = t.items.reduce((a, i) => a + i.done, 0), old = t.items.filter((i) => i.state === 'reused'), fresh = done - old.reduce((a, i) => a + i.frames, 0), on = t.state === 'running', rest = t.step === '算圖' && fresh > 60 ? (t.ms / fresh) * (all - done) : 0, k = all ? done / all : 0;
    if (t.state === 'error' || t.state === 'cancelled') return <div key={t.id} className={`note ${t.state === 'error' ? 'bad' : ''} row between`} role="alert"><span className="wrap grow">{t.state === 'error' ? `${nameOf(p, t)}沒有輸出完成：${t.error}` : `已取消輸出${nameOf(p, t)}。已完成的分鏡會保留，重新開始時直接沿用。`}</span><button className="btn sm" onClick={() => out.act('DELETE', t.id, 'dismiss')}>知道了</button></div>;
    return <section key={t.id} className="panel stack sm" aria-label="輸出進度"><div className="row between"><h2 className="row">{on && <span className="spin" />}{on ? '正在輸出' : '已暫停：'}{nameOf(p, t)}</h2><div className="row"><button className="btn sm" onClick={() => out.act('POST', t.id, on ? 'pause' : 'resume')}>{on ? '暫停' : '繼續'}</button><button className="btn sm" onClick={() => out.act('DELETE', t.id)}>取消</button></div></div>
      <div className="bar" role="progressbar" aria-label="算圖進度" aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(k * 100)}><i style={{ width: `${k * 100}%` }} /></div>
      <p className="small muted">{t.step}　{done} / {all} 格・同時算 {t.workers} 個分鏡・已花 {span(t.ms)}{rest > 0 && on && `・約剩 ${span(rest)}`}{old.length > 0 && `・沿用 ${old.length} 個沒有變動的分鏡`}</p>
      <div className="row small" style={{ gap: 12 }}>{t.items.map((i) => <span key={i.id} className="tc">{i.id} {i.state === 'done' ? '完成' : i.state === 'reused' ? '沿用' : i.state === 'error' ? '失敗' : i.state === 'running' ? `${Math.floor((i.done / i.frames) * 100)}%` : '等待'}</span>)}</div></section>;
  })}</>;
}

export function OutputFile({ r, play }: { r: Render; play?: boolean }) {
  const { attempt } = useApp(), { p } = useProject();
  return <section className="panel stack sm"><div className="row between"><div className="grow"><h2>{nameOf(p, { target: r.target, chapterId: r.parts[0]?.chapterId })}</h2><p className="small muted wrap">{r.file}　{when(r.at)}・{seconds(r.ms)}・{gb(r.size)}{r.srt && '・附 .srt 字幕'}</p></div>{r.stale && <Status s="pending">輸出後內容又有變動</Status>}<button className="btn" onClick={() => attempt(() => api('POST', `${projectPath(p.folder)}/open/renders`, {}))}>開啟資料夾</button></div>
    {play && <video className="fr" controls preload="metadata" src={renderFile(p.folder, r.file)} aria-label="成片" />}</section>;
}

export function RenderDialog({ title, target, out, onClose }: { title: string; target: Target; out: Output; onClose(): void }) {
  const { p } = useProject(), [spec, setSpec] = useState(() => lastSpec(p)), [workers, setWorkers] = useState(0), shots = useMemo(() => (target.target === 'chapter' ? p.shots.filter((s) => s.chapterId === target.chapterId) : target.target === 'sample' ? sampleShots(p.shots).map((x) => x.shot) : p.shots), [p, target.target]), checks = useChecks(p, shots, spec, out.info?.free, target.target === 'final');
  return <Dialog title={title} submit="開始輸出" disabled={checks.some((c) => c.block)} onClose={onClose} onSubmit={() => out.start(target, spec, workers)}><SpecFields spec={spec} set={setSpec} workers={workers} setWorkers={setWorkers} auto={out.info?.autoWorkers ?? 1} />{checks.length > 0 && <Checks list={checks} here="" />}<p className="small muted">檔案會存在專案的 renders 資料夾，不會上傳。</p></Dialog>;
}

/* ---------- 導出成片 ---------- */
export function ExportPage() {
  const { p } = useProject(), out = useRenders(), [spec, setSpec] = useState(() => lastSpec(p)), [workers, setWorkers] = useState(0), checks = useChecks(p, p.shots, spec, out.info?.free), blocked = checks.some((c) => c.block), film = p.renders.find((r) => r.target === 'film'), [look, setLook] = useState(false), ms = totalMs(p.shots);
  if (!p.shots.length) return <><Head title="導出成片" /><Empty><p>還沒有分鏡。先寫講稿，每一段講稿就是一個分鏡。</p><a className="btn" href={link(p.folder, 'script')}>寫講稿</a></Empty></>;
  return <>
    <Head title="導出成片" desc={`${p.shots.length} 個分鏡，全長 ${span(ms)}。內容沒變的分鏡會直接沿用，中斷後可以接著做。`}><button className="btn pri" disabled={blocked || out.busy} onClick={() => out.start({ target: 'film' }, spec, workers)}>{film ? '重新導出' : '開始導出'}</button></Head>
    <div className="stack lg">
      <Progress out={out} />
      {film && <><OutputFile r={film} play />{!film.stale && <p>成片已完成。<a href={link(p.folder, 'chapters')}>前往章節檢查</a></p>}</>}
      <div className="cols c2"><section className="stack"><h2>導出前檢查</h2><Checks list={checks} /></section>
        <section className="panel stack"><h2>輸出設定</h2><SpecFields spec={spec} set={setSpec} workers={workers} setWorkers={setWorkers} auto={out.info?.autoWorkers ?? 1} /><p className="small muted">橫式 16:9，MP4（H.264）。約需要 {gb(renderNeed(ms, spec))} 磁碟空間{out.info && `，目前剩 ${gb(out.info.free)}`}。檔案只存在這台電腦，不會上傳。</p></section></div>
      <section className="panel stack"><div className="row between"><div className="grow"><h2>整部預覽</h2><p className="small muted">不必算圖就能播放，導出前先看過 60 秒之後的內容。</p></div><button className="btn" aria-expanded={look} onClick={() => setLook(!look)}>{look ? '收起' : '開啟預覽'}</button></div>{look && <Whole />}</section>
      <Making shots={p.shots} ready={!checks.some((c) => c.block && ['characters', 'style', 'fonts', 'script', 'storyboard'].includes(c.step))} />
    </div>
  </>;
}
function Whole() { const { p } = useProject(), L = useMemo(() => timeline(p.shots), [p.shots]); return usePlayer(L).view; }
