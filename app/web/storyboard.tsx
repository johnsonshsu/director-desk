import { useEffect, useState } from 'react';
import { approveBlockers, clock, durationOf, estimateMs, MAX_OVERLAY, charCount, missingFields, numberIssues, seconds, STATUS_NAMES, timeline, VISUAL_NAMES } from '../shared/rules.ts';
import type { LinkCheck, ReviewStatus, Shot, SourceRef, VisualType } from '../shared/types.ts';
import { api, link, snapFile, useApp, useProject, when } from './api.ts';
import { ShotFrame } from './figure.tsx';
import { AskDialog, type AskKind } from './jobs.tsx';
import { Dialog, Empty, Field, Head, Icon, newId, Status } from './ui.tsx';

const KEYS = Object.keys(STATUS_NAMES) as ReviewStatus[];
type Open = { kind: 'edit' | 'sources' | 'reason' | 'delete'; id: string } | null;

export function StoryboardPage({ focus }: { focus?: string }) {
  const { p, op } = useProject(), [tab, setTab] = useState<'all' | ReviewStatus>('all'), [open, setOpen] = useState<Open>(null), [ask, setAsk] = useState<AskKind | null>(null), [drag, setDrag] = useState<string | null>(null), [over, setOver] = useState<string | null>(null);
  const T = timeline(p.shots), L = T.filter((x) => tab === 'all' || x.shot.storyboardStatus === tab), blank = p.shots.filter((s) => missingFields(s).length), cur = p.shots.find((s) => s.id === open?.id), close = () => setOpen(null);
  useEffect(() => { if (focus) document.getElementById(`shot-${focus}`)?.scrollIntoView({ block: 'center' }); }, [focus]);
  const drop = (to: string) => { if (drag && drag !== to) void op({ op: 'moveShot', id: drag, to: p.shots.findIndex((s) => s.id === to) }, '順序已改變，請檢查前後文與轉場'); setDrag(null); setOver(null); };
  return <>
    <Head title="分鏡" desc="每個分鏡都要寫清楚：什麼主體、從哪裡、到哪裡、如何動。">{blank.length > 0 && p.finalized && <button className="btn pri" onClick={() => setAsk({ kind: 'plan', ids: blank.slice(0, 40).map((s) => s.id), title: `AI 設計 ${Math.min(40, blank.length)} 個空白分鏡` })}>AI 補齊空白分鏡</button>}<button className="btn" onClick={() => op({ op: 'addShot' }, '已新增在最後')}>新增分鏡</button></Head>
    {!p.finalized && p.shots.length > 0 && <div className="note bad" style={{ marginBottom: 14 }}>講稿還沒定稿，分鏡還不能審核通過，AI 也還不能設計分鏡。<a href={link(p.folder, 'script')}>前往講稿</a></div>}
    <div className="tabs" role="group" aria-label="分鏡狀態" style={{ marginBottom: 14 }}>{(['all', ...KEYS] as const).map((k) => <button key={k} aria-pressed={tab === k} onClick={() => setTab(k)}>{k === 'all' ? '全部' : STATUS_NAMES[k]} {k === 'all' ? p.shots.length : p.shots.filter((s) => s.storyboardStatus === k).length}</button>)}</div>
    {!L.length ? <Empty><p>{p.shots.length ? '這個狀態目前沒有分鏡。' : '還沒有分鏡。先寫講稿，每一段講稿就是一個分鏡。'}</p>{!p.shots.length && <a className="btn" href={link(p.folder, 'script')}>寫講稿</a>}</Empty>
      : <div className="shots">{L.map(({ shot: s, start, end }) => { const i = p.shots.indexOf(s), chapter = p.chapters.find((c) => c.id === s.chapterId)!, first = tab === 'all' && p.shots[i - 1]?.chapterId !== s.chapterId; return <div key={s.id}>{first && <h2 style={{ padding: '8px 0' }}>{chapter.name}</h2>}
        <article id={`shot-${s.id}`} className={`shot ${drag === s.id ? 'drag' : ''} ${over === s.id && drag !== s.id ? 'over' : ''}`} onDragOver={(e) => { if (drag) { e.preventDefault(); setOver(s.id); } }} onDrop={(e) => { e.preventDefault(); drop(s.id); }}>
          <div className="stack sm" draggable={tab === 'all'} style={{ cursor: tab === 'all' ? 'grab' : undefined }} title={tab === 'all' ? '拖曳可調整順序' : undefined} onDragStart={(e) => { e.dataTransfer.effectAllowed = 'move'; setDrag(s.id); }} onDragEnd={() => { setDrag(null); setOver(null); }}>
            <ShotFrame shot={s} palette={p.snapshot.style?.palette} fonts={p.snapshot.fonts} characters={p.snapshot.characters} src={(f) => snapFile(p.folder, f)} /><div className="row between"><strong className="tc">{s.id}</strong><span className="tc">{clock(start)}–{clock(end)}</span></div><span className="small muted">{VISUAL_NAMES[s.visualType]}・{seconds(durationOf(s))}{s.durationMs === null && (!s.media.voice || s.media.voice.stale) && '（估算）'}</span></div>
          <Spec s={s} onSources={() => setOpen({ kind: 'sources', id: s.id })} onFind={() => setAsk({ kind: 'sources', id: s.id })} />
          <div className="stack sm"><div className="seg" role="group" aria-label={`${s.id} 狀態`}>{KEYS.map((k) => <button key={k} className={`st ${k}`} aria-pressed={s.storyboardStatus === k} onClick={() => (k === 'needs_changes' ? setOpen({ kind: 'reason', id: s.id }) : op({ op: 'status', id: s.id, status: k }))}><Icon name={k} />{STATUS_NAMES[k]}</button>)}</div>
            <div className="row"><button className="btn sm" onClick={() => setOpen({ kind: 'edit', id: s.id })}>修改內容</button><button className="btn sm" disabled={!p.finalized} title={p.finalized ? undefined : '講稿定稿後才能使用'} onClick={() => setAsk({ kind: 'plan', ids: [s.id], title: `AI 設計 ${s.id}` })}>AI 建議</button></div>
            <div className="row"><button className="btn icon" aria-label={`${s.id} 上移`} disabled={!i} onClick={() => op({ op: 'moveShot', id: s.id, to: i - 1 })}><Icon name="up" /></button><button className="btn icon" aria-label={`${s.id} 下移`} disabled={i === p.shots.length - 1} onClick={() => op({ op: 'moveShot', id: s.id, to: i + 1 })}><Icon name="down" /></button><button className="btn sm ghost" onClick={() => setOpen({ kind: 'delete', id: s.id })}>刪除</button></div></div>
        </article></div>; })}</div>}
    {p.finalized && p.shots.length > 0 && p.shots.every((s) => s.storyboardStatus === 'approved') && <div className="note good" style={{ marginTop: 20 }}>分鏡已全部審核，企劃完成。<a href={link(p.folder, 'sample')}>前往樣片</a></div>}
    {ask && <AskDialog ask={ask} onClose={() => setAsk(null)} />}
    {cur && open?.kind === 'edit' && <EditDialog s={cur} onClose={close} />}
    {cur && open?.kind === 'sources' && <SourcesDialog s={cur} onClose={close} />}
    {cur && open?.kind === 'reason' && <ReasonDialog s={cur} onClose={close} />}
    {cur && open?.kind === 'delete' && <Dialog title={`刪除 ${cur.id}？`} submit="刪除" onClose={close} onSubmit={async () => (await op({ op: 'deleteShot', id: cur.id }, `已刪除 ${cur.id}`)) ?? false}><p>內容會備份到專案的 trash 資料夾。編號不會重複使用，其他分鏡的編號不變。</p></Dialog>}
  </>;
}

