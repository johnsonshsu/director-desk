import { useEffect, useRef, useState } from 'react';
import { CHARTS, convert, isDrawn, isPage, LAYOUTS, layoutName, pageProblem } from '../shared/page.ts';
import { approveBlockers, clock, durationOf, estimateMs, needsPlan, numberIssues, seconds, STATUS_NAMES, switchLayout, timeline } from '../shared/rules.ts';
import { canGesture, facesOf, poseText, speakerOf } from '../shared/voices.ts';
import { GESTURES } from '../stage/figure.js';
import { phrasesOf, placeIn } from '../shared/timing.ts';
import type { CastPick, Character, ChartKind, Gesture, Layout, LinkCheck, ReviewStatus, Shot, SourceRef } from '../shared/types.ts';
import { api, assetFile, link, snapFile, useApp, useProject, when } from './api.ts';
import { ClipDialog } from './clip.tsx';
import { ShotFrame } from './figure.tsx';
import { AskDialog, type AskKind } from './jobs.tsx';
import { Dialog, Empty, Field, Head, Icon, newId, Status } from './ui.tsx';

const KEYS = Object.keys(STATUS_NAMES) as ReviewStatus[];
/** 已選好的圖片或錄影 */
const mediaOf = (folder: string, s: Shot, layout = s.layout) => (s.media.clip && s.media.clip.kind === (layout === 'image' ? 'image' : layout === 'screen' ? 'video' : '') ? { name: s.media.clip.file, url: assetFile(folder, s.media.clip.file) } : undefined);
type Open = { kind: 'edit' | 'clip' | 'sources' | 'reason' | 'delete'; id: string } | null;

