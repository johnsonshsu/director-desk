// 範本：匯出、匯入、套用。範本不含講稿、出處、成片與 API KEY
import { useCallback, useEffect, useState } from 'react';
import type { Applied, AppState, TemplateInfo, TemplatePart } from '../shared/types.ts';
import { api, useApp, useProject, when } from './api.ts';
import { Dialog, Empty, Field, Head, pickFile } from './ui.tsx';

export const PART_NAMES: Record<TemplatePart, string> = { structure: '章節與分鏡結構', style: '風格', fonts: '字體', characters: '角色', bounds: '專案邊界與規則', animations: '動畫元件', audio: '音效與音樂' };
const ORDER = Object.keys(PART_NAMES) as TemplatePart[];
const sizeOf = (n: number) => (n < 1024 * 1024 ? `${Math.max(1, Math.round(n / 1024))} KB` : `${(n / 1024 / 1024).toFixed(1)} MB`);

/** 這個範本有哪些內容；沒有的項目不能勾選 */
export const partsIn = (t: TemplateInfo) => ORDER.filter((k) => (k === 'characters' ? !!t.characters || !!t.noCharacters : !!t[k]));
const about = (t: TemplateInfo, k: TemplatePart): string => {
  switch (k) {
    case 'structure': return `${t.structure!.chapters.join(' → ')}${t.structure!.shots ? `；${t.structure!.shots} 個分鏡的畫面設計（不含旁白）` : ''}`;
    case 'style': return t.style!.name;
    case 'fonts': return t.fonts!.map((f) => `${f.name}${f.file ? '（附字體檔）' : ''}`).join('、');
    case 'characters': return t.characters?.map((c) => c.name).join('、') ?? '不使用角色';
    case 'bounds': return `不可跨過 ${t.bounds!.never.length} 條、可自由發揮 ${t.bounds!.free.length} 條、規則 ${t.bounds!.rules.length} 條`;
    case 'animations': return `${t.animations!.length} 個，給 AI 撰寫動畫時參考`;
    case 'audio': { const n = t.audio!.filter((a) => a.file).length; return `${t.audio!.map((a) => a.name).join('、')}${n ? `（${n === t.audio!.length ? '附音檔' : `${n} 個附音檔`}）` : '（只有清單）'}`; }
  }
};
export const Notes = ({ L }: { L: string[] }) => <ul className="stack sm">{L.map((n) => <li className="note small" key={n}>{n}</li>)}</ul>;

export async function importTemplate(attempt: <T>(fn: () => Promise<T>) => Promise<T | null>) {
  const [f] = await pickFile('.dtpl'); return f ? attempt(() => api<TemplateInfo>('POST', 'templates/import', f)) : null;
}

/** 套用範本可能新增角色、風格、字體或音檔，要更新畫面上的素材庫 */
export const refreshLibrary = async (setState: (s: AppState) => void) => setState(await api<AppState>('GET', 'state'));

export function TemplateDetail({ t }: { t: TemplateInfo }) {
  return <div className="stack">{t.note && <p className="wrap">{t.note}</p>}
    <dl className="dl"><dt>影片類型</dt><dd>{t.type}</dd>{partsIn(t).map((k) => <div key={k} style={{ display: 'contents' }}><dt>{PART_NAMES[k]}</dt><dd>{about(t, k)}{k === 'style' && <span className="sw" style={{ height: 14, maxWidth: 220 }} aria-hidden="true">{(['main', 'light', 'deep', 'paper', 'accent', 'ink'] as const).map((c) => <i key={c} style={{ background: t.style!.palette[c] }} />)}</span>}</dd></div>)}
      {!!t.audio?.some((a) => a.license) && <><dt>音檔授權</dt><dd className="small">{t.audio.filter((a) => a.license).map((a) => `${a.name}：${a.license}`).join('；')}</dd></>}</dl></div>;
}

/** off 說明某一項為什麼不能套用 */
export function ApplyParts({ t, parts, set, off = {} }: { t: TemplateInfo; parts: TemplatePart[]; set(p: TemplatePart[]): void; off?: Partial<Record<TemplatePart, string>> }) {
  return <fieldset className="parts"><legend>要套用的內容</legend>{partsIn(t).map((k) => <label className="check" key={k}><input type="checkbox" disabled={!!off[k]} checked={!off[k] && parts.includes(k)} onChange={(e) => set(e.target.checked ? [...parts, k] : parts.filter((x) => x !== k))} /><span>{PART_NAMES[k]}<br /><span className="small muted wrap">{off[k] ?? about(t, k)}</span></span></label>)}</fieldset>;
}

