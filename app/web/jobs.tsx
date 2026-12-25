// AI 工作：送出前說明會傳什麼、進行中可取消、完成後由人選擇要不要採用
import { useRef, useState } from 'react';
import { claudeFor, HEAVY, pickAi, PRICE } from '../shared/choice.ts';
import { joined } from '../shared/lines.ts';
import { isDrawn, isWordy, layoutName } from '../shared/page.ts';
import { charCount, effortName, effortOf, estimateMs } from '../shared/rules.ts';
import type { AiTask, AppState, Job, JobInput, JobResult, PlanProposal } from '../shared/types.ts';
import { api, go, link, snapFile, useApp, useProject } from './api.ts';
import { ShotFrame } from './figure.tsx';
import { Dialog, Field } from './ui.tsx';

const NAMES: Record<JobInput['kind'], string> = { draft: '撰寫講稿', rewrite: '改寫段落', split: '切分鏡', plan: '設計分鏡', check: '檢查講稿', sources: '尋找出處', revise: '產生修改單', sfx: '設計音效' };
const SENDS: Record<JobInput['kind'], string> = { draft: '專案邊界、角色與風格的文字設定，以及下方填寫的內容', rewrite: '專案邊界、完整講稿、這一段的求證資料', split: '專案邊界、角色與風格的文字設定、貼上的文稿、專案素材的檔名', plan: '專案邊界、角色與風格的文字設定、完整講稿、分鏡的主題與說明、求證說法、專案素材的檔名', check: '專案邊界、角色與風格的文字設定、完整講稿', sources: '這個分鏡的旁白與要查證的說法（AI 會上網搜尋）', revise: '專案邊界、角色與風格的文字設定、這個分鏡的內容與軌道設定、音效的名稱、你的說明', sfx: '專案邊界、角色與風格的文字設定、完整講稿、分鏡的主題與畫面文字、素材庫音效的名稱與用途' };
const TASK: Record<JobInput['kind'], AiTask> = { draft: 'script', rewrite: 'script', split: 'storyboard', plan: 'storyboard', check: 'review', sources: 'review', revise: 'storyboard', sfx: 'storyboard' };
const target = (i: JobInput) => (i.kind === 'rewrite' || i.kind === 'sources' || i.kind === 'revise' ? `（${i.id}）` : '');

type SendKind = JobInput['kind'] | 'animation' | 'look';
/** 這項工作會交給哪一個 AI */
export function useAiFor(kind: SendKind) {
  const { state } = useApp(), task: AiTask = kind === 'animation' ? 'animation' : kind === 'look' ? 'review' : TASK[kind], { choice: c, auto } = pickAi(state.settings, state.providers, task), p = state.providers.find((x) => x.id === c.provider)!, m = p.models.find((x) => x.id === c.model);
  return { c, p, m, auto, heavy: HEAVY.includes(task), next: task === 'animation' && c.provider === 'ollama' ? claudeFor(state.settings, state.providers) : null, local: p.method === '本機', /** 會計費，但還沒同意 */ unpaid: p.method === 'API KEY' && !state.settings.agreed?.paid, name: `${p.name}・${m?.name ?? c.model}` };
}
/** 第一次使用依用量計費的 Claude 之前，顯示預估費用並請使用者同意一次 */
export function PaidAsk({ n = 0 }: { n?: number }) {
  const { setState, attempt } = useApp();
  return <div className="note bad small stack sm"><strong>Claude API 會依用量計費</strong><p>一個動畫估計約 US${PRICE[0]}～{PRICE[1]}{n > 1 && `，這次 ${n} 個約 US$${(n * PRICE[0]).toFixed(1)}～${(n * PRICE[1]).toFixed(1)}`}；自動重做時會更高。講稿與分鏡是文字工作，通常比動畫少。實際金額以 Claude 後台為準。</p><p>費用由你的 Claude 帳戶支付，可以到後台採預付儲值並關閉自動加值來控制花費。只需要同意一次，之後可以到「設定 → AI 連線」停用。</p>
    <div className="row"><button type="button" className="btn sm pri" onClick={() => attempt(async () => setState(await api<AppState>('PATCH', 'settings', { agreed: { paid: true } })))}>同意付費使用</button></div></div>;
}
/** 影響品質的工作只有本機模型可用時，說明怎麼改用 Claude；要付費的只同意一次 */
function BetterAi() {
  const { state } = useApp(), ready = state.providers.find((x) => x.id === 'claude-api')?.state === 'ok' && !state.settings.agreed?.paid;
  return <><div className="note bad small stack sm"><strong>這項工作建議交給 Claude</strong><p>本機的小模型不擅長設計畫面，常有重疊、遮住文字的情況。{ready ? '你已經設定 Claude API，同意付費後，動畫與分鏡會自動改用它；改寫等工作仍使用免費的本機模型。不同意也能用本機模型製作，但品質較差。' : <>請到 <a href="#/settings/ai">設定 → AI 連線</a> 填入你的 Claude API KEY，之後會自動使用；其他工作可以繼續使用本機模型。沒有 API KEY 也能製作，但品質較差。</>}</p></div>{ready && <PaidAsk />}</>;
}
/** pics 說明這次會不會送出畫面；n 是動畫的數量，用來估算費用 */
export function SendNote({ kind, pics, n = 0 }: { kind: SendKind; pics?: string; n?: number }) {
  const { c, p, m, auto, heavy, next, local, unpaid } = useAiFor(kind);
  return <>{unpaid && p.state !== 'none' && <PaidAsk n={n} />}{heavy && local && !next && kind !== 'sfx' && <BetterAi />}<div className="note small"><strong>交給 {p.name}・{m?.name ?? c.model}{m?.efforts.length ? `・${effortName(p.method, effortOf(p.method, m.efforts, c.effort))}` : ''}</strong><p>{p.method === '本機' ? '只在這台電腦處理' : '會送出'}：{kind === 'animation' ? '專案邊界、角色與風格的文字設定、這個分鏡的主題、說明與旁白時間、前後分鏡的摘要，以及選用的範本動畫程式' : kind === 'look' ? '分鏡的主題、說明、畫面文字與旁白' : SENDS[kind]}。{pics ?? '不會送出素材檔案'}。</p>{auto && <p>為了畫面品質，自動改用 Claude。</p>}{next && <p>本機模型做不好時，會自動改交給 Claude 製作，並送出相同的內容。</p>}{n > 0 && p.method !== '本機' && <p>{n} 個動畫估計約 US${(n * PRICE[0]).toFixed(1)}～{(n * PRICE[1]).toFixed(1)}，實際依用量計費。</p>}{p.state !== 'ok' && p.state !== 'checking' && <p className="err">目前狀態：{p.detail}</p>}</div></>;
}