export function StoryboardPage({ focus }: { focus?: string }) {
  const { p, op } = useProject(), [tab, setTab] = useState<'all' | ReviewStatus>('all'), [open, setOpen] = useState<Open>(null), [ask, setAsk] = useState<AskKind | null>(null), [drag, setDrag] = useState<string | null>(null), [over, setOver] = useState<string | null>(null), [picked, setPicked] = useState<string[]>([]), [why, setWhy] = useState(false), { toast } = useApp();
  const T = timeline(p.shots), L = T.filter((x) => tab === 'all' || x.shot.storyboardStatus === tab), blank = p.shots.filter((s) => needsPlan(s) && (s.narration + s.summary + s.note).trim()), cur = p.shots.find((s) => s.id === open?.id), close = () => setOpen(null), sel = L.map((x) => x.shot).filter((s) => picked.includes(s.id)), can = sel.filter((s) => !approveBlockers(s).length), held = sel.filter((s) => !can.includes(s));
  /** 批次變更：內容不完整的分鏡留在原本的狀態，並說明是哪幾個 */
  const many = async (status: ReviewStatus, reason?: string) => {
    const to = status === 'approved' ? can : sel; if (!to.length) { toast(`${held.map((s) => s.id).join('、')} 的內容還不完整，不能審核通過`); return false; }
    if (!(await op({ op: 'statuses', ids: to.map((s) => s.id), status, reason }))) return false;
    toast(`已把 ${to.length} 個分鏡改為「${STATUS_NAMES[status]}」${status === 'approved' && held.length ? `；${held.map((s) => s.id).join('、')} 內容還不完整，沒有更改` : ''}`);
    setPicked(status === 'approved' ? held.map((s) => s.id) : []); return true;
  };
  useEffect(() => { if (focus) document.getElementById(`shot-${focus}`)?.scrollIntoView({ block: 'center' }); }, [focus]);
  const drop = (to: string) => { if (drag && drag !== to) void op({ op: 'moveShot', id: drag, to: p.shots.findIndex((s) => s.id === to) }, '順序已改變，請檢查前後文與轉場'); setDrag(null); setOver(null); };
  return <>
    <Head title="分鏡" desc="每個分鏡就像一頁簡報：一個主題，加上說明與素材。版面可以自己選，也可以由 AI 依內容決定。">{blank.length > 0 && <button className="btn pri" onClick={() => setAsk({ kind: 'plan', ids: blank.slice(0, 40).map((s) => s.id), title: `AI 設計 ${Math.min(40, blank.length)} 個分鏡` })}>AI 設計未完成的 {blank.length} 個</button>}<button className="btn" onClick={() => op({ op: 'addShot' }, '已新增在最後')}>新增分鏡</button></Head>
    {!p.finalized && p.shots.length > 0 && <div className="note bad" style={{ marginBottom: 14 }}>講稿還沒定稿，可以先設計分鏡，但還不能審核通過。<a href={link(p.folder, 'script')}>前往講稿</a></div>}
    <div className="tabs" role="group" aria-label="分鏡狀態" style={{ marginBottom: 14 }}>{(['all', ...KEYS] as const).map((k) => <button key={k} aria-pressed={tab === k} onClick={() => setTab(k)}>{k === 'all' ? '全部' : STATUS_NAMES[k]} {k === 'all' ? p.shots.length : p.shots.filter((s) => s.storyboardStatus === k).length}</button>)}</div>
    {L.length > 0 && <div className="row batch" role="group" aria-label="批次變更狀態"><label className="check"><input type="checkbox" checked={sel.length === L.length} ref={(el) => { if (el) el.indeterminate = sel.length > 0 && sel.length < L.length; }} onChange={() => setPicked(sel.length === L.length ? [] : L.map((x) => x.shot.id))} />全選</label><span className="grow small muted" role="status">{sel.length ? `已選 ${sel.length} 個，改為：` : '勾選分鏡，可一次變更狀態'}</span>
      <div className="seg">{KEYS.map((k) => <button key={k} className={`st ${k}`} disabled={!sel.length || (k === 'approved' && !p.finalized)} title={k === 'approved' && !p.finalized ? '講稿定稿後才能審核通過' : undefined} onClick={() => (k === 'needs_changes' ? setWhy(true) : void many(k))}><Icon name={k} />{STATUS_NAMES[k]}</button>)}</div></div>}
    {!L.length ? <Empty><p>{p.shots.length ? '這個狀態目前沒有分鏡。' : '還沒有分鏡。到「講稿」按「編輯文稿」放進文稿，AI 會切成分鏡並建議每個分鏡的版面。'}</p>{!p.shots.length && <a className="btn" href={link(p.folder, 'script')}>前往講稿</a>}</Empty>
      : <div className="shots">{L.map(({ shot: s, start, end }) => { const i = p.shots.indexOf(s), chapter = p.chapters.find((c) => c.id === s.chapterId)!, first = tab === 'all' && p.shots[i - 1]?.chapterId !== s.chapterId; return <div key={s.id}>{first && <h2 style={{ padding: '8px 0' }}>{chapter.name}</h2>}
        <article id={`shot-${s.id}`} className={`shot ${drag === s.id ? 'drag' : ''} ${over === s.id && drag !== s.id ? 'over' : ''}`} onDragOver={(e) => { if (drag) { e.preventDefault(); setOver(s.id); } }} onDrop={(e) => { e.preventDefault(); drop(s.id); }}>
          <div className="stack sm" draggable={tab === 'all'} style={{ cursor: tab === 'all' ? 'grab' : undefined }} title={tab === 'all' ? '拖曳可調整順序' : undefined} onDragStart={(e) => { e.dataTransfer.effectAllowed = 'move'; setDrag(s.id); }} onDragEnd={() => { setDrag(null); setOver(null); }}>
            <ShotFrame shot={s} media={mediaOf(p.folder, s)} palette={p.snapshot.style?.palette} fonts={p.snapshot.fonts} characters={p.snapshot.characters} src={(f) => snapFile(p.folder, f)} /><div className="row between"><label className="check"><input type="checkbox" aria-label={`選取 ${s.id}`} checked={picked.includes(s.id)} onChange={() => setPicked(picked.includes(s.id) ? picked.filter((x) => x !== s.id) : [...picked, s.id])} /><strong className="tc">{s.id}</strong></label><span className="tc">{clock(start)}–{clock(end)}</span></div><span className="small muted">{layoutName(s.layout)}・{seconds(durationOf(s))}{s.durationMs === null && (!s.media.voice || s.media.voice.stale) && '（估算）'}</span></div>
          <Spec s={s} onSources={() => setOpen({ kind: 'sources', id: s.id })} onFind={() => setAsk({ kind: 'sources', id: s.id })} />
          <div className="stack sm"><div className="seg" role="group" aria-label={`${s.id} 狀態`}>{KEYS.map((k) => <button key={k} className={`st ${k}`} aria-pressed={s.storyboardStatus === k} onClick={() => (k === 'needs_changes' ? setOpen({ kind: 'reason', id: s.id }) : op({ op: 'status', id: s.id, status: k }))}><Icon name={k} />{STATUS_NAMES[k]}</button>)}</div>
            <div className="row"><button className="btn sm" onClick={() => setOpen({ kind: 'edit', id: s.id })}>修改內容</button><button className={`btn sm ${s.layout === 'auto' ? 'pri' : ''}`} onClick={() => setAsk({ kind: 'plan', ids: [s.id], title: `AI 設計 ${s.id}` })}>AI 建議</button></div>
            {(s.layout === 'image' || s.layout === 'screen') && <div className="row"><button className="btn sm" disabled={!p.snapshot.style} title={p.snapshot.style ? undefined : '請先到「專案設定」選擇風格'} onClick={() => setOpen({ kind: 'clip', id: s.id })}>{s.layout === 'image' ? '選擇圖片' : '選擇錄影'}</button></div>}
            <div className="row"><button className="btn icon" aria-label={`${s.id} 上移`} disabled={!i} onClick={() => op({ op: 'moveShot', id: s.id, to: i - 1 })}><Icon name="up" /></button><button className="btn icon" aria-label={`${s.id} 下移`} disabled={i === p.shots.length - 1} onClick={() => op({ op: 'moveShot', id: s.id, to: i + 1 })}><Icon name="down" /></button><button className="btn sm ghost" onClick={() => setOpen({ kind: 'delete', id: s.id })}>刪除</button></div></div>
        </article></div>; })}</div>}
    {p.finalized && p.shots.length > 0 && p.shots.every((s) => s.storyboardStatus === 'approved') && <div className="note good" style={{ marginTop: 20 }}>分鏡已全部審核，企劃完成。<a href={link(p.folder, 'sample')}>前往樣片</a></div>}
    {ask && <AskDialog ask={ask} onClose={() => setAsk(null)} />}
    {cur && open?.kind === 'edit' && <EditDialog s={cur} onClose={close} />}
    {cur && open?.kind === 'clip' && <ClipDialog s={cur} onClose={close} />}
    {cur && open?.kind === 'sources' && <SourcesDialog s={cur} onClose={close} />}
    {cur && open?.kind === 'reason' && <ReasonDialog title={cur.id} was={cur.reason} onClose={close} save={async (reason) => (await op({ op: 'status', id: cur.id, status: 'needs_changes', reason })) ?? false} />}
    {why && <ReasonDialog title={sel.length > 1 ? `這 ${sel.length} 個分鏡` : sel[0]?.id ?? ''} was="" onClose={() => setWhy(false)} save={(reason) => many('needs_changes', reason)} />}
    {cur && open?.kind === 'delete' && <Dialog title={`刪除 ${cur.id}？`} submit="刪除" onClose={close} onSubmit={async () => (await op({ op: 'deleteShot', id: cur.id }, `已刪除 ${cur.id}`)) ?? false}><p>內容會備份到專案的 trash 資料夾。編號不會重複使用，其他分鏡的編號不變。</p></Dialog>}
  </>;
}

