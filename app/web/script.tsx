import { useRef, useState } from 'react';
import { durationOf, estimateMs, scriptRules } from '../shared/rules.ts';
import type { Shot } from '../shared/types.ts';
import { useProject, when } from './api.ts';
import { AskDialog, type AskKind, SendNote, useAiFor } from './jobs.tsx';
import { NextButton } from './project.tsx';
import { AutoText, Dialog, Empty, Field, Head, Icon, newId } from './ui.tsx';

export function ScriptPage() {
  const { p, op, jobs } = useProject(), [ask, setAsk] = useState<AskKind | null>(null), [paste, setPaste] = useState(false), [lock, setLock] = useState(false), done = p.finalized, rules = scriptRules(p), open = rules.filter((r) => r.ok === false);
  const chapters = (items: typeof p.chapters) => op({ op: 'chapters', items });
  return <>
    <Head title="講稿" desc="貼上文稿，AI 會切成分鏡並建議每個分鏡的呈現方式。AI 的建議要你接受才會寫入。">{done ? <button className="btn" onClick={() => op({ op: 'finalize', on: false }, '已解除定稿')}>解除定稿</button> : <><button className={`btn ${p.shots.some((s) => s.narration) ? '' : 'pri'}`} onClick={() => setPaste(true)}>貼上文稿</button><button className="btn" onClick={() => setAsk({ kind: 'draft' })}>AI 產生草稿</button><button className="btn pri" disabled={!p.shots.some((s) => s.narration)} onClick={() => setLock(true)}>定稿</button></>}</Head>
    {done && <div className="note good" style={{ marginBottom: 16 }}>講稿已於 {when(p.finalizedAt!)} 定稿，AI 不能更動。解除定稿後修改的段落，對應的分鏡會退回待審核。</div>}
    <div className="cols main-side">
      <section>{!p.shots.length && !done && <Empty><p>還沒有講稿。可以請 AI 寫草稿、貼上現成的文稿讓 AI 切成分鏡，或在下方逐段新增。</p></Empty>}
        {p.chapters.map((c, i) => { const L = p.shots.filter((s) => s.chapterId === c.id); return <div key={c.id} style={{ paddingTop: 14 }}>
          <div className="row" style={{ flexWrap: 'nowrap', paddingBottom: 8 }}><AutoText aria-label="章節名稱" style={{ fontWeight: 700, fontSize: 17 }} value={c.name} save={(name) => void chapters(p.chapters.map((x) => (x.id === c.id ? { ...x, name } : x)))} />
            <button className="btn icon ghost" aria-label={`${c.name} 上移`} disabled={!i} onClick={() => chapters(p.chapters.with(i, p.chapters[i - 1]).with(i - 1, c))}><Icon name="up" /></button><button className="btn icon ghost" aria-label={`${c.name} 下移`} disabled={i === p.chapters.length - 1} onClick={() => chapters(p.chapters.with(i, p.chapters[i + 1]).with(i + 1, c))}><Icon name="down" /></button>
            {!L.length && p.chapters.length > 1 && <button className="btn sm ghost" onClick={() => chapters(p.chapters.filter((x) => x !== c))}>移除章節</button>}</div>
          {L.map((s) => <Para key={s.id} s={s} busy={jobs.some((j) => j.state === 'running' && 'id' in j.input && j.input.id === s.id)} ask={() => setAsk({ kind: 'rewrite', id: s.id })} />)}
          {!done && <button className="btn sm ghost" onClick={() => op({ op: 'addShot', chapterId: c.id })}>＋ 新增一段</button>}</div>; })}
        <button className="btn sm" style={{ marginTop: 16 }} onClick={() => chapters([...p.chapters, { id: newId(), name: '新章節' }])}>新增章節</button></section>
      <aside className="panel"><h2 style={{ paddingBottom: 8 }}>講稿規則</h2>{rules.map((r) => <div className="rule" key={r.rule}><span className={`st ${r.ok === null ? 'muted' : r.ok ? 'approved' : 'needs_changes'}`}><Icon name={r.ok === null ? 'unknown' : r.ok ? 'approved' : 'needs_changes'} /><span className="sr">{r.ok === null ? '未判斷' : r.ok ? '符合' : '需要注意'}</span></span><div><strong>{r.rule}</strong><p className="small muted wrap">{r.text}</p></div></div>)}
        <button className="btn sm" style={{ marginTop: 8 }} disabled={!p.shots.some((s) => s.narration) || jobs.some((j) => j.state === 'running' && j.input.kind === 'check')} onClick={() => setAsk({ kind: 'check' })}>AI 檢查講稿</button>{p.aiCheck && <p className="small muted" style={{ marginTop: 6 }}>上次 AI 檢查：{when(p.aiCheck.at)}</p>}</aside>
    </div>
    <NextButton to="storyboard" />
    {ask && <AskDialog ask={ask} onClose={() => setAsk(null)} />}
    {paste && <PasteDialog onClose={() => setPaste(false)} />}
    {lock && <Dialog title="講稿定稿" submit="定稿" onClose={() => setLock(false)} onSubmit={async () => (await op({ op: 'finalize', on: true }, '已定稿')) ?? false}><p>定稿後 AI 不能更動講稿，分鏡就可以開始審核。</p>{open.length > 0 && <div className="note stack sm"><strong>還有 {open.length} 條規則需要注意</strong><ul>{open.map((r) => <li key={r.rule} className="small">{r.rule}</li>)}</ul><p className="small">仍然可以定稿；但有未求證數字的分鏡不能審核通過。</p></div>}</Dialog>}
  </>;
}

