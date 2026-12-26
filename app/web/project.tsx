import { useCallback, useEffect, useRef, useState } from 'react';
import { clock, nextStep, sampleGate, stepDone, stepName, STEPS, totalMs } from '../shared/rules.ts';
import type { AppState, Bounds, Job, JobInput, MediaTask, Op, Project, StepKey, TaskKind } from '../shared/types.ts';
import { castDiff, castKind, redoCount, voicesOf } from '../shared/voices.ts';
import { api, link, ProjectCtx, projectPath, libFile, snapFile, useApp, useProject, when } from './api.ts';
import { fontAvailable, fontStack, Portrait, ShotFrame, StyleSample } from './figure.tsx';
import { JobBar } from './jobs.tsx';
import { SamplePage } from './sample.tsx';
import { CastVoice } from './settings.tsx';
import { ScriptPage } from './script.tsx';
import { ChaptersPage } from './chapters.tsx';
import { ExportPage } from './output.tsx';
import { SoundPage } from './audio.tsx';
import { KeepAssets, ProofPage } from './proof.tsx';
import { StoryboardPage } from './storyboard.tsx';
import { TemplatesPage } from './templates.tsx';
import { VersionsPage } from './versions.tsx';
import { Dialog, Empty, Field, Head, pickFile, Status } from './ui.tsx';

const VIEWS: Record<string, (x: { focus?: string }) => React.ReactNode> = { overview: Overview, characters: PickCharacters, style: PickStyle, fonts: PickFonts, script: ScriptPage, storyboard: StoryboardPage, sample: SamplePage, sound: SoundPage, export: ExportPage, chapters: ChaptersPage, proof: ProofPage, assets: Assets, templates: TemplatesPage, versions: VersionsPage, handoff: HandoffPage };