function Spec({ s, onSources, onFind }: { s: Shot; onSources(): void; onFind(): void }) {
  const { p, op } = useProject(), nums = numberIssues(s), bare = nums.filter((x) => x.kind === 'none').map((x) => x.n), wrong = nums.filter((x) => x.kind === 'mismatch'), advice = s.advice, other = advice?.other?.layout !== s.layout ? advice?.other : null, cast = s.characters.map((c) => `${p.snapshot.characters.find((x) => x.id === c.characterId)?.name ?? '？'}（${poseText(c)}）`).join('、');
  return (
    <div className="stack sm"><h3 className="wrap">{s.summary || <span className="muted">還沒寫主題</span>}</h3>
      {(advice?.why || other) && <p className="small">{advice?.why && <span className="muted">選{layoutName(s.layout)}的原因：{advice.why}　</span>}{other && <button className="btn sm ghost" onClick={() => op({ op: 'shot', id: s.id, patch: { ...switchLayout(s, other.layout), advice: { ...advice!, why: '', other: s.layout === 'auto' ? null : { layout: s.layout, chart: s.chart, lines: s.overlayText } } } }, `已換成${layoutName(other.layout)}`)}>改用{layoutName(other.layout)}</button>}</p>}
      {advice?.lack && <p className="small wrap warn">建議補充：{advice.lack}</p>}
      <dl className="spec"><dt>旁白</dt><dd>{s.narration || <span className="muted">沒有旁白</span>}</dd>{s.note && <><dt>說明</dt><dd className="was">{s.note}</dd></>}{advice?.idea && !isPage(s) && <><dt>{isDrawn(s) ? '動畫' : '需要素材'}</dt><dd>{advice.idea}</dd></>}{cast && <><dt>角色</dt><dd>{cast}</dd></>}{!!s.sfx?.length && <><dt>音效</dt><dd>{s.sfx.map((c) => c.name).join('、')}　<a href={`${link(p.folder, 'sound')}/${s.id}`}>調整</a></dd></>}
        {s.sources.length > 0 && <><dt>出處</dt><dd className="srcs">{s.sources.map((x) => <div className="src" key={x.id}><span className="wrap">{x.claim || '（未填說法）'}</span>{x.url && <>　<a className="wrap" href={x.url} target="_blank" rel="noopener noreferrer">{x.quote || '開啟連結'}</a></>}{!x.url && x.quote && <span className="muted">　{x.quote}</span>}
          <div className="row">{x.verifiedByHuman ? <><Status s="approved">已求證</Status><span className="small muted">{x.verifiedBy}・{when(x.checkedAt!).slice(0, 10)}</span><button className="btn sm ghost" onClick={() => op({ op: 'verify', id: s.id, sourceId: x.id, on: false })}>取消</button></> : <><Status s="pending">未求證</Status><button className="btn sm" disabled={!x.claim || !x.quote} title={x.quote ? '請先開啟連結確認原文' : '先填寫原文摘句'} onClick={() => op({ op: 'verify', id: s.id, sourceId: x.id, on: true })}>標示已求證</button></>}</div></div>)}</dd></>}</dl>
      {wrong.length > 0 && <p className="st pending" style={{ whiteSpace: 'normal', alignItems: 'flex-start' }}><Icon name="pending" /><span>請確認：{wrong.map((x) => x.message).join('；')}</span></p>}
      <div className="row"><button className="btn sm ghost" style={{ paddingLeft: 0 }} onClick={onSources}>{s.sources.length ? '編輯出處' : '新增出處'}</button><button className="btn sm ghost" onClick={onFind}>AI 找出處</button>{bare.length > 0 && <span className="small muted">提到 {bare.join('、')}，若是事實數字可補上出處</span>}</div>
      {s.storyboardStatus === 'needs_changes' && <div className="note bad">待修改原因：{s.reason}</div>}</div>
  );
}