export type AskKind = { kind: 'draft' } | { kind: 'rewrite'; id: string } | { kind: 'plan'; ids: string[]; title: string } | { kind: 'check' } | { kind: 'sources'; id: string };
export function AskDialog({ ask, onClose }: { ask: AskKind; onClose(): void }) {
  const { p, startJob } = useProject(), { unpaid } = useAiFor(ask.kind), [note, setNote] = useState(''), [d, setD] = useState({ topic: p.name, audience: '', goal: '', seconds: 60, reference: '' });
  const input: JobInput = ask.kind === 'draft' ? { kind: 'draft', ...d } : ask.kind === 'rewrite' ? { kind: 'rewrite', id: ask.id, note } : ask.kind === 'plan' ? { kind: 'plan', ids: ask.ids, note } : ask;
  const title = { draft: 'AI 產生講稿草稿', rewrite: `AI 改寫 ${'id' in ask ? ask.id : ''}`, plan: ask.kind === 'plan' ? ask.title : '', check: 'AI 檢查講稿', sources: `AI 尋找 ${'id' in ask ? ask.id : ''} 的出處` }[ask.kind];
  return (
    <Dialog title={title} submit="開始" onClose={onClose} disabled={unpaid || (ask.kind === 'draft' && !d.topic.trim())} onSubmit={() => startJob(input)}>
      {ask.kind === 'draft' && <>
        <Field label="主題"><input type="text" data-focus value={d.topic} onChange={(e) => setD({ ...d, topic: e.target.value })} /></Field>
        <div className="cols c2"><Field label="觀眾"><input type="text" placeholder="例：沒有物理背景的上班族" value={d.audience} onChange={(e) => setD({ ...d, audience: e.target.value })} /></Field><Field label="影片長度（秒）"><input type="number" min={15} max={1800} value={d.seconds} onChange={(e) => setD({ ...d, seconds: Number(e.target.value) })} /></Field></div>
        <Field label="看完要能做到什麼"><input type="text" placeholder="例：能向孩子解釋天空的顏色" value={d.goal} onChange={(e) => setD({ ...d, goal: e.target.value })} /></Field>
        <Field label="參考內容" hint="貼上你手邊的資料，AI 會優先使用。"><textarea rows={5} value={d.reference} onChange={(e) => setD({ ...d, reference: e.target.value })} /></Field>
        {p.shots.length > 0 && <div className="note bad small">{p.shots.some((s) => s.narration.trim()) ? `採用新草稿時，會取代目前的 ${p.shots.length} 段講稿與分鏡；原內容會移到專案的 trash 資料夾。` : '採用草稿後，章節名稱相同的段落會沿用範本的畫面設計，其餘的範本分鏡會移除。'}</div>}
      </>}
      {(ask.kind === 'rewrite' || ask.kind === 'plan') && <Field label="額外要求（可不填）"><textarea rows={3} data-focus placeholder={ask.kind === 'rewrite' ? '例：改短一點，先講結論' : '例：用表格比較，少用角色'} value={note} onChange={(e) => setNote(e.target.value)} /></Field>}
      {ask.kind === 'plan' && <p className="small muted">AI 會讀旁白、主題與說明，為每個分鏡選一個版面並整理畫面文字。只是建議，看過預覽、按下採用才會寫入；你寫的說明不會被改動。</p>}
      {ask.kind === 'check' && <p>檢查重複、旁白塞太多細節、因果跳躍、開場是否先點出成果。只列出問題，不會改動講稿。</p>}
      {ask.kind === 'sources' && <p>AI 會搜尋並開啟網頁，導演台再自動檢查連結與原文。結果仍要由你確認求證。使用 API KEY 時，網頁搜尋會另外計費。</p>}
      <SendNote kind={ask.kind} />
    </Dialog>
  );
}