function Spec({ s, onSources, onFind }: { s: Shot; onSources(): void; onFind(): void }) {
  const { p, op } = useProject(), block = approveBlockers(s), v = (t: string) => t || <span className="err">未填</span>, cast = s.characters.map((c) => `${p.snapshot.characters.find((x) => x.id === c.characterId)?.name ?? '？'}（${c.expression}）`).join('、');
  return (
    <div className="stack sm"><h3 className="wrap">{v(s.summary)}</h3>
      <dl className="spec"><dt>主體</dt><dd>{v(s.motion.subject)}</dd><dt>從哪裡</dt><dd>{v(s.motion.from)}</dd><dt>到哪裡</dt><dd>{v(s.motion.to)}</dd><dt>如何動</dt><dd>{v(s.motion.how)}</dd><dt>旁白</dt><dd>{s.narration || <span className="muted">沒有旁白</span>}</dd>{s.overlayText.length > 0 && <><dt>螢幕文字</dt><dd>{s.overlayText.join('／')}</dd></>}{cast && <><dt>角色</dt><dd>{cast}</dd></>}{(s.sfx || s.music) && <><dt>聲音</dt><dd>{[s.sfx && `音效 ${s.sfx.name}`, s.music && `音樂 ${s.music.name}`].filter(Boolean).join('、')}</dd></>}
        <dt>出處</dt><dd className="srcs">{s.sources.map((x) => <div className="src" key={x.id}><span className="wrap">{x.claim || '（未填說法）'}</span>{x.url && <>　<a className="wrap" href={x.url} target="_blank" rel="noopener noreferrer">{x.quote || '開啟連結'}</a></>}{!x.url && x.quote && <span className="muted">　{x.quote}</span>}
          <div className="row">{x.verifiedByHuman ? <><Status s="approved">已求證</Status><span className="small muted">{x.verifiedBy}・{when(x.checkedAt!).slice(0, 10)}</span><button className="btn sm ghost" onClick={() => op({ op: 'verify', id: s.id, sourceId: x.id, on: false })}>取消</button></> : <><Status s="pending">未求證</Status><button className="btn sm" disabled={!x.claim || !x.quote} title={x.quote ? '請先開啟連結確認原文' : '先填寫原文摘句'} onClick={() => op({ op: 'verify', id: s.id, sourceId: x.id, on: true })}>標示已求證</button></>}</div></div>)}
          <div className="row"><button className="btn sm ghost" style={{ paddingLeft: 0 }} onClick={onSources}>{s.sources.length ? '編輯出處' : '新增出處'}</button><button className="btn sm ghost" onClick={onFind}>AI 找出處</button></div></dd></dl>
      {s.storyboardStatus === 'needs_changes' && <div className="note bad">待修改原因：{s.reason}</div>}
      {block.length > 0 && <p className="st needs_changes" style={{ whiteSpace: 'normal', alignItems: 'flex-start' }}><Icon name="needs_changes" /><span>{block.join('；')}</span></p>}</div>
  );
}