export function ProjectPage({ folder, page, focus }: { folder: string; page: string; focus?: string }) {
  const { attempt, toast } = useApp(), [p, setP] = useState<Project | null>(null), [jobs, setJobs] = useState<Job[]>([]), [error, setError] = useState(''), queue = useRef<Promise<unknown>>(Promise.resolve());
  const reload = useCallback(async () => { try { setP(await api('GET', projectPath(folder))); } catch (e) { setError((e as Error).message); } }, [folder]);
  useEffect(() => { void reload(); }, [reload]);
  // 修改依序送出，避免較早的回應蓋掉較新的內容
  const op = useCallback((o: Op, done?: string) => {
    const r = queue.current.then(() => attempt(async () => { const n = await api<Project>('POST', `${projectPath(folder)}/op`, o); setP(n); toast(done ?? ''); return n; }));
    queue.current = r; return r;
  }, [folder, attempt, toast]);
  const startJob = useCallback(async (i: JobInput) => { await queue.current; const j = await attempt(() => api<Job>('POST', `${projectPath(folder)}/job`, i)); if (j) setJobs((l) => [...l, j]); return !!j; }, [folder, attempt]);
  const running = jobs.some((j) => j.state === 'running');
  useEffect(() => {
    if (!running) return;
    const t = setInterval(async () => {
      const got = await Promise.all(jobs.filter((j) => j.state === 'running').map((j) => api<Job>('GET', `jobs/${j.id}`).catch((e): Job => ({ ...j, state: 'error', error: e.message }))));
      setJobs((l) => l.map((j) => got.find((x) => x.id === j.id) ?? j).filter((j) => j.state !== 'cancelled'));
      // 修改單已存在專案裡，直接到校對台確認
      for (const j of got) if (j.state === 'done' && j.result?.kind === 'revise') { const { order } = j.result; await reload(); setJobs((l) => l.filter((x) => x.id !== j.id)); toast(order.items.length ? `${order.shotId} 的修改單好了，請到校對台確認` : `${order.shotId} 這次沒有可套用的修改，請看校對台的說明`); }
      for (const j of got) if (j.state === 'done' && j.result?.kind === 'check') { await reload(); setJobs((l) => l.filter((x) => x.id !== j.id)); toast(j.result.findings.length ? `AI 檢查完成，找到 ${j.result.findings.length} 個問題` : 'AI 檢查完成，沒有發現問題'); }
      // 音效已經直接加進影片，到「配樂與音效」調整
      for (const j of got) if (j.state === 'done' && j.result?.kind === 'sfx') { const n = j.result.shots.reduce((a, x) => a + x.cues.length, 0); await reload(); setJobs((l) => l.filter((x) => x.id !== j.id)); toast(n ? `AI 加入了 ${n} 個音效，可以在「配樂與音效」試聽與調整` : 'AI 看過後，認為這些分鏡不需要音效'); }
    }, 1000);
    return () => clearInterval(t);
  }, [running, jobs, reload, toast]);

  // 人聲與動畫：每完成一個分鏡就更新專案內容
  const [tasks, setTasks] = useState<MediaTask[]>([]), finished = useRef(0), making = tasks.some((t) => t.state === 'running');
  const refreshTasks = useCallback(async () => {
    const l = await api<MediaTask[]>('GET', `${projectPath(folder)}/media`).catch(() => null); if (!l) return;
    const n = l.reduce((a, t) => a + t.items.filter((i) => i.state === 'done' || i.step === '等待對齊').length + (t.state === 'running' ? 0 : 1), 0);
    setTasks(l); if (n !== finished.current) { finished.current = n; await reload(); }
  }, [folder, reload]);
  useEffect(() => { void refreshTasks(); }, [refreshTasks]);
  useEffect(() => { if (!making) return; const t = setInterval(() => void refreshTasks(), 1000); return () => clearInterval(t); }, [making, refreshTasks]);
  const startTask = useCallback(async (kind: TaskKind, ids: string[], note?: string, look?: boolean) => { await queue.current; const t = await attempt(() => api<MediaTask>('POST', `${projectPath(folder)}/media`, { kind, ids, note, look })); if (t) await refreshTasks(); return !!t; }, [folder, attempt, refreshTasks]);

  const startAuto = useCallback(async (ids: string[], redo: boolean) => { await queue.current; const t = await attempt(() => api<MediaTask>('POST', `${projectPath(folder)}/auto`, { ids, redo })); if (t) await refreshTasks(); return !!t; }, [folder, attempt, refreshTasks]);
  // 開啟專案或剛裝好語音辨識時，自動補做還沒對齊的人聲
  const { state: { models }, setState } = useApp(), asr = models.models.some((m) => m.kind === 'asr' && m.ready);
  useEffect(() => { let on = true; void api<AppState>('POST', `${projectPath(folder)}/tidy`).then((s) => { if (on) { setState(s); void refreshTasks(); } }, () => {}); return () => { on = false; }; }, [folder, asr, setState, refreshTasks]);

  if (!p) return <main id="main" className="home">{error ? <Empty><p>{error}</p><a className="btn" href="#/">回到專案列表</a></Empty> : <p className="row"><span className="spin" />讀取中…</p>}</main>;
  const View = VIEWS[page] ?? Overview, cur = VIEWS[page] ? page : 'overview';
  const item = (k: string, t: string, mark: React.ReactNode, done = false) => <a key={k} href={link(folder, k)} aria-current={cur === k ? 'page' : undefined}><span className={`mk ${done ? 'done' : ''}`} aria-hidden="true">{mark}</span>{t}{done && <span className="sr">（完成）</span>}</a>;
  return (
    <ProjectCtx value={{ p, op, reload, jobs, startJob, tasks, startTask, startAuto, refreshTasks, dropJob: (id) => setJobs((l) => l.filter((j) => j.id !== id)) }}>
      <div className="shell">
        <aside className="side"><div className="pname"><strong className="wrap">{p.name}</strong><div className="small muted">{p.type}</div></div>
          <nav aria-label="專案步驟">{item('overview', '總覽', '·')}
            {STEPS.map((s, i) => { const d = stepDone(p, s.key); return <div key={s.key}>{s.group !== STEPS[i - 1]?.group && <div className="grp">{s.group}</div>}{item(s.key, s.name, d ? '✓' : i + 1, d)}</div>; })}
            <div className="grp">專案工具</div>{item('assets', '素材與檔案', '·')}{item('templates', '範本', '·')}{item('versions', '專案版本', '·')}{item('handoff', '接手文件', '·')}
          </nav></aside>
        <main id="main" tabIndex={-1}><JobBar />{p.outdated.length > 0 && <Outdated />}<View key={page} focus={focus} /></main>
      </div>
    </ProjectCtx>
  );
}