export function JobBar() {
  const { jobs, dropJob, tasks, refreshTasks } = useProject(), { attempt } = useApp(), [view, setView] = useState<Job | null>(null);
  return <>
    {jobs.map((j) => (
      <div className="jobbar" key={j.id} role="status">
        {j.state === 'running' && <span className="spin" />}
        <span className="grow">{j.state === 'running' ? <>AI 正在{NAMES[j.input.kind]}{target(j.input)}{j.step && `（${j.step}）`}　<span className="tc muted">{Math.round(j.ms / 1000)} 秒</span></> : j.state === 'error' ? <span className="err">{NAMES[j.input.kind]}{target(j.input)}沒有完成：{j.error}</span> : <>{NAMES[j.input.kind]}{target(j.input)}完成，等你確認　<span className="small muted">{Math.round(j.ms / 1000)} 秒</span></>}</span>
        {j.state === 'running' ? <button className="btn sm" onClick={() => attempt(() => api('DELETE', `jobs/${j.id}`))}>取消</button> : <>{j.state === 'done' && <button className="btn sm pri" onClick={() => setView(j)}>查看建議</button>}<button className="btn sm ghost" onClick={() => dropJob(j.id)}>{j.state === 'done' ? '捨棄' : '關閉'}</button></>}
      </div>))}
    {tasks.filter((t) => t.kind === 'auto' || !tasks.some((x) => x.kind === 'auto' && x.state === 'running')).map((t) => { const bad = t.items.filter((i) => i.state === 'error'), n = t.items.filter((i) => i.state === 'done').length, run = t.state === 'running', name = { voice: '產生人聲', align: '自動對齊', picture: '撰寫動畫', check: '自動檢查', auto: '一鍵製作' }[t.kind], label = (id: string) => (t.kind === 'auto' ? { voice: '人聲', align: '對齊', picture: '動畫', sfx: '音效', check: '檢查' }[id] : id), now = t.items.filter((i) => i.state === 'running'); return (run || bad.length > 0) && (
      <div className="jobbar" key={t.id} role="status">{run && <span className="spin" />}
        <span className="grow">{name}　{n}/{t.items.length}{run && <span className="small muted">　{now.map((i) => `${label(i.id)} ${i.step}`).join('、') || t.items.find((i) => i.state === 'waiting')?.step}　<span className="tc">{Math.round(t.ms / 1000)} 秒</span></span>}{bad.map((i) => <span className="err wrap" key={i.id} style={{ display: 'block' }}>{label(i.id)}{t.kind === 'auto' ? '有部分沒有完成' : ' 沒有完成'}：{i.error}</span>)}</span>
        <button className={`btn sm ${run ? '' : 'ghost'}`} onClick={() => attempt(async () => { await api('DELETE', `media/${t.id}${run ? '' : '/dismiss'}`); await refreshTasks(); })}>{run ? '取消' : '關閉'}</button></div>); })}
    {view && <ResultDialog job={view} onClose={() => setView(null)} />}
  </>;
}