function ReasonDialog({ title, was, save, onClose }: { title: string; was: string; save(reason: string): Promise<unknown>; onClose(): void }) {
  const [t, setT] = useState(was);
  return <Dialog title={`${title} 需要修改什麼？`} submit="標示待修改" disabled={!t.trim()} onClose={onClose} onSubmit={() => save(t)}><Field label="原因" hint="請 AI 重新設計時，會依這段原因修改。"><textarea rows={3} data-focus maxLength={500} value={t} onChange={(e) => setT(e.target.value)} /></Field></Dialog>;
}

/** 每個版面的畫面文字怎麼寫 */
const LINES: Record<Exclude<Layout, 'screen'>, [label: string, hint: string, eg: string]> = {
  title: ['畫面文字', '第一行是重點大字，其餘是補充。留空就直接用主題。', '省電 40%\n同樣的工作，電費更低'],
  list: ['列表項目', '一行一項，最多 8 項。要加補充就用 | 分開。', '先看用途 | 文書、剪片或遊戲\n再看預算'],
  steps: ['步驟', '一行一個步驟，2～8 個。要加補充就用 | 分開。', '開啟設定 | 右上角齒輪\n選擇帳號'],
  text_animation: ['左側文字', '一行一項，最多 6 項。要加補充就用 | 分開。動畫會放在右側。', '光線進入大氣\n藍光先散開'],
  table: ['表格內容', '第一行是欄名，其後每行一列，用 | 分欄。最多 8 列、6 欄。可以直接從試算表貼上。', '項目 | 甲方案 | 乙方案\n價格 | 300 元 | 500 元'],
  chart: ['圖表資料', '每行寫「名稱 | 數值」。多組數值時，第一行寫欄名。', '第一季 | 120 萬\n第二季 | 180 萬'],
  image: ['圖片旁的說明', '一行一項，最多 6 項。留空時圖片放滿整個畫面。', '電源接頭在左側'],
  animation: ['動畫裡的文字', '一行一項。不需要文字就留空。', '藍光'],
};

