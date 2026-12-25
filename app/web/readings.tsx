// 破音字：用注音指定某個詞的讀音，整個專案共用
import { useRef, useState } from 'react';
import { applyReadings, cleanReading, SYMBOLS, typed } from '../shared/readings.ts';
import type { Reading } from '../shared/types.ts';
import { useProject } from './api.ts';
import { Dialog } from './ui.tsx';

type Row = Reading & { id: number };
export function ReadingsDialog({ onClose }: { onClose(): void }) {
  const { p, op } = useProject(), next = useRef(p.readings.length + 1), [rows, setRows] = useState<Row[]>(() => (p.readings.length ? p.readings.map((r, id) => ({ ...r, id })) : [{ word: '', zhuyin: '', id: 0 }])), [focus, setFocus] = useState(rows.at(-1)!.id), [shown, setShown] = useState(false), refs = useRef(new Map<number, HTMLInputElement>());
  const set = (id: number, v: Partial<Reading>) => setRows((L) => L.map((r) => (r.id === id ? { ...r, ...v } : r)));
  const filled = rows.filter((r) => r.word.trim() || r.zhuyin.trim());
  const problem = (r: Row) => { if (!filled.includes(r)) return ''; try { const w = cleanReading(r).word; return filled.some((x) => x.id !== r.id && x.word.trim() === w) ? `「${w}」重複了` : ''; } catch (e) { return (e as Error).message; } };
  const used = (r: Row) => { const w = r.word.trim(); return w ? p.shots.filter((s) => applyReadings(s.narration, filled.map((x) => ({ word: x.word.trim(), zhuyin: x.zhuyin })).filter((x) => x.word)).some((x) => x.zhuyin !== undefined && x.text === w)).map((s) => s.id) : []; };
  /** 在游標處插入注音符號 */
  const press = (c: string) => {
    const el = refs.current.get(focus), r = rows.find((x) => x.id === focus); if (!el || !r) return;
    const a = el.selectionStart ?? r.zhuyin.length, b = el.selectionEnd ?? a;
    set(focus, { zhuyin: r.zhuyin.slice(0, a) + c + r.zhuyin.slice(b) });
    requestAnimationFrame(() => { el.focus(); el.setSelectionRange(a + c.length, a + c.length); });
  };
  const add = () => { const id = next.current++; setRows([...rows, { word: '', zhuyin: '', id }]); setFocus(id); };
  return <Dialog wide title="破音字" submit="儲存" onClose={onClose} onSubmit={async () => {
    if (rows.some(problem)) { setShown(true); return false; }
    return !!(await op({ op: 'readings', items: filled.map(({ word, zhuyin }) => ({ word, zhuyin })) }, '破音字已儲存'));
  }}>
    <p className="small muted">Azure 與 BreezyVoice 會照這裡的注音唸，整個專案共用；Qwen3-TTS 與自己錄音不受影響。請輸入整個詞，例如「長大」，不要只輸入「長」，才不會改到其他詞。</p>
    <ul className="readings">{rows.map((r, i) => { const bad = shown ? problem(r) : '', at = used(r), one = [...r.word.trim()].length === 1; return <li key={r.id}>
      <input type="text" aria-label={`第 ${i + 1} 個詞`} placeholder="長大" maxLength={12} value={r.word} data-focus={i === rows.length - 1 || undefined} autoFocus={r.id === focus} onChange={(e) => set(r.id, { word: e.target.value })} />
      <input type="text" aria-label={`第 ${i + 1} 個詞的注音`} placeholder="ㄓㄤˇ ㄉㄚˋ" maxLength={100} spellCheck={false} autoComplete="off" aria-invalid={!!bad || undefined} ref={(el) => { if (el) refs.current.set(r.id, el); else refs.current.delete(r.id); }} value={r.zhuyin} onFocus={() => setFocus(r.id)} onChange={(e) => { const el = e.target, pos = el.selectionStart, ime = (e.nativeEvent as InputEvent).isComposing; set(r.id, { zhuyin: ime ? el.value : typed(el.value) }); if (!ime) requestAnimationFrame(() => el.setSelectionRange(pos, pos)); }} onCompositionEnd={(e) => set(r.id, { zhuyin: typed(e.currentTarget.value) })} />
      <button type="button" className="btn sm ghost" aria-label={`移除第 ${i + 1} 個詞`} onClick={() => setRows(rows.filter((x) => x.id !== r.id))}>移除</button>
      {bad ? <p className="err" role="alert">{bad}</p> : r.word.trim() && <p className="small muted">{at.length ? `用在 ${at.slice(0, 8).join('、')}${at.length > 8 ? ` 等 ${at.length} 個分鏡` : ''}` : '目前的旁白沒有用到這個詞'}{one && at.length > 0 && '；只有一個字，會套用到所有出現的地方'}</p>}
    </li>; })}</ul>
    <div><button type="button" className="btn sm" onClick={add}>新增一個詞</button></div>
    <fieldset><legend>注音鍵盤（輸入法切到英文時，也可以直接用標準注音鍵位打字）</legend><div className="zhuyin">{SYMBOLS.map((g) => <div key={g}>{[...g].map((c) => <button type="button" key={c} className="btn sm" disabled={!rows.some((r) => r.id === focus)} onMouseDown={(e) => e.preventDefault()} onClick={() => press(c)}>{c}</button>)}{g.startsWith('ˊ') && <button type="button" className="btn sm" onMouseDown={(e) => e.preventDefault()} onClick={() => press(' ')}>空格</button>}</div>)}</div></fieldset>
    <p className="small muted">每個字之間用空格分開，一聲不必標。儲存後，用到這些詞的 Azure 人聲需要重新產生；每套用一次，Azure 約多計 50 個字元。</p>
  </Dialog>;
}