/** AI 建議的一個分鏡：預覽、版面與理由 */
function Proposal({ x, head, narration, note, was, ready }: { x: Omit<PlanProposal, 'id'>; head: React.ReactNode; narration: React.ReactNode; note?: string; was?: string; /** 已經選好圖片或錄影 */ ready?: boolean }) {
  const { p } = useProject(), { why, idea, lack, other } = x.advice, empty = !x.file && !ready && (x.layout === 'image' ? '缺圖片' : x.layout === 'screen' ? '缺錄影' : '');
  return <div className="srcbox prop"><ShotFrame shot={x} palette={p.snapshot.style?.palette} fonts={p.snapshot.fonts} characters={p.snapshot.characters} src={(f) => snapFile(p.folder, f)} />
    <div className="stack sm">{head}<p className="small"><span className="chip">{layoutName(x.layout)}</span>{empty && <span className="warn">　{empty}，採用後要自己選檔案</span>}　{why}{other && <span className="muted">　也可以用{layoutName(other.layout)}</span>}</p>{typeof narration === 'string' ? <p className="small muted wrap">旁白：{narration || '（無）'}</p> : narration}
      {note && <p className="small muted wrap line2">素材：{note}</p>}{idea && (isDrawn(x) || x.layout === 'image' || x.layout === 'screen') && <p className="small wrap">{x.layout === 'image' || x.layout === 'screen' ? '需要的素材' : '動畫'}：{idea}</p>}{x.file && <p className="small">使用素材：{x.file}</p>}{lack && <p className="small wrap warn">建議補充：{lack}</p>}{was && <p className="small muted wrap">會取代目前的內容。{was}</p>}</div></div>;
}

/** 切分鏡的結果：可以把某一句改成不唸，也可以從 AI 的提醒跳到那個分鏡 */
function SplitResult({ job, r, onClose }: { job: Job; r: Extract<JobResult, { kind: 'split' }>; onClose(): void }) {
  const { p, op, dropJob } = useProject(), [mute, setMute] = useState<string[]>([]), box = useRef<HTMLDivElement>(null);
  const L = r.chapters.flatMap((c) => c.shots), left = L.map((x, i) => x.lines.filter((_, k) => !mute.includes(`${i}-${k}`))), use = L.filter((_, i) => left[i].length), lack = use.filter((x) => x.advice.lack).length, drawn = use.filter(isDrawn).length, wordy = use.filter(isWordy).length;
  const jump = (i: number) => { const el = box.current?.querySelector<HTMLElement>(`[data-cut="${i}"]`); el?.scrollIntoView({ block: 'center' }); el?.focus({ preventScroll: true }); };
  let n = 0;
  return (
    <Dialog wide title="AI 切好的分鏡" submit={r.replace && p.shots.length ? `採用並取代目前的 ${p.shots.length} 個分鏡` : `採用這 ${use.length} 個分鏡`} disabled={!use.length} onClose={onClose} onSubmit={async () => { if (!(await op({ op: 'applyJob', jobId: job.id, mute }, '已採用'))) return false; dropJob(job.id); go(link(p.folder, 'storyboard')); }}>
      <div className="stack" ref={box}>
        <p className="muted">共 {r.chapters.length} 章、{use.length} 個分鏡，約 {Math.round(left.reduce((a, x) => a + (x.length ? estimateMs(joined(x)) : 0), 0) / 1000)} 秒：{drawn} 個用動畫、{wordy} 個只有文字、{use.length - drawn - wordy} 個用圖表、表格或素材。旁白是你的原文，沒有改字。採用後會到「分鏡」逐一檢查，全部都是「待審核」。</p>
        {r.notes.length > 0 && <div className="note small"><strong>AI 提醒</strong>{r.notes.map((x, i) => <p key={i} className="wrap">{x.text}　{x.shots.slice(0, 6).map((s) => <button type="button" key={s} className="btn sm" onClick={() => jump(s)}>看第 {s + 1} 個</button>)}</p>)}</div>}
        {lack > 0 && <div className="note small">有 {lack} 個分鏡建議補充資料，已標在下方。</div>}
        {r.skipped.length > 0 && <details className="more"><summary>不會唸出來的文字（{r.skipped.length} 句）</summary><ul className="small">{r.skipped.map((x, i) => <li key={i} className="wrap">{x}</li>)}</ul></details>}
        {r.chapters.map((c, i) => <section key={i} className="stack sm"><h3>{c.name}</h3>{c.shots.map((x) => { const at = n++, off = !left[at].length; return (
          <div key={at} data-cut={at} tabIndex={-1} className={off ? 'cut off' : 'cut'}><Proposal x={x} head={<strong>{at + 1}.　{x.summary}</strong>} note={x.note} narration={<div className="say small"><strong>旁白</strong>{off && <p className="warn">整段都不唸，採用時不會建立這個分鏡。</p>}{x.lines.map((l, k) => { const id = `${at}-${k}`, no = mute.includes(id); return <p key={k}><span className={no ? 'muted' : ''}>{no ? <s>{l.text}</s> : l.text}</span><button type="button" className="btn sm ghost" aria-label={`${no ? '恢復唸出' : '不唸'}：${l.text}`} onClick={() => setMute(no ? mute.filter((m) => m !== id) : [...mute, id])}>{no ? '恢復' : '不唸'}</button></p>; })}</div>} /></div>); })}</section>)}
      </div>
    </Dialog>);
}