function EditDialog({ s, onClose }: { s: Shot; onClose(): void }) {
  const { toast } = useApp(), { p, op } = useProject(), [d, setD] = useState(() => ({ layout: s.layout, chart: s.chart, summary: s.summary, note: s.note, idea: s.advice?.idea ?? '', lines: s.overlayText.join('\n'), characters: s.characters, seconds: s.durationMs === null ? '' : String(s.durationMs / 1000) }));
  // 試用過的版面內容先記著，換回來時不會遺失
  const kept = useRef(new Map<Layout | 'auto', { chart: ChartKind; lines: string[] }>()), set = (v: Partial<typeof d>) => setD({ ...d, ...v });
  const rows = d.lines.split('\n').map((x) => x.replaceAll('\t', ' | ').trim()).filter(Boolean), now = { layout: d.layout, chart: d.chart, summary: d.summary, overlayText: rows, characters: d.characters, advice: s.advice && { ...s.advice, idea: d.idea } }, bad = d.layout === 'auto' ? '' : pageProblem(now, d.characters.length), help = d.layout === 'auto' || d.layout === 'screen' ? null : LINES[d.layout];
  const est = estimateMs(s.narration) / 1000, tight = d.seconds !== '' && Number(d.seconds) < est;
  const pick = (to: Layout | 'auto') => { if (to === d.layout) return; kept.current.set(d.layout, { chart: d.chart, lines: rows }); const old = kept.current.get(to), n = to === 'auto' ? { chart: d.chart, lines: rows } : old ?? convert({ layout: d.layout, chart: d.chart, note: d.note, overlayText: rows, advice: s.advice }, to); set({ layout: to, chart: n.chart, lines: n.lines.join('\n') }); };
  const save = async () => {
    // 換版面後，原本的內容留作備選，之後可以換回來
    const was = d.layout !== s.layout && s.layout !== 'auto' && s.overlayText.length ? { layout: s.layout, chart: s.chart, lines: s.overlayText } : s.advice?.other ?? null, idea = d.idea.trim();
    const advice = s.advice || was || idea ? { why: d.layout === s.layout ? s.advice?.why ?? '' : '', idea, lack: s.advice?.lack ?? '', other: was } : null;
    const n = await op({ op: 'shot', id: s.id, patch: { layout: d.layout, chart: d.chart, summary: d.summary, note: d.note, overlayText: rows, ...(JSON.stringify(advice) !== JSON.stringify(s.advice) && { advice }), characters: d.characters, durationMs: d.seconds === '' ? null : Math.round(Number(d.seconds) * 1000) } }); if (!n) return false;
    toast(s.storyboardStatus === 'approved' && n.shots.find((x) => x.id === s.id)?.storyboardStatus !== 'approved' ? `已儲存，${s.id} 內容有改動，退回待審核` : '已儲存');
  };
  return (
    <Dialog wide title={`修改 ${s.id}`} submit="儲存" onClose={onClose} onSubmit={save}>
      <p className="small muted wrap">旁白：{s.narration || '沒有旁白'}　（要改旁白請到「講稿」）</p>
      <div className="cols c2"><div className="stack">
        <Field label="主題（必填）"><input type="text" data-focus maxLength={200} placeholder="這一頁要講的一件事" value={d.summary} onChange={(e) => set({ summary: e.target.value })} /></Field>
        <Field label="說明與素材" hint="想呈現什麼、要用的數據、表格、檔名或動作，直接寫在這裡。AI 會依這段選版面，不會改動你寫的內容。"><textarea rows={6} maxLength={4000} value={d.note} onChange={(e) => set({ note: e.target.value })} /></Field>
      </div><div className="stack sm"><ShotFrame shot={now} media={mediaOf(p.folder, s, d.layout)} palette={p.snapshot.style?.palette} fonts={p.snapshot.fonts} characters={p.snapshot.characters} src={(f) => snapFile(p.folder, f)} />{bad ? <p className="err" role="status">{bad}</p> : <p className="small muted">{d.layout === 'auto' ? '儲存後按「AI 建議」，由 AI 選版面並整理內容。' : isPage(d) ? '成片會依旁白逐項出現。' : isDrawn(d) ? '虛線範圍由 AI 製作動畫，在「樣片」產生。' : ''}</p>}</div></div>
      <fieldset><legend>版面</legend><div className="layouts">{(['auto', ...Object.keys(LAYOUTS)] as (Layout | 'auto')[]).map((k) => <label key={k} className={d.layout === k ? 'on' : ''}><input type="radio" name="layout" checked={d.layout === k} onChange={() => pick(k)} /><span><strong>{k === 'auto' ? 'AI 決定' : LAYOUTS[k].name}</strong><small>{k === 'auto' ? '依說明選最適合的' : LAYOUTS[k].use}</small></span></label>)}</div></fieldset>
      {d.layout === 'chart' && <Field label="圖表種類"><select value={d.chart} onChange={(e) => set({ chart: e.target.value as ChartKind })}>{Object.entries(CHARTS).map(([k, t]) => <option key={k} value={k}>{t}</option>)}</select></Field>}
      {help && <Field label={help[0]} hint={help[1]}><textarea rows={Math.min(9, Math.max(3, rows.length + 1))} placeholder={help[2]} value={d.lines} onChange={(e) => set({ lines: e.target.value })} /></Field>}
      {d.layout === 'screen' && <p className="small muted">要在錄影上加文字、框線或放大，請儲存後按「選擇錄影」。</p>}
      {isDrawn(d) && <Field label="動畫呈現方式（可不填）" hint="AI 建議的作法，可以直接修改。留空時依主題與說明製作。"><textarea rows={3} maxLength={600} value={d.idea} onChange={(e) => set({ idea: e.target.value })} /></Field>}
      <details className="more"><summary>更多設定（選填）<span className="small muted">　角色、長度</span></summary><div className="stack">
        {p.snapshot.characters.length > 0 && <fieldset><legend>角色、表情與姿勢</legend><p className="small muted">旁白用「{speakerOf(p.snapshot.characters, d)?.name}」的聲音。{d.characters.length ? '有多個角色時，由第一個勾選的角色說話。' : '沒有勾選角色時，由專案第一個選取的角色旁白。'}成片中角色會眨眼，說話的角色會跟著旁白動嘴；手勢選「自動」時，由說話的角色依表情做手勢。內建的 3D 角色也會這些動作；自己上傳圖片的角色沒有手勢，可以在「設定 → 角色」加上姿勢，這裡就能選；全身人物在「文字加動畫」「圖片」「螢幕錄影」不會出現；補上閉眼與嘴型的圖才會眨眼、動嘴。</p><div className="row" style={{ gap: 20 }}>{p.snapshot.characters.map((c) => { const on = d.characters.find((x) => x.characterId === c.id); return <span className="row" key={c.id} style={on && c.poses?.length ? { flexBasis: '100%' } : undefined}><label className="check"><input type="checkbox" checked={!!on} onChange={() => set({ characters: on ? d.characters.filter((x) => x !== on) : [...d.characters, { characterId: c.id, expression: facesOf(c)[0].name, ...(!c.expressions.some((e) => e.image) && c.body === 'full' && c.poses?.[0] && { pose: c.poses[0].name }) }] })} />{c.name}</label>{on && !!c.poses?.length && <PosePick c={c} on={on} narration={s.narration} change={(v) => set({ characters: d.characters.map((x) => (x === on ? v : x)) })} />}{on && (!on.pose || on.turns?.some((t) => !t.pose)) && <select style={{ width: 'auto' }} aria-label={`${c.name}的表情`} value={on.expression} onChange={(e) => set({ characters: d.characters.map((x) => (x === on ? { ...x, expression: e.target.value } : x)) })}>{facesOf(c).map((x) => <option key={x.name}>{x.name}</option>)}</select>}{on && !on.pose && canGesture(c.expressions.find((x) => x.name === on.expression)) && <select style={{ width: 'auto' }} aria-label={`${c.name}的手勢`} value={on.gesture ?? ''} onChange={(e) => set({ characters: d.characters.map((x) => (x === on ? { ...x, gesture: (e.target.value || undefined) as Gesture | undefined } : x)) })}><option value="">手勢：自動</option>{Object.entries(GESTURES).map(([k, t]) => <option key={k} value={k}>{t}</option>)}</select>}</span>; })}</div></fieldset>}
        <div className="cols c3"><Field label="長度（秒）" hint={tight ? <span className="err">旁白約需 {est} 秒</span> : `留空就依旁白，目前約 ${est} 秒`}><input type="number" min={1} max={120} step={0.5} value={d.seconds} onChange={(e) => set({ seconds: e.target.value })} /></Field></div></div></details>
    </Dialog>
  );
}

