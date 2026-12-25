// 校對台：選分鏡、勾軌道、說明要改什麼，由 AI 提出修改單；人確認後才套用，只重做勾選的部分
import { useEffect, useMemo, useRef, useState } from 'react';
import { needsPicture, needsVoice, STATUS_NAMES, timeline } from '../shared/rules.ts';
import { layoutName } from '../shared/page.ts';
import { ALIGN_NAMES, alignState } from '../shared/timing.ts';
import { voiceFor } from '../shared/voices.ts';
import type { ChangeOrder, Clip, ProofFinding, Project, Region, ReviewStatus, Shot, TrackKind } from '../shared/types.ts';
import { api, link, projectPath, snapFile, useApp, useProject, when } from './api.ts';
import { ClipDialog } from './clip.tsx';
import { ShotFrame } from './figure.tsx';
import { SendNote, useAiFor } from './jobs.tsx';
import { OutputFile, Progress, RenderDialog, useRenders } from './output.tsx';
import { tc, usePlayer } from './player.tsx';
import { RecordDialog } from './record.tsx';
import { hasSound, SoundDialog } from './sound.tsx';
import { Dialog, Empty, Field, Head, Icon, pickFile, Status } from './ui.tsx';

const TRACKS: Record<TrackKind, string> = { voice: '人聲', picture: '畫面', sfx: '音效' }, KINDS = Object.keys(TRACKS) as TrackKind[];
/** 以前的修改單與檢查結果可能有音樂 */
const NAMES: Record<TrackKind | 'music', string> = { ...TRACKS, music: '音樂' };
const KEYS = Object.keys(STATUS_NAMES) as ReviewStatus[];
const CHECKS = { program: '程式', voice: '語音', picture: '畫面', fact: '事實' };
const proofFile = (folder: string, f: string) => `/files/proof/${encodeURIComponent(folder)}/${encodeURIComponent(f)}`;
const open = (p: Project, id: string) => { const c = p.checks[id]; return c && !c.stale ? c.findings.filter((f) => !f.done).length : 0; };