function ResultDialog({ job, onClose }: { job: Job; onClose(): void }) {
  const { p, op, dropJob } = useProject(), r = job.result!, all = r.kind === 'plan' ? r.plans.map((x) => x.id) : r.kind === 'sources' ? r.sources.map((_, i) => String(i)) : [], [on, setOn] = useState(all);
  const accept = async (ids?: string[]) => { const n = await op({ op: 'applyJob', jobId: job.id, ids }, '已採用'); if (!n) return false; dropJob(job.id); };
  const box = (id: string, label: string) => <label className="check"><input type="checkbox" checked={on.includes(id)} onChange={(e) => setOn(e.target.checked ? [...on, id] : on.filter((x) => x !== id))} />{label}</label>;
  switch (r.kind) {
    case 'draft': { const L = r.chapters.flatMap((c) => c.paragraphs); return (
      <Dialog wide title="講稿草稿" submit={p.shots.length ? '採用並取代目前講稿' : '採用這份講稿'} onClose={onClose} onSubmit={() => accept()}>
        <p className="muted">共 {L.length} 段，約 {Math.round(L.reduce((a, x) => a + estimateMs(x.text), 0) / 1000)} 秒。採用後可以逐段修改。</p>{r.notes && <div className="note small">AI 提醒：{r.notes}</div>}
        {r.chapters.map((c, i) => <section key={i} className="stack sm"><h3>{c.name}</h3>{c.paragraphs.map((x, k) => <div key={k} className="srcbox"><p>{x.text}</p>{x.claims.length > 0 && <p className="small muted">需要查證：{x.claims.join('；')}</p>}</div>)}</section>)}
      </Dialog>); }
    case 'rewrite': return (
      <Dialog wide title={`${r.id} 的改寫建議`} submit="接受" onClose={onClose} onSubmit={() => accept()}>
        <div className="diff"><div><span className="small muted">原文（{charCount(r.before)} 字）</span><p>{r.before}</p></div><div><span className="small muted">建議（{charCount(r.after)} 字）</span><p>{r.after}</p></div></div><p className="small muted">{r.why}</p>
      </Dialog>);
    case 'split': return <SplitResult job={job} r={r} onClose={onClose} />;
    case 'plan': return (
      <Dialog wide title="分鏡建議" submit={`採用勾選的 ${on.length} 個`} disabled={!on.length} onClose={onClose} onSubmit={() => accept(on)}>
        <p className="muted">採用後狀態是「待審核」，仍要由你逐一確認。沒有勾選的分鏡不會變動；採用後也可以直接換成其他版面。</p>
        {r.plans.map((x) => { const s = p.shots.find((y) => y.id === x.id); return <Proposal key={x.id} x={x} head={box(x.id, `${x.id}　${x.summary}`)} narration={s?.narration ?? ''} ready={!!s?.media.clip} was={s && s.layout !== 'auto' ? `${layoutName(s.layout)}：${s.summary || '（沒有主題）'}` : ''} />; })}
      </Dialog>);
    case 'sources': return (
      <Dialog wide title={`${r.id} 的出處建議`} submit={r.sources.length ? `加入勾選的 ${on.length} 筆` : undefined} disabled={!on.length} onClose={onClose} onSubmit={() => accept(on)}>
        {r.note && <div className="note small">{r.note}</div>}{!r.sources.length && <p>沒有找到可靠的出處。可以改寫旁白，或自行填寫。</p>}
        {r.sources.map((x, i) => <section key={i} className="srcbox">{box(String(i), x.claim)}<q>{x.quote}</q><a className="small wrap" href={x.url} target="_blank" rel="noopener noreferrer">{x.url}</a><span className={`st ${x.link.quoteFound ? 'approved' : 'pending'}`}>{x.link.status}</span></section>)}
        {r.sources.length > 0 && <p className="small muted">加入後仍是「未求證」。請開啟連結確認，再按「標示已求證」。</p>}
      </Dialog>);
    default: return null;
  }
}
