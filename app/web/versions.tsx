// 專案版本：建立、比較、還原
import { useCallback, useEffect, useState } from 'react';
import { clock } from '../shared/rules.ts';
import type { DiffItem, Project, VersionDiff, VersionInfo } from '../shared/types.ts';
import { api, projectPath, useApp, useProject, when } from './api.ts';
import { Dialog, Empty, Field, Head } from './ui.tsx';

const Rows = ({ L, a, b }: { L: DiffItem[]; a: string; b: string }) => <table className="cmp"><thead><tr><th>項目</th><th>{a}</th><th>{b}</th></tr></thead><tbody>{L.map((x) => <tr key={x.name}><td>{x.name}</td><td className="was muted" data-t={a}>{x.before}</td><td className="was" data-t={b}>{x.after}</td></tr>)}</tbody></table>;
const SHOT = { added: '新增', removed: '移除', changed: '修改' };

export function DiffView({ d, a, b }: { d: VersionDiff; a: string; b: string }) {
  if (!d.project.length && !d.shots.length) return <p>兩邊的內容相同。</p>;
  return <div className="stack lg">
    {d.project.length > 0 && <section className="stack sm"><h3>專案設定</h3><Rows L={d.project} a={a} b={b} /></section>}
    {d.shots.length > 0 && <section className="stack"><h3>分鏡（{(['changed', 'added', 'removed'] as const).flatMap((k) => { const n = d.shots.filter((s) => s.state === k).length; return n ? [`${SHOT[k]} ${n}`] : []; }).join('、')}{d.same ? `、相同 ${d.same}` : ''}）</h3>
      {d.shots.map((s) => <div className="stack sm" key={s.id}><div className="row" style={{ flexWrap: 'nowrap', alignItems: 'baseline' }}><strong className="tc">{s.id}</strong><span className="chip">{SHOT[s.state]}</span><span className="small muted wrap">{s.title}</span></div>{s.items.length > 0 && <Rows L={s.items} a={a} b={b} />}</div>)}</section>}
  </div>;
}

export function VersionsPage() {
  const { attempt, toast } = useApp(), { p, reload } = useProject(), [list, setList] = useState<VersionInfo[] | null>(null), [make, setMake] = useState(false), [name, setName] = useState(''), [note, setNote] = useState(''), [cmp, setCmp] = useState<string | null>(null), [back, setBack] = useState<VersionInfo | null>(null);
  const load = useCallback(async () => { const L = await attempt(() => api<VersionInfo[]>('GET', `${projectPath(p.folder)}/versions`)); if (L) setList(L); }, [attempt, p.folder]);
  useEffect(() => { void load(); }, [load, p.updatedAt]);
  const add = <button className="btn pri" onClick={() => { setName(''); setNote(''); setMake(true); }}>建立版本</button>;
  return <>
    <Head title="專案版本" desc="大改之前先存一版。還原前會自動先存一版，不會遺失目前的內容。">{add}</Head>
    {!list ? <p className="row"><span className="spin" />讀取中…</p> : !list.length ? <Empty><p>還沒有版本。大改之前，先建立一個。</p></Empty> : <div className="stack">{list.map((v) => <article className="panel row between" key={v.id}>
      <div className="grow stack sm" style={{ minWidth: 240 }}><div className="row"><h2 className="wrap">{v.name}</h2>{v.auto && <span className="chip">自動儲存</span>}{v.same && <span className="chip">和目前相同</span>}</div>{v.error ? <p className="err">{v.error}</p> : <>{v.note && <p className="wrap">{v.note}</p>}<p className="small muted">{when(v.at)}・{v.shots} 個分鏡・{clock(v.ms)}・已審核 {v.approved}・已校對 {v.proofed}</p></>}</div>
      {!v.error && <div className="row"><button className="btn" onClick={() => setCmp(v.id)}>比較</button><button className="btn" disabled={v.same} onClick={() => setBack(v)}>還原</button></div>}</article>)}
      <p className="small muted">版本只記錄設定與檔案參照，不會複製人聲、素材與影片檔。素材檔與已輸出的影片不隨還原變動。</p></div>}
    {make && <Dialog title="建立版本" submit="建立" disabled={!name.trim()} onClose={() => setMake(false)} onSubmit={async () => { const L = await attempt(() => api<VersionInfo[]>('POST', `${projectPath(p.folder)}/version`, { name, note })); if (!L) return false; setList(L); toast(`已建立「${name.trim()}」`); }}>
      <Field label="版本名稱"><input type="text" data-focus maxLength={120} value={name} onChange={(e) => setName(e.target.value)} placeholder="例：送審前" /></Field><Field label="說明（可不填）"><textarea rows={3} maxLength={1000} value={note} onChange={(e) => setNote(e.target.value)} placeholder="這一版做到哪裡、接下來要改什麼" /></Field></Dialog>}
    {cmp && list && <Compare from={cmp} list={list} onClose={() => setCmp(null)} />}
    {back && <Restore v={back} onClose={() => setBack(null)} onDone={async () => { await reload(); await load(); toast(`已還原到「${back.name}」`); }} />}
  </>;
}

function useDiff(from: string, to: string) {
  const { attempt } = useApp(), { p } = useProject(), [d, setD] = useState<VersionDiff | null>(null);
  useEffect(() => { let on = true; setD(null); void attempt(() => api<VersionDiff>('GET', `${projectPath(p.folder)}/compare/${from}/${to}`)).then((x) => { if (on && x) setD(x); }); return () => { on = false; }; }, [from, to, p.folder, attempt]);
  return d;
}
function Compare({ from, list, onClose }: { from: string; list: VersionInfo[]; onClose(): void }) {
  const [a, setA] = useState(from), [b, setB] = useState('now'), d = useDiff(a, b), all = [{ id: 'now', name: '目前內容' }, ...list.filter((v) => !v.error).map((v) => ({ id: v.id, name: `${v.name}（${when(v.at)}）` }))], pick = (label: string, v: string, set: (x: string) => void) => <Field label={label}><select value={v} onChange={(e) => set(e.target.value)}>{all.map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}</select></Field>;
  return <Dialog wide title="比較版本" onClose={onClose}><div className="cols c2">{pick('從', a, setA)}{pick('到', b, setB)}</div>{d ? <DiffView d={d} a="從" b="到" /> : <p className="row"><span className="spin" />比較中…</p>}</Dialog>;
}
function Restore({ v, onClose, onDone }: { v: VersionInfo; onClose(): void; onDone(): Promise<void> }) {
  const { attempt } = useApp(), { p } = useProject(), d = useDiff('now', v.id);
  return <Dialog wide title={`還原到「${v.name}」`} submit="還原" disabled={!d} onClose={onClose} onSubmit={async () => { const r = await attempt(() => api<Project>('POST', `${projectPath(p.folder)}/restore`, { id: v.id })); if (!r) return false; await onDone(); }}>
    <p>專案設定、講稿、分鏡與採用的軌道版本會回到 {when(v.at)} 的狀態。目前的內容會先自動存成一版。</p>{d ? <DiffView d={d} a="目前" b="還原後" /> : <p className="row"><span className="spin" />比較中…</p>}</Dialog>;
}