export function TemplatesPage() {
  const { attempt, toast, setState } = useApp(), { p, reload } = useProject(), [list, setList] = useState<TemplateInfo[] | null>(null), [cur, setCur] = useState(''), [use, setUse] = useState<TemplateInfo | null>(null), [out, setOut] = useState(false), [drop, setDrop] = useState<TemplateInfo | null>(null), [notes, setNotes] = useState<string[]>([]);
  const load = useCallback(async () => { const L = await attempt(() => api<TemplateInfo[]>('GET', 'templates')); if (L) setList(L); return L; }, [attempt]);
  useEffect(() => { void load(); }, [load]);
  const t = list?.find((x) => x.id === cur) ?? list?.find((x) => x.name === p.type) ?? list?.[0], group = (title: string, L: TemplateInfo[]) => L.length > 0 && <div className="stack sm"><h3>{title}</h3><div className="tpls">{L.map((x) => <button key={x.id} aria-pressed={x === t} onClick={() => setCur(x.id)}><strong className="wrap">{x.name}</strong><span className="small muted">{x.error ? '無法讀取' : x.builtin ? x.note : `${x.type}・${when(x.createdAt)}・${sizeOf(x.size)}`}</span></button>)}</div></div>;
  return <>
    <Head title="範本" desc="把這個專案的設定存成範本檔，之後的影片直接套用，也能交給別人使用。"><button className="btn" onClick={async () => { const n = await importTemplate(attempt); if (n) { await load(); setCur(n.id); toast(`已匯入「${n.name}」，確認內容後再套用`); } }}>匯入範本</button><button className="btn pri" onClick={() => setOut(true)}>匯出成範本</button></Head>
    {!list || !t ? <p className="row"><span className="spin" />讀取中…</p> : <div className="cols" style={{ gridTemplateColumns: 'repeat(auto-fit, minmax(min(100%, 300px), 1fr))', alignItems: 'start' }}>
      <div className="stack">{group('標準範本', list.filter((x) => x.builtin))}{group('我的範本', list.filter((x) => !x.builtin))}{list.every((x) => x.builtin) && <Empty><p>還沒有自己的範本。按「匯出成範本」，就能把這個專案的設定留給下一支影片。</p></Empty>}</div>
      <section className="panel stack" aria-label="範本內容"><h2 className="wrap">{t.name}</h2>{t.error ? <p className="err">{t.error}</p> : <TemplateDetail t={t} />}
        <div className="row">{!t.error && <button className="btn pri" onClick={() => setUse(t)}>套用到這個專案</button>}{!t.builtin && !t.error && <a className="btn" href={`/files/template/${t.id}`} download={`${t.name.replace(/[\\/:*?"<>|]/g, '_')}.dtpl`}>下載範本檔</a>}{!t.builtin && <button className="btn ghost" onClick={() => setDrop(t)}>刪除</button>}</div></section></div>}
    {out && <ExportDialog onClose={() => setOut(false)} onDone={async (n) => { await load(); setCur(n.id); toast(`已建立範本「${n.name}」`); }} />}
    {use && <ApplyDialog t={use} onClose={() => setUse(null)} onDone={async (r) => { await refreshLibrary(setState); await reload(); setNotes(r.notes); toast(`已套用「${use.name}」`); }} />}
    {notes.length > 0 && <Dialog title="已套用，還有事要處理" onClose={() => setNotes([])}><Notes L={notes} /></Dialog>}
    {drop && <Dialog title={`刪除範本「${drop.name}」`} submit="刪除" danger onClose={() => setDrop(null)} onSubmit={async () => { const L = await attempt(() => api<TemplateInfo[]>('DELETE', `templates/${drop.id}`)); if (!L) return false; setList(L); setCur(''); toast('已刪除，備份在設定資料夾的 trash'); }}><p>已經套用過這個範本的專案不受影響。</p></Dialog>}
  </>;
}

function ApplyDialog({ t, onClose, onDone }: { t: TemplateInfo; onClose(): void; onDone(r: Applied): Promise<void> }) {
  const { attempt } = useApp(), { p } = useProject(), off: Partial<Record<TemplatePart, string>> = p.shots.length ? { structure: '這個專案已經有分鏡，不能套用' } : {}, [parts, setParts] = useState(partsIn(t).filter((k) => !off[k]));
  return <Dialog title={`套用「${t.name}」`} submit="套用" disabled={!parts.length} onClose={onClose} onSubmit={async () => { const r = await attempt(() => api<Applied>('POST', `templates/${t.id}/apply`, { folder: p.folder, parts })); if (!r) return false; await onDone(r); }}>
    <ApplyParts t={t} parts={parts} set={setParts} off={off} />
    <p className="small muted">風格、字體與背景音樂會取代目前的選擇；角色、邊界與規則會加到現有內容。講稿與分鏡內容不會變動。套用前會自動存一版，可以隨時還原。</p>
    {p.shots.some((s) => s.proofStatus === 'approved') && (parts.includes('style') || parts.includes('fonts') || parts.includes('characters')) && <div className="note small">風格、字體或角色改變後，已校對的分鏡要重新校對。</div>}
  </Dialog>;
}

