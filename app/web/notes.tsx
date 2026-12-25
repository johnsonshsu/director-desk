// 留言：記在分鏡內的時間點，樣片與章節檢查共用
import { useState } from 'react';
import type { Shot } from '../shared/types.ts';
import { useProject } from './api.ts';
import { type Entry, tc } from './player.tsx';
import { Field } from './ui.tsx';

/** at 是目前播放到的位置；L 是可以跳轉的範圍 */
export function Notes({ L, at, from = 0, others, onPause, onSeek }: { L: Entry[]; at: { s: Shot; offset: number; t: number } | null; /** 畫面上的時間從哪裡起算 */ from?: number; others?: string; onPause(): void; onSeek(ms: number): void }) {
  const { p, op } = useProject(), [note, setNote] = useState(''), all = p.sample.notes.map((n) => ({ n, at: (L.find((x) => x.shot.id === n.shotId)?.start ?? NaN) - from + n.offsetMs })).filter((x) => others || !Number.isNaN(x.at)).sort((a, b) => a.at - b.at), left = all.filter((x) => !x.n.done).length;
  const add = async () => { if (at && note.trim() && (await op({ op: 'note', shotId: at.s.id, offsetMs: Math.round(at.offset), text: note }, '已留言'))) setNote(''); };
  return <section className="panel stack sm"><h2>留言{left > 0 && <span className="muted">　{left} 則未處理</span>}</h2>
    {at && <form className="stack sm" onSubmit={(e) => { e.preventDefault(); void add(); }}><Field label={`會記在 ${tc(at.t)}（${at.s.id}）`}><textarea rows={2} maxLength={1000} placeholder="例：這裡停久一點" value={note} onFocus={onPause} onChange={(e) => setNote(e.target.value)} /></Field><button className="btn" disabled={!note.trim()}>留言</button></form>}
    <ul>{all.map(({ n, at }) => <li className="li" key={n.id}><div className="grow"><button className="btn sm ghost tc" style={{ padding: 0 }} disabled={Number.isNaN(at)} onClick={() => { onPause(); onSeek(at); }}>{Number.isNaN(at) ? others : tc(at)}　{n.shotId}</button><p className={`wrap ${n.done ? 'muted' : ''}`}>{n.text}</p><label className="check small"><input type="checkbox" checked={n.done} onChange={(e) => op({ op: 'noteDone', id: n.id, on: e.target.checked })} />已處理</label></div><button className="btn sm ghost" aria-label={`刪除留言：${n.text}`} onClick={() => op({ op: 'deleteNote', id: n.id }, '已刪除留言')}>刪除</button></li>)}{!all.length && <li className="li muted small">播放到想修改的地方，直接在上方輸入。留言會自動掛到當時的分鏡。</li>}</ul></section>;
}