/** 角色的姿勢，以及說到哪一句時換姿勢 */
function PosePick({ c, on, narration, change }: { c: Character; on: CastPick; narration: string; change(v: CastPick): void }) {
  const T = on.turns ?? [], L = phrasesOf(narration), P = c.poses ?? [], turns = (v: typeof T) => change({ ...on, turns: v.length ? v : undefined }), last = T.at(-1)?.pose ?? on.pose ?? '';
  const names = (first: string) => <><option value="">{first}</option>{P.map((x) => <option key={x.name}>{x.name}</option>)}</>, use = P.find((x) => x.name === on.pose)?.use;
  /** 綁定的詞落在哪一句 */
  const at = (t: (typeof T)[number]) => { const n = placeIn(narration, t.word); return n < 0 ? -1 : L.findLastIndex((x) => x.pos <= n); }, rest = L.slice(1).filter((_, i) => !T.some((t) => at(t) === i + 1));
  return <span className="stack sm" style={{ flexBasis: '100%' }}>
    <span className="row"><select style={{ width: 'auto' }} aria-label={`${c.name}的姿勢`} value={on.pose ?? ''} onChange={(e) => change({ ...on, pose: e.target.value || undefined, gesture: undefined })}>{names('姿勢：用表情的圖')}</select>{use && <span className="small muted">{use}</span>}</span>
    {T.map((t, i) => { const k = at(t); return <span className="row small" key={i}>說到
      <select style={{ width: 'auto', maxWidth: '16em' }} aria-label={`${c.name}第 ${i + 1} 次換姿勢的時間`} value={k} onChange={(e) => turns(T.map((x, j) => (j === i ? { ...x, word: { pos: L[Number(e.target.value)].pos, text: L[Number(e.target.value)].text.slice(0, 12) } } : x)))}>{k < 0 && <option value={-1}>「{t.word.text}」已不在旁白中</option>}{L.map((x, j) => <option key={x.pos} value={j}>{x.text}</option>)}</select>時換成
      <select style={{ width: 'auto' }} aria-label={`${c.name}第 ${i + 1} 次換成的姿勢`} value={t.pose} onChange={(e) => turns(T.map((x, j) => (j === i ? { ...x, pose: e.target.value } : x)))}>{names('表情的圖')}</select>
      <button type="button" className="btn sm ghost" aria-label={`移除${c.name}第 ${i + 1} 次換姿勢`} onClick={() => turns(T.filter((_, j) => j !== i))}>移除</button></span>; })}
    {rest.length > 0 && T.length < 6 && <span><button type="button" className="btn sm" onClick={() => turns([...T, { word: { pos: rest[0].pos, text: rest[0].text.slice(0, 12) }, pose: P.find((x) => x.name !== last)?.name ?? '' }])}>途中換姿勢</button></span>}
  </span>;
}

