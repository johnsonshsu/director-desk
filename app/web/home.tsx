import { useEffect, useState } from 'react';
import { clock, isCode, PROJECT_TYPES, stepName, STEPS, suggestCode } from '../shared/rules.ts';
import type { Applied, Project, ProjectSummary, ProjectType, TemplateInfo, TemplatePart } from '../shared/types.ts';
import { api, go, link, projectPath, snapFile, useApp, when } from './api.ts';
import { ShotFrame } from './figure.tsx';
import { forgetAudio } from './stage.tsx';
import { ApplyParts, importTemplate, Notes, partsIn, refreshLibrary, TemplateDetail } from './templates.tsx';
import { Dialog, Empty, Field, Head } from './ui.tsx';

export const TYPES = Object.keys(PROJECT_TYPES) as ProjectType[];

export function Home() {
  const { state, setState, attempt, toast } = useApp(), [list, setList] = useState<ProjectSummary[] | null>(null), [q, setQ] = useState(''), [type, setType] = useState(''), [edit, setEdit] = useState<ProjectSummary | 'new' | null>(null), [got, setGot] = useState<TemplateInfo | null>(null), [from, setFrom] = useState(''), [gone, setGone] = useState<ProjectSummary | null>(null), [made, setMade] = useState<Applied | null>(null);
  const load = () => attempt(async () => setList(await api('GET', 'projects')));
  useEffect(() => { void load(); }, []);
  const found = (list ?? []).filter((p) => (!q || `${p.name} ${p.folder}`.toLowerCase().includes(q.trim().toLowerCase())) && (!type || p.type === type));
  return (
    <main id="main" tabIndex={-1} className="home">
      <Head title="影片專案"><button className="btn" onClick={async () => { const t = await importTemplate(attempt); if (t) setGot(t); }}>匯入範本</button><button className="btn pri" onClick={() => { setFrom(''); setEdit('new'); }}>新增專案</button></Head>
      {!!list?.length && <div className="row" style={{ marginBottom: 14 }}>
        <label className="grow"><span className="sr">搜尋專案</span><input type="search" placeholder="搜尋專案名稱" value={q} onChange={(e) => setQ(e.target.value)} /></label>
        <label><span className="sr">專案類型</span><select value={type} onChange={(e) => setType(e.target.value)}><option value="">所有類型</option>{TYPES.map((t) => <option key={t}>{t}</option>)}</select></label>
      </div>}
      {!list ? <p className="row"><span className="spin" />讀取中…</p> : !list.length ? <Empty><p>還沒有專案。新增後會建立一個獨立的資料夾，存放講稿、分鏡與素材。</p><button className="btn pri" onClick={() => setEdit('new')}>新增第一個專案</button></Empty>
        : !found.length ? <Empty><p>找不到符合的專案。</p><button className="btn" onClick={() => { setQ(''); setType(''); }}>清除搜尋條件</button></Empty>
        : <div className="plist">{found.map((p) => p.error ? (
          <article className="proj" key={p.folder}><div className="fr" /><div><strong className="wrap">{p.folder}</strong><p className="err wrap">{p.error}</p></div><div className="row"><button className="btn sm ghost" aria-label={`刪除 ${p.folder}`} onClick={() => setGone(p)}>刪除</button></div></article>
        ) : (
          <article className="proj" key={p.folder}>
            <a href={link(p.folder, 'overview')} aria-label={`開啟 ${p.name}`}><ShotFrame shot={p.first} palette={p.style?.palette} characters={p.characters} src={(f) => snapFile(p.folder, f)} /></a>
            <div><a className="t wrap" href={link(p.folder, 'overview')}>{p.name}</a><div className="small muted">{p.type}・{p.shotCount} 個分鏡・{clock(p.totalMs)}</div></div>
            <div className="hide"><div className="small row between"><span>{p.next ? `下一步：${stepName(p.next)}` : '已完成'}</span><span className="tc">{p.doneSteps}/{STEPS.length}</span></div><div className="bar"><i style={{ width: `${(p.doneSteps / STEPS.length) * 100}%` }} /></div></div>
            <div className="small muted hide">修改於<br /><span className="tc">{when(p.updatedAt)}</span></div>
            <div className="row"><button className="btn sm" onClick={() => setEdit(p)}>修改資料</button><a className="btn sm" href={link(p.folder, p.next ?? 'export')}>繼續</a><button className="btn sm ghost" aria-label={`刪除 ${p.name}`} onClick={() => setGone(p)}>刪除</button></div>
          </article>
        ))}</div>}
      <p className="small muted wrap" style={{ marginTop: 16 }}>專案資料夾：{state.settings.projectsRoot}　<a href="#/settings/general">在設定中更換</a></p>
      {state.rootWarning && <div className="note small">{state.rootWarning}</div>}
      {gone && <Dialog title={`刪除「${gone.name}」？`} submit="移到資源回收筒" danger onClose={() => setGone(null)} onSubmit={async () => { const L = await attempt(() => api<ProjectSummary[]>('DELETE', projectPath(gone.folder))); if (!L) return false; forgetAudio(gone.folder); setList(L); toast(`已刪除「${gone.name}」，可以從資源回收筒還原`); return true; }}>
        <p>整個專案都會移到 Windows 資源回收筒，包含講稿、分鏡、素材、人聲、動畫與輸出的影片。還原後可以繼續使用。</p>
        <p className="small muted wrap">位置：{state.settings.projectsRoot}\{gone.folder}</p>
        <p className="small muted">模型、角色、風格、字體與音效由所有專案共用，不會刪除。專案太大、放不進資源回收筒時，Windows 會先問你要不要永久刪除。</p>
      </Dialog>}
      {got && <Dialog title={`已匯入「${got.name}」`} submit="用這個範本新增專案" onClose={() => setGot(null)} onSubmit={() => { setFrom(got.id); setEdit('new'); }}><TemplateDetail t={got} /><p className="small muted">範本已加入清單，還沒有套用任何內容。之後也能在專案的「範本」頁套用。</p></Dialog>}
      {made && <Dialog title="專案已建立，還有事要處理" submit="前往專案" onClose={() => setMade(null)} onSubmit={() => go(link(made.project.folder, 'overview'))}><Notes L={made.notes} /></Dialog>}
      {edit && <ProjectDialog key={from} from={from} used={(list ?? []).map((p) => p.folder.toLowerCase())} item={edit === 'new' ? null : edit} onClose={() => setEdit(null)} save={async (name, t, code, use) => {
        if (use) { const r = await attempt(() => api<Applied>('POST', `templates/${use.id}/new`, { name, code, parts: use.parts })); if (!r) return false; await refreshLibrary(setState); if (r.notes.length) setMade(r); else go(link(r.project.folder, 'overview')); return true; }
        const p = await attempt(() => edit === 'new' ? api<Project>('POST', 'projects', { name, type: t, code }) : api<Project>('POST', `${projectPath(edit.folder)}/op`, { op: 'meta', name, type: t }));
        if (!p) return false;
        if (edit === 'new') go(link(p.folder, 'overview')); else { toast('已更新'); void load(); }
      }} />}
    </main>
  );
}