export function ProofPage({ focus }: { focus?: string }) {
  const { p, op } = useProject(), out = useRenders(), T = useMemo(() => timeline(p.shots), [p.shots]), [id, setId] = useState(focus ?? p.shots.find((s) => s.proofStatus !== 'approved')?.id ?? p.shots[0]?.id), [tab, setTab] = useState<ReviewStatus | 'all'>('all'), [ask, setAsk] = useState(false), [moved, setMoved] = useState(''), [drag, setDrag] = useState<string | null>(null), [over, setOver] = useState<string | null>(null);
  const cur = T.find((x) => x.shot.id === id) ?? T[0], list = p.shots.filter((s) => tab === 'all' || s.proofStatus === tab), left = p.shots.filter((s) => s.proofStatus !== 'approved').length, final = p.renders.find((r) => r.target === 'final'), film = p.renders.find((r) => r.target === 'film');
  if (!cur) return <><Head title="校對台" /><Empty><p>還沒有分鏡。先寫講稿，每一段講稿就是一個分鏡。</p><a className="btn" href={link(p.folder, 'script')}>寫講稿</a></Empty></>;
  const move = async (from: string, to: number) => { if (await op({ op: 'moveShot', id: from, to })) setMoved(from); };
  const at = p.shots.findIndex((s) => s.id === moved), near = at < 0 ? [] : [p.shots[at - 1], p.shots[at], p.shots[at + 1]].filter(Boolean).map((s) => s.id);
  return <>
    <Head title="校對台" desc="選分鏡、勾選軌道，再說明要改哪裡。只會重做你勾選的部分，其他分鏡不變。">{!left && final && !final.stale ? <Status s="approved">定版完成</Status> : <button className="btn pri" disabled={left > 0 || out.busy} title={left ? `還有 ${left} 個分鏡沒通過校對` : undefined} onClick={() => setAsk(true)}>{final ? '重新導出定版' : '導出定版'}</button>}</Head>
    <div className="stack lg">
      <Progress out={out} />
      {!film && !final && <div className="note">還沒導出成片。建議先<a href={link(p.folder, 'export')}>導出成片</a>並完成章節檢查，再到這裡逐一校對。</div>}
      {film?.stale && left > 0 && <div className="note">成片導出後內容又有變動，需重新導出。可以等全部校對完，直接導出定版，沒變動的分鏡會沿用。</div>}
      {!left && (!final || final.stale) && <div className="note good">全部分鏡都通過校對，可以導出定版了。</div>}
      {final && <OutputFile r={final} />}
      {near.length > 1 && <div className="note row between"><span className="grow">已移動 {moved}，時間已自動重排，畫面不必重做。請檢查 {near.slice(1).map((x, i) => `${near[i]} → ${x}`).join('、')} 的前後文與轉場。</span><button className="btn sm" onClick={() => setMoved('')}>知道了</button></div>}
      <div className="proof">
        <section className="stack sm" aria-label="分鏡清單"><Field label="分鏡狀態"><select value={tab} onChange={(e) => setTab(e.target.value as ReviewStatus)}><option value="all">全部（{p.shots.length}）</option>{KEYS.map((k) => <option key={k} value={k}>{STATUS_NAMES[k]}（{p.shots.filter((s) => s.proofStatus === k).length}）</option>)}</select></Field>
          <div className="pshots">{list.map((s) => { const i = p.shots.indexOf(s), n = open(p, s.id); return <div key={s.id} className={`${s === cur.shot ? 'on' : ''} ${over === s.id && drag !== s.id ? 'over' : ''}`} draggable={tab === 'all'} onDragStart={(e) => { e.dataTransfer.effectAllowed = 'move'; setDrag(s.id); }} onDragEnd={() => { setDrag(null); setOver(null); }} onDragOver={(e) => { if (drag) { e.preventDefault(); setOver(s.id); } }} onDrop={() => { if (drag && drag !== s.id) void move(drag, i); setDrag(null); setOver(null); }}>
            <button className="go" aria-current={s === cur.shot || undefined} onClick={() => setId(s.id)}><ShotFrame shot={s} palette={p.snapshot.style?.palette} fonts={p.snapshot.fonts} characters={p.snapshot.characters} src={(f) => snapFile(p.folder, f)} /><span><span className="tc">{s.id}</span><br /><Status s={s.proofStatus} />{n > 0 && <span className="small muted"><br />{n} 個問題</span>}</span></button>
            <span className="mv"><button aria-label={`${s.id} 上移`} disabled={!i} onClick={() => move(s.id, i - 1)}><Icon name="up" /></button><button aria-label={`${s.id} 下移`} disabled={i === p.shots.length - 1} onClick={() => move(s.id, i + 1)}><Icon name="down" /></button></span></div>; })}{!list.length && <p className="panel muted">沒有符合的分鏡。</p>}</div></section>
        <Desk cur={cur} T={T} pick={setId} />
      </div>
    </div>
    {ask && <RenderDialog title="導出定版" target={{ target: 'final' }} out={out} onClose={() => setAsk(false)} />}
  </>;
}