function SourcesDialog({ s, onClose }: { s: Shot; onClose(): void }) {
  const { attempt } = useApp(), { op } = useProject(), blank = (claim = ''): SourceRef => ({ id: newId(), claim, url: '', quote: '', calc: '', verifiedByHuman: false }), need = numberIssues(s).filter((x) => x.kind === 'none');
  const [L, setL] = useState<SourceRef[]>(() => (s.sources.length ? s.sources : need.length ? need.map((x) => blank(x.n)) : [blank()])), [links, setLinks] = useState<Record<string, LinkCheck | 'busy'>>({});
  const set = (i: number, v: Partial<SourceRef>) => setL(L.map((x, k) => (k === i ? { ...x, ...v } : x)));
  const check = async (x: SourceRef) => { setLinks((l) => ({ ...l, [x.id]: 'busy' })); const r = await attempt(() => api<LinkCheck>('POST', 'link', { url: x.url, quote: x.quote })); setLinks((l) => { const n = { ...l }; if (r) n[x.id] = r; else delete n[x.id]; return n; }); };
  return (
    <Dialog wide title={`${s.id} 的出處`} submit="儲存" onClose={onClose} onSubmit={async () => (await op({ op: 'sources', id: s.id, sources: L.filter((x) => x.claim.trim() || x.url.trim() || x.quote.trim()) }, '已儲存出處')) ?? false}>
      <p className="small muted">選填。有事實或數字想附上依據時再填；填了之後，導演台會比對數字與原文是否一致。改過的出處需要重新求證。</p>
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