function Outdated() {
  const { p, op } = useProject();
  return <div className="note row between" style={{ marginBottom: 14 }}><span className="small">全域設定裡的{p.outdated.join('、')}已修改。這個專案仍使用原本的版本。</span><button className="btn sm" onClick={() => op({ op: 'refreshSnapshot' }, '已套用最新設定')}>套用最新設定</button></div>;
}
export const NextButton = ({ to }: { to: StepKey }) => { const { p } = useProject(); return <div className="row" style={{ justifyContent: 'flex-end', marginTop: 24 }}><a className="btn" href={link(p.folder, to)}>下一步：{stepName(to)}</a></div>; };

/* ---------- 總覽 ---------- */
const BOUNDS: [keyof Bounds, string, string][] = [['never', '不可跨過', '每次請 AI 工作時都會附上。定稿講稿由程式鎖定，AI 不能更動；AI 自行加入的數字也會被退回。'], ['free', 'AI 可自由發揮', '在這些範圍內，AI 可以自己決定。'], ['rules', '已確認規則', '製作中確認過的事，會寫入接手文件。']];
function Overview() {
  const { p, op } = useProject(), next = nextStep(p), [add, setAdd] = useState<keyof Bounds | null>(null), [text, setText] = useState(''), gate = sampleGate(p), src = (f: string) => snapFile(p.folder, f);
  return <>
    <Head title={p.name} desc={`${p.type}・${p.shots.length} 個分鏡・全長 ${clock(totalMs(p.shots))}`}><SaveHandoff /></Head>
    <div className="stack lg">
      <section className="panel row between"><div className="grow stack sm"><h2>{p.handoff ? <>上次進度　<span className="tc muted">{when(p.handoff.at)}</span></> : '從這裡開始'}</h2><p style={{ whiteSpace: 'pre-line' }}>{p.handoff?.next || (next ? `下一步是「${stepName(next)}」。` : '定版已完成。')}</p></div>
        {next && <a className="btn pri" href={link(p.folder, next)}>{p.handoff ? '從這裡繼續' : '開始'}：{stepName(next)}</a>}</section>
      {!next && <div className="note good">每個分鏡都通過校對，定版也已導出。<a href={link(p.folder, 'proof')}>查看定版</a></div>}
      <section className="stack"><div className="row between"><h2>分鏡進度</h2><div className="row" style={{ gap: 16 }}>{(['approved', 'needs_changes', 'pending'] as const).map((s) => <Status key={s} s={s}>{{ approved: '已審核', needs_changes: '待修改', pending: '待審核' }[s]} {p.shots.filter((x) => x.storyboardStatus === s).length}</Status>)}</div></div>
        {p.shots.length ? <div className="strip">{p.shots.map((s) => <a key={s.id} className={s.storyboardStatus} href={`${link(p.folder, 'storyboard')}/${s.id}`} style={{ '--d': 1 } as React.CSSProperties}><ShotFrame shot={s} palette={p.snapshot.style?.palette} fonts={p.snapshot.fonts} characters={p.snapshot.characters} src={src} /><span className="row between"><span className="tc">{s.id}</span><Status s={s.storyboardStatus}><span className="sr">{s.storyboardStatus}</span></Status></span></a>)}</div>
          : <Empty><p>還沒有分鏡。先寫講稿，每一段講稿就是一個分鏡。</p><a className="btn" href={link(p.folder, 'script')}>寫講稿</a></Empty>}
        {p.shots.length > 0 && gate.length > 0 && <div className="note stack sm"><strong>進入樣片前還需要</strong><ul>{gate.map((g) => <li key={g.text}>{g.text}　<a href={link(p.folder, g.step)}>前往{stepName(g.step)}</a></li>)}</ul></div>}</section>
      <div className="cols c3">{BOUNDS.map(([k, t, d]) => <section className="panel stack sm" key={k}><h2>{t}</h2><p className="small muted">{d}</p><ul>{p.bounds[k].map((x) => <li className="li" key={x}><span className="wrap">{x}</span><button className="btn sm ghost" aria-label={`移除：${x}`} onClick={() => op({ op: 'bounds', key: k, items: p.bounds[k].filter((y) => y !== x) })}>移除</button></li>)}{!p.bounds[k].length && <li className="li muted">尚未設定</li>}</ul><button className="btn sm" style={{ justifySelf: 'start' }} onClick={() => { setText(''); setAdd(k); }}>新增一條</button></section>)}</div>
    </div>
    {add && <Dialog title={`新增：${BOUNDS.find(([k]) => k === add)![1]}`} submit="新增" disabled={!text.trim()} onClose={() => setAdd(null)} onSubmit={async () => (await op({ op: 'bounds', key: add, items: [...p.bounds[add], text] })) ?? false}><Field label="規則"><input type="text" data-focus maxLength={200} value={text} onChange={(e) => setText(e.target.value)} /></Field></Dialog>}
  </>;
}