/* ---------- 單一分鏡：播放、軌道、對話 ---------- */
interface Draft { note: string; tracks: TrackKind[]; region: Region | null; file: string }
const EMPTY: Draft = { note: '', tracks: ['picture'], region: null, file: '' };
function Desk({ cur, T, pick }: { cur: ReturnType<typeof timeline>[number]; T: ReturnType<typeof timeline>; pick(id: string): void }) {
  const { p, op } = useProject(), s = cur.shot, [side, setSide] = useState<'chat' | 'check'>('chat'), [drafts, setDrafts] = useState<Record<string, Draft>>({}), [sel, setSel] = useState(false), [ask, setAsk] = useState(false), d = drafts[s.id] ?? EMPTY, set = (x: Partial<Draft>) => setDrafts((all) => ({ ...all, [s.id]: { ...(all[s.id] ?? EMPTY), ...x } }));
  const from = useRef<{ x: number; y: number } | null>(null), where = (e: React.PointerEvent) => { const r = e.currentTarget.getBoundingClientRect(), k = (v: number) => Math.max(0, Math.min(1, v)); return { x: k((e.clientX - r.left) / r.width), y: k((e.clientY - r.top) / r.height) }; };
  const drawTo = (e: React.PointerEvent) => { const a = from.current; if (!a) return; const b = where(e); set({ region: { x: Math.min(a.x, b.x), y: Math.min(a.y, b.y), w: Math.abs(a.x - b.x), h: Math.abs(a.y - b.y) } }); };
  const box = d.region, pc = (n: number) => `${n * 100}%`;
  const layer = sel || box ? <div className="pick" style={sel ? undefined : { pointerEvents: 'none' }} onPointerDown={(e) => { e.currentTarget.setPointerCapture(e.pointerId); from.current = where(e); set({ region: null }); }} onPointerMove={drawTo} onPointerUp={(e) => { drawTo(e); const a = from.current, b = where(e); from.current = null; if (a && (Math.abs(a.x - b.x) < 0.01 || Math.abs(a.y - b.y) < 0.01)) set({ region: null }); else setSel(false); }} onPointerCancel={() => { from.current = null; }}>{box && <i style={{ left: pc(box.x), top: pc(box.y), width: pc(box.w), height: pc(box.h) }} />}</div> : null;
  const pl = usePlayer(T, { only: s.id, layer }), t = Math.max(0, pl.t - cur.start);
  useEffect(() => { setSel(false); }, [s.id]);
  const why = [...(s.storyboardStatus !== 'approved' ? ['分鏡還沒審核通過'] : []), ...(needsVoice(s) ? ['還沒有符合旁白的人聲'] : []), ...(needsPicture(s) ? ['畫面還沒完成'] : [])];
  const n = open(p, s.id);
  return <>
    <section className="stack">
      {pl.view}
      <div className="row between"><div className="grow"><h2>{s.id}　<span className="tc muted">{tc(cur.start)} – {tc(cur.end)}</span></h2><p className="small muted wrap">{layoutName(s.layout)}・{s.summary || s.narration}</p></div>
        <div className="seg" role="group" aria-label={`${s.id} 的校對狀態`}>{KEYS.map((k) => <button key={k} className={`st ${k}`} aria-pressed={s.proofStatus === k} disabled={k === 'approved' && why.length > 0} onClick={() => (k === 'needs_changes' ? setAsk(true) : void op({ op: 'proofStatus', id: s.id, status: k }))}><Icon name={k} />{STATUS_NAMES[k]}</button>)}</div></div>
      {why.length > 0 && <div className="note">還不能通過校對：{why.join('；')}。{s.storyboardStatus !== 'approved' ? <a href={`${link(p.folder, 'storyboard')}/${s.id}`}>前往分鏡</a> : <a href={link(p.folder, 'export')}>前往製作</a>}</div>}
      {s.proofStatus === 'needs_changes' && s.proofReason && <div className="note bad wrap">待修改原因：{s.proofReason}</div>}
      <Tracks s={s} on={d.tracks} set={(tracks) => set({ tracks })} stop={pl.stop} />
    </section>
    <section className="stack side2"><div className="tabs" role="group" aria-label="工具"><button aria-pressed={side === 'chat'} onClick={() => setSide('chat')}>修改對話</button><button aria-pressed={side === 'check'} onClick={() => setSide('check')}>自動檢查{n > 0 && `（${n}）`}</button></div>
      {side === 'chat' ? <Chat key={s.id} s={s} t={t} d={d} set={set} sel={sel} setSel={(v) => { if (v) pl.stop(); setSel(v); }} stop={pl.stop} locked={why.length > 0} />
        : <Findings s={s} pick={pick} seek={(ms) => { pl.stop(); pl.seek(cur.start + ms); }} use={(f) => { set({ note: `${f.problem}。${f.suggestion}`.replace(/。。/g, '。'), tracks: [KINDS.includes(f.track) ? f.track : 'sfx'], region: null }); if (f.at !== null) { pl.stop(); pl.seek(cur.start + f.at); } setSide('chat'); }} />}</section>
    {ask && <Reason id={s.id} old={s.proofReason ?? ''} onClose={() => setAsk(false)} save={(reason) => op({ op: 'proofStatus', id: s.id, status: 'needs_changes', reason })} />}
  </>;
}
function Reason({ id, old, save, onClose }: { id: string; old: string; save(t: string): Promise<unknown>; onClose(): void }) {
  const [t, setT] = useState(old);
  return <Dialog title={`${id} 需要修改什麼？`} submit="標示待修改" disabled={!t.trim()} onClose={onClose} onSubmit={async () => (await save(t)) ?? false}><Field label="原因"><textarea rows={3} data-focus maxLength={500} value={t} onChange={(e) => setT(e.target.value)} /></Field></Dialog>;
}