function ReasonDialog({ s, onClose }: { s: Shot; onClose(): void }) {
  const { op } = useProject(), [t, setT] = useState(s.reason);
  return <Dialog title={`${s.id} 需要修改什麼？`} submit="標示待修改" disabled={!t.trim()} onClose={onClose} onSubmit={async () => (await op({ op: 'status', id: s.id, status: 'needs_changes', reason: t })) ?? false}><Field label="原因" hint="請 AI 重新設計這個分鏡時，會依這段原因修改。"><textarea rows={3} data-focus maxLength={500} value={t} onChange={(e) => setT(e.target.value)} /></Field></Dialog>;
}

function EditDialog({ s, onClose }: { s: Shot; onClose(): void }) {
  const { state, toast } = useApp(), { p, op } = useProject(), [d, setD] = useState(() => ({ visualType: s.visualType, summary: s.summary, motion: s.motion, overlay: s.overlayText.join('\n'), characters: s.characters, seconds: s.durationMs === null ? '' : String(s.durationMs / 1000), sfx: s.sfx, music: s.music }));
  const set = (v: Partial<typeof d>) => setD({ ...d, ...v }), long = d.overlay.split('\n').filter((x) => charCount(x) > MAX_OVERLAY), est = estimateMs(s.narration) / 1000, tight = d.seconds !== '' && Number(d.seconds) < est;
  const audio = (k: 'sfx' | 'music', t: string) => <Field label={t}><select value={d[k]?.id ?? ''} onChange={(e) => { const a = state.library.audio.find((x) => x.id === e.target.value); set({ [k]: a ? { id: a.id, name: a.name } : null }); }}><option value="">（無）</option>{d[k] && !state.library.audio.some((x) => x.id === d[k]!.id) && <option value={d[k]!.id}>{d[k]!.name}（已不在素材庫）</option>}{state.library.audio.filter((x) => x.kind === k).map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}</select></Field>;
  return (
    <Dialog wide title={`修改 ${s.id}`} submit="儲存" onClose={onClose} onSubmit={async () => { const n = await op({ op: 'shot', id: s.id, patch: { visualType: d.visualType, summary: d.summary, motion: d.motion, overlayText: d.overlay.split('\n'), characters: d.characters, durationMs: d.seconds === '' ? null : Math.round(Number(d.seconds) * 1000), sfx: d.sfx, music: d.music } }); if (!n) return false; toast(s.storyboardStatus === 'approved' && n.shots.find((x) => x.id === s.id)?.storyboardStatus !== 'approved' ? `已儲存，${s.id} 內容有改動，退回待審核` : '已儲存'); }}>
      <p className="small muted">旁白：{s.narration || '沒有旁白'}　<span className="muted">（要改旁白請到「講稿」）</span></p>
      <div className="cols c2"><Field label="畫面類型"><select value={d.visualType} onChange={(e) => set({ visualType: e.target.value as VisualType })}>{Object.entries(VISUAL_NAMES).map(([k, t]) => <option key={k} value={k}>{t}</option>)}</select></Field><Field label="長度（秒）" hint={tight ? <span className="err">旁白約需 {est} 秒</span> : `留空表示依人聲長度，還沒有人聲時依旁白估算，目前約 ${est} 秒`}><input type="number" min={1} max={120} step={0.5} value={d.seconds} onChange={(e) => set({ seconds: e.target.value })} /></Field></div>
      <Field label="畫面主要內容（必填）"><input type="text" data-focus placeholder="一句話說明看到什麼" value={d.summary} onChange={(e) => set({ summary: e.target.value })} /></Field>
      <div className="cols c3">{([['subject', '主體（必填）', '什麼東西在動'], ['from', '從哪裡（必填）', '起始位置或狀態'], ['to', '到哪裡（必填）', '結束位置或狀態']] as const).map(([k, t, h]) => <Field key={k} label={t}><textarea rows={2} placeholder={h} value={d.motion[k]} onChange={(e) => set({ motion: { ...d.motion, [k]: e.target.value } })} /></Field>)}</div>
      <Field label="如何動（必填）"><textarea rows={2} placeholder="動作方式、速度、先後順序、鏡頭" value={d.motion.how} onChange={(e) => set({ motion: { ...d.motion, how: e.target.value } })} /></Field>
      <Field label="螢幕文字（一行一則）" hint={long.length ? <span className="err">超過 {MAX_OVERLAY} 字：{long[0]}</span> : '只放關鍵詞或數字。數字同樣需要出處。'}><textarea rows={2} value={d.overlay} onChange={(e) => set({ overlay: e.target.value })} /></Field>
      {p.snapshot.characters.length > 0 && <fieldset><legend>角色與表情</legend><div className="row" style={{ gap: 20 }}>{p.snapshot.characters.map((c) => { const on = d.characters.find((x) => x.characterId === c.id); return <span className="row" key={c.id}><label className="check"><input type="checkbox" checked={!!on} onChange={() => set({ characters: on ? d.characters.filter((x) => x !== on) : [...d.characters, { characterId: c.id, expression: c.expressions[0].name }] })} />{c.name}</label>{on && <select style={{ width: 'auto' }} aria-label={`${c.name}的表情`} value={on.expression} onChange={(e) => set({ characters: d.characters.map((x) => (x === on ? { ...x, expression: e.target.value } : x)) })}>{c.expressions.map((x) => <option key={x.name}>{x.name}</option>)}</select>}</span>; })}</div></fieldset>}
      <div className="cols c2">{audio('sfx', '音效')}{audio('music', '音樂')}</div>
    </Dialog>
  );
}