/* ---------- 準備：角色、風格、字體 ---------- */
const KINDS = [['畫風', '扁平插畫', '立體質感，或你自己上傳的圖'], ['換表情、唸旁白', '可以', '可以'], ['眨眼、跟著旁白動嘴', '可以', '內建的 3D 角色可以；自己上傳的要先在「管理角色」補上閉眼與嘴型的圖'], ['手勢（指向、攤手、揮手等）', '可以', '內建的 3D 角色可以；自己上傳的改用「姿勢」，在「管理角色」加上不同姿勢的圖'], ['全身人物', '不行，只有半身', '可以，用自己的全身圖，會放大並站在字幕上方'], ['更換髮型、服裝、顏色', '可以，在「管理角色」修改', '不行，要換圖片'], ['適合', '角色常出場、需要講解互動', '重視立體質感、不需要更換造型']];
function PickCharacters() {
  const { state } = useApp(), { p, op } = useProject(), ids = p.snapshot.characters.map((c) => c.id), voices = voicesOf(state.models.speakers, state.cloud.voices);
  return <>
    <Head title="選取角色" desc="選擇這支影片會出場的角色。選用後會複製一份到專案，之後修改全域設定時，由你決定要不要更新。角色說話的分鏡，會用角色指定的聲音唸旁白。"><button className="btn" aria-pressed={p.noCharacters} onClick={() => op({ op: 'pickCharacters', ids: [], none: !p.noCharacters })}>這支影片不使用角色</button><a className="btn" href="#/settings/characters">管理角色</a></Head>
    <section className="panel stack sm" style={{ marginBottom: 20 }}><h2>2D 和 3D 角色有什麼不同？</h2><p className="small muted">最大的差別是能不能更換造型。每張角色卡片都有標示類型。</p>
      <table><thead><tr><th scope="col">比較</th><th scope="col">2D 動畫角色</th><th scope="col">3D 與圖片角色</th></tr></thead><tbody>{KINDS.map(([k, a, b]) => <tr key={k}><th scope="row">{k}</th><td>{a}</td><td>{b}</td></tr>)}</tbody></table>
      <p className="small muted">兩種可以一起選，但畫風不同，同一支影片建議只用一種。</p></section>
    <div className="cols c3">{state.library.characters.map((c) => { const on = ids.includes(c.id), view = p.snapshot.characters.find((x) => x.id === c.id) ?? c, diff = on ? castDiff(view, c, voices) : [], redo = on ? redoCount(p, c.id, c.voice) : 0; return <div key={c.id} className="stack sm"><button className="card" aria-pressed={on} onClick={() => op({ op: 'pickCharacters', ids: on ? ids.filter((x) => x !== c.id) : [...ids, c.id], none: false })}><div className="row" style={{ flexWrap: 'nowrap' }}>{(view.poses?.length || view.body === 'full' ? [...view.expressions, ...(view.poses ?? [])].filter((e) => e.image) : view.expressions).slice(0, 3).map((e) => <Portrait key={e.name} c={view} expr={e} src={on ? (f) => snapFile(p.folder, f) : libFile} />)}</div><strong>{view.name}　<span className="muted">{view.role}</span></strong><span className="small"><strong>{castKind(view).name}</strong>：{castKind(view).can}</span><span className="small muted">{view.desc}</span><CastVoice c={view} voices={voices} /><span className="small">{on ? '已選取' : '點一下選取'}</span></button>
      {diff.length > 0 && <div className="note row between"><span className="small">全域設定已改為：{diff.join('、')}。{redo > 0 && `更新後有 ${redo} 段人聲要重做。`}</span><button className="btn sm" onClick={() => op({ op: 'refreshSnapshot', character: c.id }, `已更新「${c.name}」`)}>更新這個角色</button></div>}</div>; })}</div>
    {ids.length > 0 && <p className="small muted" style={{ marginTop: 14 }}>沒有角色出場的分鏡，由第一個選取的角色「{p.snapshot.characters[0].name}」旁白。想換人時，先取消選取，再把要旁白的角色排第一個選。</p>}
    <NextButton to="style" />
  </>;
}
function PickStyle() {
  const { state } = useApp(), { p, op } = useProject(), cur = p.snapshot.style, who = p.snapshot.characters[0];
  return <>
    <Head title="選取風格" desc="整支影片的顏色與畫風。"><a className="btn" href="#/settings/styles">管理風格</a></Head>
    <div className="cols c3">{state.library.styles.map((s) => { const v = cur?.id === s.id ? cur : s; return <button key={s.id} className="card" aria-pressed={cur?.id === s.id} onClick={() => op({ op: 'pickStyle', id: s.id })}><StyleSample palette={v.palette} character={who} src={(f) => snapFile(p.folder, f)} /><div className="sw">{Object.values(v.palette).map((c, i) => <i key={i} style={{ background: c }} />)}</div><strong>{v.name}</strong><span className="small muted">適合{v.use}・{v.look}</span><span className="small">{cur?.id === s.id ? '已選取' : '點一下選取'}</span></button>; })}</div>
    <NextButton to="fonts" />
  </>;
}
function PickFonts() {
  const { state } = useApp(), { p, op } = useProject(), f = p.snapshot.fonts, P = p.snapshot.style?.palette, [v, setV] = useState({ title: f?.title.id ?? '', body: f?.body.id ?? '', number: f?.number.id ?? '' });
  const font = (id: string) => state.library.fonts.find((x) => x.id === id), miss = [...new Set(Object.values(v))].map(font).filter((x) => x && !x.file && !fontAvailable(x.family)), same = f && f.title.id === v.title && f.body.id === v.body && f.number.id === v.number;
  return <>
    <Head title="選取字體" desc="標題、內文與數字可以分開指定。"><a className="btn" href="#/settings/fonts">管理字體</a></Head>
    <div className="cols main-side"><svg className="fr" viewBox="0 0 640 360" role="img" aria-label="字體預覽"><rect width="640" height="360" fill={P?.paper ?? '#f3efe4'} /><g fill={P?.ink ?? '#1b2530'}><text x="48" y="104" fontSize="46" fontWeight="700" style={{ fontFamily: fontStack(font(v.title)) }}>天空為什麼是藍的</text><text x="48" y="214" fontSize="76" fontWeight="700" style={{ fontFamily: fontStack(font(v.number)) }}>5.9 倍</text><text x="48" y="290" fontSize="25" style={{ fontFamily: fontStack(font(v.body)) }}>內文與字幕會像這樣呈現，請確認清楚好讀。</text></g></svg>
      <form className="panel stack" onSubmit={(e) => { e.preventDefault(); void op({ op: 'pickFonts', ...v }, '已套用字體'); }}>{([['title', '標題'], ['body', '內文與字幕'], ['number', '數字']] as const).map(([k, t]) => <Field key={k} label={t}><select value={v[k]} onChange={(e) => setV(v.title || v.body || v.number ? { ...v, [k]: e.target.value } : { title: e.target.value, body: e.target.value, number: e.target.value })}><option value="">請選擇</option>{state.library.fonts.map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}</select></Field>)}
        {miss.map((x) => <p className="err" key={x!.id}>這台電腦沒有「{x!.name}」，目前以替代字體顯示。</p>)}{p.missingGlyphs.map((x) => <p className="err wrap" key={x.font}>「{x.font}」缺少這些字：{x.chars}</p>)}
        <button className="btn pri" disabled={!v.title || !v.body || !v.number || !!same}>{same ? '已套用' : '套用字體'}</button></form></div>
    <NextButton to="script" />
  </>;
}