/* ---------- 軌道與版本 ---------- */
function Tracks({ s, on, set, stop }: { s: Shot; on: TrackKind[]; set(l: TrackKind[]): void; stop(): void }) {
  const { state } = useApp(), { p, op, tasks } = useProject(), [show, setShow] = useState<'clip' | 'sound' | 'rec' | null>(null), v = s.media.voice, src = voiceFor(p, s, state.settings).source, busy = tasks.some((t) => t.state === 'running' && t.kind !== 'check' && t.items.some((i) => i.id === s.id && (i.state === 'running' || i.state === 'waiting')));
  const openIt = (k: 'clip' | 'sound' | 'rec') => { stop(); setShow(k); };
  return <fieldset className="panel stack sm"><legend className="sr">要修改的軌道</legend><div className="row between"><h2>軌道</h2><span className="small muted">勾選這次要修改的軌道；右側可以切換版本</span></div>
    {KINDS.map((k) => { const { active, list } = s.media.tracks[k], cur = list.find((x) => x.version === active); return <div className="trk" key={k}>
      <label className="check"><input type="checkbox" checked={on.includes(k)} onChange={(e) => set(KINDS.filter((x) => (x === k ? e.target.checked : on.includes(x))))} />{TRACKS[k]}</label>
      <div className="tk" style={{ '--k': `var(--${k})` } as React.CSSProperties}>{cur ? cur.text : list.length ? '分鏡改過，需要重做' : k === 'voice' && !s.narration.trim() ? '沒有旁白' : '還沒製作'}{cur?.note && <span className="muted">　{cur.note}</span>}</div>
      {list.length > 0 ? <select aria-label={`${s.id} ${TRACKS[k]}的版本`} value={active} disabled={busy} onChange={(e) => op({ op: 'take', id: s.id, track: k, version: Number(e.target.value) }, `${TRACKS[k]}已切換到第 ${e.target.value} 版`)}>{!cur && <option value={active}>請選擇</option>}{[...list].reverse().map((x) => <option key={x.version} value={x.version} disabled={!!x.bad}>v{x.version}　{x.text}{x.by === 'ai' ? '・AI' : ''}{x.at && `・${when(x.at).slice(5)}`}{x.bad && `（${x.bad}）`}</option>)}</select> : <span />}
      {(k === 'voice' ? !!s.narration.trim() || hasSound(s) : k === 'picture' ? s.visualType !== 'animation' : true) && <div className="row tools">
        {k === 'voice' && <>{v && !v.stale && <a className="btn sm" href={`#/settings/voice/align/${encodeURIComponent(p.folder)}/${s.id}/proof`}>對齊旁白</a>}{src === 'record' && <button type="button" className="btn sm" disabled={!p.finalized || busy} onClick={() => openIt('rec')}>{v && !v.stale ? '重錄' : '錄音或匯入'}</button>}<span className="small muted">{ALIGN_NAMES[alignState(s)]}</span></>}
        {k === 'picture' && <button type="button" className="btn sm" disabled={!p.snapshot.style} onClick={() => openIt('clip')}>{s.visualType === 'image' ? '修改圖片' : '剪輯錄影'}</button>}
        {k === 'voice' && hasSound(s) && <button type="button" className="btn sm" onClick={() => openIt('sound')}>調整音量</button>}
        {k === 'sfx' && <a className="btn sm" href={`${link(p.folder, 'sound')}/${s.id}`}>調整音樂與音效</a>}</div>}
    </div>; })}
    {show === 'clip' && <ClipDialog s={s} onClose={() => setShow(null)} />}{show === 'sound' && <SoundDialog s={s} onClose={() => setShow(null)} />}{show === 'rec' && <RecordDialog p={p} s={s} onClose={() => setShow(null)} />}
  </fieldset>;
}