function ExportDialog({ onClose, onDone }: { onClose(): void; onDone(t: TemplateInfo): Promise<void> }) {
  const { state, attempt } = useApp(), { p } = useProject(), n = p.snapshot, used = new Set([p.music.pick?.id, ...p.shots.flatMap((s) => (s.sfx ?? []).map((c) => c.id))]), sounds = state.library.audio.filter((a) => used.has(a.id)), anims = p.shots.filter((s) => (s.visualType === 'animation' && s.media.picture) || s.component).length;
  const own = n.fonts ? [...new Map(Object.values(n.fonts).filter((f) => f.file).map((f) => [f.id, f])).values()] : [], missing = own.filter((f) => !(state.library.fonts.find((x) => x.id === f.id)?.license || f.license).trim());
  const has: Record<TemplatePart, string> = { structure: `${p.chapters.length} 個章節${p.shots.length ? `、${p.shots.length} 個分鏡的畫面設計` : ''}`, style: n.style?.name ?? '', fonts: n.fonts ? [...new Set(Object.values(n.fonts).map((f) => f.name))].join('、') : '', characters: p.noCharacters ? '不使用角色' : n.characters.map((c) => c.name).join('、'), bounds: `${p.bounds.never.length + p.bounds.free.length + p.bounds.rules.length} 條`, animations: anims ? `${anims} 個；旁白用詞會換成編號，但畫面上的文字會留在程式裡` : '', audio: sounds.length ? sounds.map((a) => a.name).join('、') : '' };
  const [name, setName] = useState(`${p.name}範本`.slice(0, 80)), [note, setNote] = useState(''), [parts, setParts] = useState(ORDER.filter((k) => has[k])), [fontFiles, setFF] = useState(false), [audioFiles, setAF] = useState(false);
  return <Dialog title="匯出成範本" submit="建立範本" disabled={!name.trim() || !parts.length} onClose={onClose} onSubmit={async () => { const t = await attempt(() => api<TemplateInfo>('POST', 'templates/export', { folder: p.folder, name, note, parts, fontFiles: fontFiles && parts.includes('fonts'), audioFiles: audioFiles && parts.includes('audio') })); if (!t) return false; await onDone(t); }}>
    <Field label="範本名稱"><input type="text" data-focus maxLength={80} value={name} onChange={(e) => setName(e.target.value)} /></Field>
    <Field label="說明（可不填）"><textarea rows={2} maxLength={500} value={note} onChange={(e) => setNote(e.target.value)} placeholder="例：給新進同仁的系統教學，旁白口吻親切" /></Field>
    <fieldset className="parts"><legend>包含的內容</legend>{ORDER.map((k) => <div key={k}><label className="check"><input type="checkbox" disabled={!has[k]} checked={parts.includes(k)} onChange={(e) => setParts(e.target.checked ? [...parts, k] : parts.filter((x) => x !== k))} /><span>{PART_NAMES[k]}<br /><span className="small muted wrap">{has[k] || '這個專案沒有'}</span></span></label>
      {k === 'fonts' && own.length > 0 && parts.includes('fonts') && <label className="check" style={{ marginLeft: 26 }}><input type="checkbox" checked={fontFiles} disabled={missing.length > 0} onChange={(e) => setFF(e.target.checked)} /><span className="small">附上字體檔。我確認授權允許散布<br /><span className="muted wrap">{missing.length ? <>「{missing.map((f) => f.name).join('、')}」還沒填授權。<a href="#/settings/fonts">前往字體設定</a></> : own.map((f) => `${f.name}：${state.library.fonts.find((x) => x.id === f.id)?.license || f.license}`).join('；')}</span></span></label>}
      {k === 'audio' && sounds.length > 0 && parts.includes('audio') && <label className="check" style={{ marginLeft: 26 }}><input type="checkbox" checked={audioFiles} onChange={(e) => setAF(e.target.checked)} /><span className="small">附上音檔。我確認授權允許散布<br /><span className="muted wrap">{sounds.map((a) => `${a.name}：${a.license || '未填授權'}`).join('；')}</span></span></label>}</div>)}</fieldset>
    <p className="small muted">講稿、出處、說明與素材、畫面文字、人聲、成片、API KEY 與連線設定不會放進範本。分鏡的主題、版面與呈現方式會保留，交給別人之前請先看過。</p>
  </Dialog>;
}