/* ---------- 素材與接手文件 ---------- */
const size = (n: number) => (n < 1e6 ? `${Math.max(1, Math.round(n / 1e3))} KB` : n < 1e9 ? `${(n / 1e6).toFixed(1)} MB` : `${(n / 1e9).toFixed(2)} GB`);
function Assets() {
  const { attempt, toast } = useApp(), { p, reload } = useProject(), [busy, setBusy] = useState('');
  const add = async () => {
    let n = 0;
    for (const f of await pickFile('', true)) { setBusy(f.name); if (await attempt(() => api('POST', `${projectPath(p.folder)}/asset?name=${encodeURIComponent(f.name)}`, f))) n++; }
    setBusy(''); if (n) { await reload(); toast(`已匯入 ${n} 個檔案`); }
  };
  const row = (n: string, t: string) => `├─ ${n.padEnd(18)}${t}`;
  return <>
    <Head title="素材與檔案" desc="這個專案的所有檔案都在自己的資料夾，可以整包搬移或備份。"><button className="btn" onClick={() => attempt(() => api('POST', `${projectPath(p.folder)}/open`, {}))}>開啟資料夾</button><button className="btn pri" disabled={!!busy} onClick={add}>{busy && <span className="spin" />}{busy ? `匯入 ${busy}` : '匯入素材'}</button></Head>
    <div className="cols c2"><section className="panel"><h2>素材</h2>{p.assets.length ? <table><tbody>{p.assets.map((a) => <tr key={a.name}><td className="wrap">{a.name}</td><td className="tc">{size(a.size)}</td></tr>)}</tbody></table> : <p className="muted" style={{ paddingTop: 8 }}>還沒有素材。操作教學片請匯入螢幕錄影。</p>}<div style={{ paddingTop: 12 }}><KeepAssets /><p className="small muted">勾選後，校對台只會把文字送給雲端 AI，不會送出畫面與截圖。改用本機模型時不受影響。</p></div></section>
      <section className="panel stack sm"><h2>專案資料夾</h2><p className="small muted wrap">{p.path}</p><pre className="tree">{[row('project.json', '設定、邊界與背景音樂'), row('script.json', '文稿、講稿與求證紀錄'), row('storyboard.json', '分鏡表'), row('接手文件.md', '按「儲存進度」後產生'), row('snapshot/', '角色、風格、字體快照'), row('assets/', '匯入的素材'), row('shots/', '各分鏡的人聲、動畫與算好的影片'), row('renders/', '樣片、章節、成片與定版'), row('proof.json', '修改單與自動檢查結果'), row('versions/', '專案版本（只存設定）'), '└─ trash/            刪除的檔案先放這裡'].join('\n')}</pre></section></div>
  </>;
}
function SaveHandoff() {
  const { p, op } = useProject(), [open, setOpen] = useState(false), [next, setNext] = useState(''), [rest, setRest] = useState(''), step = nextStep(p);
  return <><button className="btn" onClick={() => { const wait = p.shots.filter((s) => s.storyboardStatus !== 'approved').map((s) => s.id); setNext(step === 'storyboard' && wait.length ? `繼續審核分鏡：${wait.slice(0, 8).join('、')}${wait.length > 8 ? ` 等 ${wait.length} 個` : ''}` : step ? `繼續「${stepName(step)}」` : '定版已完成'); setRest(p.handoff?.unresolved ?? ''); setOpen(true); }}>儲存進度</button>
    {open && <Dialog title="儲存進度" submit="儲存並產生接手文件" onClose={() => setOpen(false)} onSubmit={async () => (await op({ op: 'handoff', next, unresolved: rest }, '已更新接手文件')) ?? false}><Field label="下一步要做什麼" hint="下次開啟專案時，會先顯示這段文字。"><textarea rows={2} value={next} onChange={(e) => setNext(e.target.value)} /></Field><Field label="未解決問題（一行一個）" hint="待修改的分鏡、未求證的數字與樣片留言會自動列入，不必重複填寫。"><textarea rows={4} value={rest} onChange={(e) => setRest(e.target.value)} /></Field></Dialog>}</>;
}
function HandoffPage() {
  const { p } = useProject(), { attempt } = useApp(), [md, setMd] = useState('');
  useEffect(() => { void attempt(async () => setMd((await api<{ markdown: string }>('GET', `${projectPath(p.folder)}/handoff`)).markdown)); }, [p]);
  const save = () => { const a = document.createElement('a'), u = URL.createObjectURL(new Blob([md], { type: 'text/markdown' })); a.href = u; a.download = `接手文件_${p.name}.md`; a.click(); setTimeout(() => URL.revokeObjectURL(u), 1000); };
  return <><Head title="接手文件" desc={p.handoff ? `上次儲存：${when(p.handoff.at)}。以下是目前內容的預覽。` : '還沒有儲存過進度。以下是目前內容的預覽。'}><button className="btn" onClick={save} disabled={!md}>下載 .md</button><SaveHandoff /></Head><pre className="doc">{md}</pre></>;
}