/* ---------- 修改對話 ---------- */
const PLACES: [string, Region][] = [['左上', { x: 0, y: 0, w: 0.5, h: 0.5 }], ['右上', { x: 0.5, y: 0, w: 0.5, h: 0.5 }], ['中央', { x: 0.25, y: 0.25, w: 0.5, h: 0.5 }], ['左下', { x: 0, y: 0.5, w: 0.5, h: 0.5 }], ['右下', { x: 0.5, y: 0.5, w: 0.5, h: 0.5 }]];
/** 素材不得上傳雲端：校對台與素材頁共用 */
export function KeepAssets() {
  const { p, op } = useProject();
  return <label className="check small"><input type="checkbox" checked={p.keepAssets} onChange={(e) => op({ op: 'privacy', keepAssets: e.target.checked }, e.target.checked ? '這個專案的畫面與截圖不會送給雲端 AI' : '已允許把畫面與截圖送給 AI')} />這個專案的素材不得上傳雲端</label>;
}
function Chat({ s, t, d, set, sel, setSel, stop, locked }: { s: Shot; t: number; d: Draft; set(x: Partial<Draft>): void; sel: boolean; setSel(v: boolean): void; stop(): void; locked: boolean }) {
  const { p, jobs, startJob } = useProject(), { attempt, toast } = useApp(), { local, unpaid } = useAiFor('revise'), L = p.orders.filter((o) => o.shotId === s.id), job = jobs.find((j) => j.input.kind === 'revise' && j.input.id === s.id && j.state === 'running'), [up, setUp] = useState(false), end = useRef<HTMLDivElement>(null), blind = p.keepAssets && !local;
  useEffect(() => { const e = end.current; if (e) e.scrollTop = e.scrollHeight; }, [L.length, L.at(-1)?.state, !!job]);
  const attach = async (f?: File) => { if (!f) return; setUp(true); const r = await attempt(() => api<{ file: string }>('POST', `${projectPath(p.folder)}/screenshot?name=${encodeURIComponent(f.name || 'screenshot.png')}`, f)); setUp(false); if (r) { set({ file: r.file }); toast('已附上截圖'); } };
  const send = async () => { stop(); if (await startJob({ kind: 'revise', id: s.id, tracks: d.tracks, note: d.note, at: Math.round(t), region: d.region, screenshot: d.file })) { setSel(false); set({ note: '', region: null, file: '' }); } };
  const eg: [string, TrackKind][] = [...(s.overlayText[0] ? [[`把「${s.overlayText[0]}」改成「…」`, 'picture'] as [string, TrackKind]] : []), ...(d.region ? [['放大圈選的地方', 'picture'] as [string, TrackKind]] : []), ...(s.sfx?.length ? [['音效小聲一點', 'sfx'] as [string, TrackKind]] : [])];
  return <>
    {(L.length > 0 || job) && <div className="chat" ref={end}>{L.map((o) => <div key={o.id} className="stack sm"><div className="msg me wrap">{o.instruction}<span className="small muted"><br />{o.tracks.map((k) => NAMES[k]).join('、')}・第 {(o.atMs / 1000).toFixed(1)} 秒{o.region && '・已圈選範圍'}</span>{o.screenshot && <img src={proofFile(p.folder, o.screenshot)} alt="附上的截圖" />}</div><Order o={o} s={s} /></div>)}
      {job && job.input.kind === 'revise' && <><div className="msg me wrap">{job.input.note}</div><div className="msg row"><span className="spin" />正在產生修改單</div></>}</div>}
    <form className="panel stack sm" onSubmit={(e) => { e.preventDefault(); void send(); }}>
      {!L.length && !job && <p className="small muted">說明 {s.id} 要改的地方。可以圈選畫面，或直接貼上截圖。旁白文字請到<a href={link(p.folder, 'script')}>講稿</a>修改。</p>}
      <div className="row"><button type="button" className="btn sm" aria-pressed={sel} onClick={() => setSel(!sel)}>{sel ? '在畫面上拖曳框選' : '圈選畫面'}</button>
        <select className="mini" aria-label="以位置選取範圍" value="" onChange={(e) => { const r = PLACES.find(([n]) => n === e.target.value); if (r) set({ region: r[1] }); }}><option value="">選擇位置</option>{PLACES.map(([n]) => <option key={n}>{n}</option>)}</select>
        <button type="button" className="btn sm" disabled={up} onClick={async () => attach((await pickFile('.png,.jpg,.jpeg,.webp'))[0])}>{up && <span className="spin" />}附上截圖</button>{(d.region || d.file) && <button type="button" className="btn sm ghost" onClick={() => set({ region: null, file: '' })}>清除</button>}</div>
      {d.region && <p className="small">已圈選畫面範圍（第 {(t / 1000).toFixed(1)} 秒）</p>}{d.file && <img className="shotpic" src={proofFile(p.folder, d.file)} alt="準備送出的截圖" />}
      <Field label="要改什麼"><textarea rows={3} maxLength={1000} placeholder="例：標題往上移，箭頭加粗" value={d.note} onFocus={stop} onChange={(e) => set({ note: e.target.value })} onPaste={(e) => { const f = [...e.clipboardData.files].find((x) => x.type.startsWith('image/')); if (f) { e.preventDefault(); void attach(f); } }} /></Field>
      {eg.length > 0 && !d.note && <div className="row">{eg.map(([x, k]) => <button type="button" className="btn sm" key={x} onClick={() => set({ note: x, tracks: [k] })}>{x}</button>)}</div>}
      <div className="row between"><span className="small muted">只改 {s.id} 的{d.tracks.map((k) => TRACKS[k]).join('、') || '（還沒勾選軌道）'}</span><button className="btn pri" disabled={!d.tracks.length || !d.note.trim() || !!job || locked || up || unpaid}>產生修改單</button></div>
      {locked && <p className="err">這個分鏡還沒製作完成，請先完成再修改。</p>}
      <SendNote kind="revise" pics={blind ? '專案設定素材不得上傳雲端，因此不會送出畫面與截圖，AI 只看得到文字' : local ? '也會讓 AI 看目前這一格畫面與你附上的截圖' : '也會送出目前這一格畫面與你附上的截圖，不會送出原始素材檔案'} /><KeepAssets />
    </form>
  </>;
}
function Order({ o, s }: { o: ChangeOrder; s: Shot }) {
  const { p, op, reload, tasks, refreshTasks } = useProject(), { attempt, toast } = useApp(), [fit, setFit] = useState<Clip['fit']>(s.media.clip?.fit ?? 'hold'), [busy, setBusy] = useState(false), run = tasks.find((t) => t.orderId === o.id && t.state === 'running'), rest = KINDS.filter((k) => !o.items.some((x) => x.track === k)), later = !!o.set.voice?.redo && s.visualType === 'screen_recording' && o.state === 'draft';
  const accept = async () => { setBusy(true); const r = await attempt(() => api<Project>('POST', `${projectPath(p.folder)}/order`, { id: o.id, ...(later && { fit }) })); if (r) { await refreshTasks(); await reload(); if (r.orders.find((x) => x.id === o.id)?.state === 'applied') toast('已套用，校對狀態回到待審核'); } setBusy(false); };
  if (!o.items.length) return <div className="msg wrap"><strong>這次沒有修改</strong><p>{o.outside}</p></div>;
  const old = !!o.stale && (o.state === 'draft' || o.state === 'accepted');
  return <div className="order"><div className="row between"><strong>修改單　{o.shotId}</strong><span className="small">{run ? '套用中' : old ? '已過期' : { draft: '等你確認', accepted: '還沒完成', applied: '已套用', rejected: '已放棄' }[o.state]}</span></div>
    <p className="wrap">{o.summary}</p>
    {o.items.map((x, i) => <div key={i} className="wrap"><strong>{NAMES[x.track]}：{x.name}</strong><div className="small"><del>{x.before}</del><br /><ins>{x.after}</ins></div></div>)}
    {o.effects.map((x) => <p className="small warn wrap" key={x}>{x}</p>)}{o.outside && <p className="small warn wrap">這次不會處理：{o.outside}</p>}
    <p className="small muted">不會動到{p.shots.length > 1 && `其他 ${p.shots.length - 1} 個分鏡，也不會動到`} {o.shotId} 的{rest.length ? rest.map((k) => TRACKS[k]).join('、') : '旁白文字'}。{o.state === 'draft' && (o.estimateMs ? `預估約 ${Math.round(o.estimateMs / 1000)} 秒。` : '不必重做，立即生效。')}</p>
    {later && !old && <label className="small">人聲長度改變時，錄影怎麼配合<select value={fit} onChange={(e) => setFit(e.target.value as Clip['fit'])}><option value="hold">停在最後一格</option><option value="speed">微調播放速度（最多 10%）</option></select></label>}
    {run && <p className="small row"><span className="spin" />{run.items[0].step || '處理中'}　{Math.round(run.ms / 1000)} 秒</p>}
    {o.error && !run && <p className="small warn wrap" role="alert">沒有完成：{o.error}</p>}
    {old ? <><p className="small warn">提出後 {o.shotId} 又改過，請重新產生修改單。</p>{o.state === 'accepted' && <div className="row"><button className="btn sm" onClick={() => op({ op: 'dropOrder', id: o.id })}>關閉這張修改單</button></div>}</>
      : (o.state === 'draft' || o.state === 'accepted') && !run && <div className="row"><button className="btn pri sm" disabled={busy} onClick={accept}>{busy && <span className="spin" />}{o.state === 'draft' ? '套用' : '繼續'}</button><button className="btn sm" disabled={busy} onClick={() => op({ op: 'dropOrder', id: o.id })}>放棄</button></div>}
    {o.state === 'applied' && <p className="small muted">想還原時，在「軌道」選回舊版本。</p>}</div>;
}