function SourcesDialog({ s, onClose }: { s: Shot; onClose(): void }) {
  const { attempt } = useApp(), { op } = useProject(), blank = (claim = ''): SourceRef => ({ id: newId(), claim, url: '', quote: '', calc: '', verifiedByHuman: false }), need = numberIssues(s).filter((x) => x.kind === 'none');
  const [L, setL] = useState<SourceRef[]>(() => (s.sources.length ? s.sources : need.length ? need.map((x) => blank(x.n)) : [blank()])), [links, setLinks] = useState<Record<string, LinkCheck | 'busy'>>({});
  const set = (i: number, v: Partial<SourceRef>) => setL(L.map((x, k) => (k === i ? { ...x, ...v } : x)));
  const check = async (x: SourceRef) => { setLinks((l) => ({ ...l, [x.id]: 'busy' })); const r = await attempt(() => api<LinkCheck>('POST', 'link', { url: x.url, quote: x.quote })); setLinks((l) => { const n = { ...l }; if (r) n[x.id] = r; else delete n[x.id]; return n; }); };
  return (
    <Dialog wide title={`${s.id} 的出處`} submit="儲存" onClose={onClose} onSubmit={async () => (await op({ op: 'sources', id: s.id, sources: L.filter((x) => x.claim.trim() || x.url.trim() || x.quote.trim()) }, '已儲存出處')) ?? false}>
      <p className="small muted">旁白與螢幕文字裡的每個數字，都要出現在「說法」以及「原文摘句」或「換算」中。改過的出處需要重新求證。</p>
      {L.map((x, i) => { const r = links[x.id]; return <section className="srcbox" key={x.id}>
        <Field label="說法"><input type="text" placeholder="例：傍晚陽光的路徑約為正午的 38 倍" value={x.claim} onChange={(e) => set(i, { claim: e.target.value })} /></Field>
        <Field label="出處連結"><input type="url" style={{ width: '100%', minHeight: 36, padding: '6px 10px', background: 'var(--bg)', border: '1px solid var(--line-strong)', borderRadius: 'var(--r)' }} placeholder="https://" value={x.url} onChange={(e) => set(i, { url: e.target.value })} /></Field>
        <Field label="原文摘句"><textarea rows={2} placeholder="從網頁逐字複製" value={x.quote} onChange={(e) => set(i, { quote: e.target.value })} /></Field>
        <Field label="換算（原文數字需要換算時才填）"><input type="text" placeholder="例：(700 ÷ 450)⁴ ≈ 5.86，取 5.9" value={x.calc} onChange={(e) => set(i, { calc: e.target.value })} /></Field>
        <div className="row"><button type="button" className="btn sm" disabled={!/^https?:\/\/./.test(x.url) || r === 'busy'} onClick={() => check(x)}>{r === 'busy' && <span className="spin" />}檢查連結與原文</button><button type="button" className="btn sm ghost" onClick={() => setL(L.filter((_, k) => k !== i))}>移除</button>{r && r !== 'busy' && <span className={`st ${r.ok && r.quoteFound !== false ? 'approved' : 'needs_changes'}`} role="status" style={{ whiteSpace: 'normal' }}>{r.status}</span>}</div></section>; })}
      <button type="button" className="btn sm" style={{ justifySelf: 'start' }} onClick={() => setL([...L, blank()])}>新增一筆</button>
    </Dialog>
  );
}