function PasteDialog({ onClose }: { onClose(): void }) {
  const { p, op, startJob } = useProject(), { unpaid } = useAiFor('split'), has = p.shots.some((s) => s.narration.trim()), [text, setText] = useState(''), [ai, setAi] = useState(true), [replace, setReplace] = useState(false), [note, setNote] = useState(''), long = ai && text.length > 12000;
  return <Dialog wide title="貼上文稿" submit={ai ? '開始切分鏡' : '匯入'} disabled={!text.trim() || long || (ai && unpaid)} onClose={onClose} onSubmit={async () => (ai ? startJob({ kind: 'split', text, note, replace: has && replace }) : (await op({ op: 'pasteScript', text }, '已匯入')) ?? false)}>
    <Field label="文稿內容" hint={long ? <span className="err">一次最多 12,000 字，目前 {text.length.toLocaleString()} 字。請分次貼上，後面的部分選「加在最後」。</span> : ai ? '可以連同標題、畫面指示、表格與數據一起貼上，AI 會分辨哪些要唸出來。' : undefined}><textarea rows={12} data-focus value={text} onChange={(e) => setText(e.target.value)} /></Field>
    <fieldset className="stack sm"><legend>切分方式</legend>
      <label className="check"><input type="radio" name="cut" checked={ai} onChange={() => setAi(true)} />由 AI 切成分鏡，並決定每個分鏡的呈現方式</label>
      <label className="check"><input type="radio" name="cut" checked={!ai} onChange={() => setAi(false)} />只依換行切段，不使用 AI（超過約 12 秒的段落會依句子拆開，加在現有講稿最後）</label></fieldset>
    {ai && has && <fieldset className="stack sm"><legend>目前已有 {p.shots.length} 個分鏡</legend>
      <label className="check"><input type="radio" name="put" checked={!replace} onChange={() => setReplace(false)} />加在最後</label>
      <label className="check"><input type="radio" name="put" checked={replace} onChange={() => setReplace(true)} />取代目前的講稿與分鏡（原內容會移到專案的 trash 資料夾）</label></fieldset>}
    {ai && <><Field label="額外要求（可不填）"><input type="text" maxLength={500} placeholder="例：規格比較都用表格" value={note} onChange={(e) => setNote(e.target.value)} /></Field>
      <p className="small muted">切好後會先給你看預覽。旁白保留原文，AI 只決定從哪裡切、用什麼版面；採用後再由你逐一檢查與修改。</p><SendNote kind="split" /></>}
  </Dialog>;
}

function Para({ s, busy, ask }: { s: Shot; busy: boolean; ask(): void }) {
  const { p, op } = useProject(), at = useRef(0), long = estimateMs(s.narration) > durationOf(s) || estimateMs(s.narration) > 15000, i = p.shots.indexOf(s), box = useRef<HTMLLabelElement>(null);
  // 拆段前先讓編輯中的文字存檔，游標位置才會對應
  const split = async () => { const t = box.current?.querySelector('textarea'); at.current = t?.selectionStart ?? 0; const lead = t ? t.value.length - t.value.trimStart().length : 0; if (t && t.value.trim() !== s.narration) await op({ op: 'narration', id: s.id, text: t.value }); await op({ op: 'splitShot', id: s.id, at: at.current - lead }, '已拆成兩段'); };
  return (
    <div className="para"><div><strong className="tc">{s.id}</strong><div className={`small tc ${long ? 'st needs_changes' : 'muted'}`}>約 {estimateMs(s.narration) / 1000} 秒</div>
      <div className="row" style={{ gap: 0 }}><button className="btn icon ghost" aria-label={`${s.id} 上移`} disabled={!i} onClick={() => op({ op: 'moveShot', id: s.id, to: i - 1 })}><Icon name="up" /></button><button className="btn icon ghost" aria-label={`${s.id} 下移`} disabled={i === p.shots.length - 1} onClick={() => op({ op: 'moveShot', id: s.id, to: i + 1 })}><Icon name="down" /></button></div></div>
      <label ref={box}><span className="sr">{s.id} 旁白</span><AutoText multiline readOnly={p.finalized || busy} value={s.narration} placeholder="這一段要說什麼" save={(text) => void op({ op: 'narration', id: s.id, text })} /></label>
      {p.finalized ? <span /> : <div className="stack sm"><button className="btn sm" disabled={!s.narration || busy} onClick={ask}>{busy && <span className="spin" />}AI 建議</button><button className="btn sm ghost" disabled={!s.narration} title="把游標放在要拆開的位置再按" onMouseDown={(e) => e.preventDefault()} onClick={split}>從游標處拆開</button><button className="btn sm ghost" onClick={() => op({ op: 'deleteShot', id: s.id }, `已刪除 ${s.id}，備份在 trash 資料夾`)}>刪除</button></div>}</div>
  );
}