/* ---------- 自動檢查 ---------- */
function Findings({ s, pick, seek, use }: { s: Shot; pick(id: string): void; seek(ms: number): void; use(f: ProofFinding): void }) {
  const { p, op, tasks, startTask } = useProject(), { local, name, unpaid } = useAiFor('look'), [look, setLook] = useState(false), c = p.checks[s.id], busy = tasks.some((t) => t.state === 'running' && t.kind === 'check'), blind = p.keepAssets && !local, others = p.shots.filter((x) => x !== s && open(p, x.id)), all = p.shots.slice(0, 60).map((x) => x.id);
  const wait = busy || (look && !blind && unpaid), go = (ids: string[]) => startTask('check', ids, undefined, look && !blind);
  return <>
    <div className="panel stack sm"><div className="row"><button className="btn pri" disabled={wait} onClick={() => go([s.id])}>{busy && <span className="spin" />}檢查 {s.id}</button><button className="btn" disabled={wait} onClick={() => go(all)}>檢查全部（{all.length}）</button></div>
      <label className="check"><input type="checkbox" checked={look && !blind} disabled={blind} onChange={(e) => setLook(e.target.checked)} />也請 {name} 看畫面</label>
      {blind ? <p className="small muted">專案設定素材不得上傳雲端，因此不能請雲端 AI 看畫面。</p> : look && <SendNote kind="look" pics={local ? '每個分鏡會看 3 格畫面' : '每個分鏡會送出 3 格畫面，不會送出原始素材檔案'} />}<KeepAssets />
      <p className="small muted">只列出問題，不會自動修改。</p></div>
    {!c ? <p className="muted">{s.id} 還沒檢查過。</p> : <div className="stack sm"><p className="small muted">{when(c.at)} 檢查{c.ai && '（AI 已看畫面）'}</p>
      {c.stale && <div className="note small">檢查後內容又有變動，以下結果可能已過期，請重新檢查。</div>}
      {!c.findings.length && !c.stale && <div className="note good">沒有發現問題。仍請自己看過一遍。</div>}
      <ul>{c.findings.map((f) => <li className="li" key={f.id}><div className="grow stack sm"><div className="row"><span className="chip">{CHECKS[f.kind]}</span><span className="small muted">信心{f.sure}</span>{f.at !== null && <button className="btn sm ghost tc" onClick={() => seek(f.at!)}>第 {(f.at / 1000).toFixed(1)} 秒</button>}</div>
        <p className={`wrap ${f.done ? 'muted' : ''}`}>{f.problem}</p><p className="small muted wrap">{f.suggestion}</p><div className="row"><button className="btn sm" onClick={() => use(f)}>帶入修改對話</button><label className="check small"><input type="checkbox" checked={f.done} onChange={(e) => op({ op: 'finding', shotId: s.id, id: f.id, done: e.target.checked })} />已處理</label></div></div></li>)}</ul>
      {c.skipped.length > 0 && <div className="note small"><strong>這次沒有檢查</strong><ul>{c.skipped.map((x) => <li className="wrap" key={x}>{x}</li>)}</ul></div>}</div>}
    {others.length > 0 && <div className="stack sm"><h3>其他分鏡的問題</h3><div className="row">{others.map((x) => <button className="btn sm" key={x.id} onClick={() => pick(x.id)}>{x.id}（{open(p, x.id)}）</button>)}</div></div>}
  </>;
}