function ProjectDialog({ item, from, used, save, onClose }: { item: ProjectSummary | null; from: string; used: string[]; save(name: string, type: ProjectType, code: string, use?: { id: string; parts: TemplatePart[] }): Promise<unknown>; onClose(): void }) {
  const { state, attempt } = useApp(), [list, setList] = useState<TemplateInfo[]>([]), [use, setUse] = useState(from), [parts, setParts] = useState<TemplatePart[]>([]), tpl = list.find((x) => x.id === use);
  useEffect(() => { if (!item) void attempt(async () => { const L = (await api<TemplateInfo[]>('GET', 'templates')).filter((x) => !x.error); setList(L); const t = L.find((x) => x.id === from); if (t) setParts(partsIn(t)); }); }, []);
  const [name, setName] = useState(item?.name ?? ''), [type, setType] = useState((item?.type || TYPES[0]) as ProjectType), t = PROJECT_TYPES[type];
  // 還沒自己輸入代號時，跟著專案名稱裡的英文自動填入
  const [typed, setTyped] = useState<string | null>(null), code = (typed ?? suggestCode(name)).trim(), wrong = !code ? '' : !isCode(code) ? '只能用英文字母、數字與連字號（-），例如 beer-game。' : used.includes(code) ? `專案代號「${code}」已經使用過，請換一個。` : '';
  return (
    <Dialog title={item ? '修改專案資料' : '新增專案'} submit={item ? '儲存' : '建立專案'} onClose={onClose} onSubmit={() => save(name, type, code, tpl && { id: tpl.id, parts })} disabled={!name.trim() || (!item && !!wrong) || (!!use && !parts.length)}>
      <Field label="專案名稱" hint={item ? '只改顯示名稱，資料夾名稱不變。' : undefined}><input type="text" data-focus maxLength={80} value={name} onChange={(e) => setName(e.target.value)} placeholder="例：天空為什麼是藍的" /></Field>
      {!item && <Field label="專案代號（選填）" hint={wrong ? <span className="err" role="alert">{wrong}</span> : <>會用在網址與資料夾名稱，建立後不能更改。{code ? <>網址：<span className="tc">#/p/{code}/</span></> : '沒有填時自動產生 10 個英文字母。'}</>}><input type="text" maxLength={40} autoComplete="off" spellCheck={false} aria-invalid={!!wrong} value={typed ?? suggestCode(name)} onChange={(e) => setTyped(e.target.value.toLowerCase())} placeholder="例：beer-game" /></Field>}
      {!item && <Field label="範本"><select value={use} onChange={(e) => { const t = list.find((x) => x.id === e.target.value); setUse(e.target.value); setParts(t ? partsIn(t) : []); }}><option value="">不使用範本</option><optgroup label="標準範本">{list.filter((x) => x.builtin).map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}</optgroup>{list.some((x) => !x.builtin) && <optgroup label="我的範本">{list.filter((x) => !x.builtin).map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}</optgroup>}</select></Field>}
      {tpl ? <><p className="small muted">影片類型：{tpl.type}</p><ApplyParts t={tpl} parts={parts} set={setParts} /></> : <><fieldset className="stack sm"><legend>影片類型</legend>{TYPES.map((x) => <label className="check" key={x}><input type="radio" name="type" checked={type === x} onChange={() => setType(x)} />{x}</label>)}</fieldset>
      <p className="small muted">{item ? '更換類型不會改動現有的章節與邊界，只影響之後 AI 的建議。' : `建議章節：${t.structure.join(' → ')}。${t.visual}。`}</p></>}
      {!item && <p className="small muted wrap">會存放在：{state.settings.projectsRoot}（可在「設定 → 一般」更換）</p>}
    </Dialog>
  );
}
