// 設定 → 人聲來源：用文字描述設計自己的聲音
import { useEffect, useRef, useState } from 'react';
import type { AppState } from '../shared/types.ts';
import { baseGain } from '../shared/sound.ts';
import { api, useApp } from './api.ts';
import { levelOf } from './player.tsx';
import { audioContext, PlayIcon } from './stage.tsx';
import { Dialog, Field } from './ui.tsx';

/** 播放後端傳回的聲音；一次只播一段，離開頁面就停止 */
export function usePlayer() {
  const node = useRef<AudioBufferSourceNode | null>(null), turn = useRef(0), [on, setOn] = useState('');
  const stop = () => { turn.current++; const n = node.current; node.current = null; setOn(''); try { n?.stop(); } catch { /* 已停止 */ } };
  useEffect(() => stop, []);
  const play = async (id: string, wav: string) => {
    stop(); const mine = turn.current, ac = audioContext(); await ac.resume();
    const n = ac.createBufferSource(); n.buffer = await ac.decodeAudioData(Uint8Array.from(atob(wav), (x) => x.charCodeAt(0)).buffer);
    if (turn.current !== mine) return; // 準備期間按了停止、改播別段或離開
    // 和預覽、成片用同一個標準調成一樣大聲，比較音色時才不會被音量影響
    const g = ac.createGain(); g.gain.value = baseGain('voice', levelOf(n.buffer)); n.connect(g); g.connect(ac.destination); n.onended = () => { if (node.current === n) { node.current = null; setOn(''); } }; node.current = n; n.start(); setOn(id);
  };
  return { on, play, stop };
}

const EXAMPLES: [string, string][] = [
  ['教學旁白', '三十多歲，語氣溫和有耐心，咬字清楚，語速適中，像在課堂上講解的老師。'],
  ['活潑介紹', '二十多歲，聲音明亮有活力，語調起伏大，語速稍快，像頻道主持人。'],
  ['沉穩解說', '四十多歲，聲音低沉有磁性，語氣沉穩，語速偏慢，像紀錄片旁白。'],
  ['親切聊天', '二十多歲，聲音自然放鬆，帶一點笑意，像和朋友聊天。'],
];

export function Designed() {
  const { state, setState, attempt, toast } = useApp(), [open, setOpen] = useState(false), [del, setDel] = useState(''), P = usePlayer(), L = state.models.speakers.filter((x) => x.engine === 'design'), m = state.models.models.find((x) => x.engine === 'design'), cur = L.find((x) => x.id === del);
  if (!m) return null;
  return <section className="panel stack">
    <div className="row between"><div className="grow"><h2>設計自己的聲音</h2><p className="small muted">用文字描述想要的聲音，試聽滿意後儲存，就能指定給角色或設為預設人聲。在自己的電腦產生，描述與旁白都不會送出。</p></div>{m.ready ? <button className="btn pri" onClick={() => { P.stop(); setOpen(true); }}>設計新聲音</button> : <a className="btn" href="#/settings/models">前往模型管理下載</a>}</div>
    {!m.ready && <p className="small">需要先安裝「{m.name}」（約 {(m.modelBytes / 1e9).toFixed(1)} GB）與 NVIDIA 顯示卡。</p>}
    {L.length > 0 ? <table><thead><tr><th>名稱</th><th>描述</th><th /></tr></thead><tbody>{L.map((x) => <tr key={x.id}><td><strong>{x.name}</strong><div className="small muted">{x.gender === 'male' ? '男聲' : '女聲'}</div></td><td className="small wrap">{x.desc}</td><td><div className="row" style={{ justifyContent: 'flex-end' }}><button className="btn sm" aria-label={`${P.on === x.id ? '停止' : '試聽'} ${x.name}`} onClick={() => (P.on === x.id ? P.stop() : void attempt(async () => P.play(x.id, (await api<{ wav: string }>('GET', `voices/${x.id}`)).wav)))}><PlayIcon on={P.on === x.id} />{P.on === x.id ? '停止' : '試聽'}</button><button className="btn sm ghost" aria-label={`刪除 ${x.name}`} onClick={() => setDel(x.id)}>刪除</button></div></td></tr>)}</tbody></table> : m.ready && <p className="muted">還沒有自己設計的聲音。</p>}
    {open && <DesignDialog onClose={() => setOpen(false)} />}
    {cur && <Dialog title={`刪除「${cur.name}」？`} submit="刪除" danger onClose={() => setDel('')} onSubmit={async () => (await attempt(async () => { P.stop(); setState(await api('DELETE', `voices/${cur.id}`)); toast('已刪除'); return true; })) ?? false}><p>已經做好的人聲不受影響。專案裡的角色如果正在使用這個聲音，要改選其他聲音才能重新產生。</p></Dialog>}
  </section>;
}

function DesignDialog({ onClose }: { onClose(): void }) {
  const { setState, attempt, toast } = useApp(), [gender, setGender] = useState<'' | 'female' | 'male'>(''), [desc, setDesc] = useState(''), [name, setName] = useState(''), [L, setL] = useState<{ id: string; wav: string; desc: string; gender: string }[]>([]), [pick, setPick] = useState(''), [busy, setBusy] = useState(false), P = usePlayer(), stop = useRef<AbortController | null>(null);
  useEffect(() => () => stop.current?.abort(), []);
  const make = () => attempt(async () => {
    const c = stop.current = new AbortController(); P.stop(); setBusy(true);
    try {
      const r = await api<{ id: string; wav: string }>('POST', 'voices/design', { gender, desc }, c.signal).catch((e) => { if (c.signal.aborted) return null; throw e; }); if (!r || c.signal.aborted) return;
      setL((x) => [...x, { ...r, desc: desc.trim(), gender }].slice(-6)); setPick(r.id); await P.play(r.id, r.wav);
    } finally { if (!c.signal.aborted) setBusy(false); }
  });
  const cancel = () => { stop.current?.abort(); setBusy(false); };
  return <Dialog title="設計新聲音" submit="儲存這個聲音" disabled={!pick || !name.trim() || busy} onClose={onClose} onSubmit={async () => (await attempt(async () => { setState(await api<AppState>('POST', 'voices/save', { id: pick, name })); toast(`已儲存「${name.trim()}」，可以在角色或預設人聲選用`); return true; })) ?? false}>
    <Field label="男聲或女聲"><select data-focus value={gender} disabled={busy} onChange={(e) => setGender(e.target.value as typeof gender)}><option value="" disabled>請選擇</option><option value="female">女聲</option><option value="male">男聲</option></select></Field>
    <Field label="想要的聲音" hint="寫年紀、音色、語氣、語速會比較準。口音以普通話為主，需要台灣口音請用 BreezyVoice。"><textarea rows={3} maxLength={300} value={desc} disabled={busy} onChange={(e) => setDesc(e.target.value)} /></Field>
    <div className="row"><span className="small muted">套用範例：</span>{EXAMPLES.map(([n, d]) => <button type="button" className="btn sm ghost" key={n} disabled={busy} onClick={() => setDesc(d)}>{n}</button>)}</div>
    <div className="row">{busy ? <><span className="row small" role="status"><span className="spin" />產生試聽中，大約需要半分鐘到一分鐘</span><button type="button" className="btn sm" onClick={cancel}>取消</button></> : <button type="button" className="btn" disabled={!gender || [...desc.trim()].length < 5} onClick={make}>{L.length ? '再產生一段' : '產生試聽'}</button>}</div>
    {L.length > 0 && <fieldset className="stack sm"><legend>選擇要儲存的試聽</legend>{L.map((x, i) => <div className="row" key={x.id} style={{ flexWrap: 'nowrap' }}><label className="row grow" style={{ flexWrap: 'nowrap', minWidth: 0 }}><input type="radio" name="take" checked={pick === x.id} onChange={() => setPick(x.id)} /><span className="small wrap">第 {i + 1} 段・{x.gender === 'male' ? '男聲' : '女聲'}・{x.desc}</span></label><button type="button" className="btn sm" aria-label={`${P.on === x.id ? '停止' : '播放'}第 ${i + 1} 段`} onClick={() => (P.on === x.id ? P.stop() : void attempt(() => P.play(x.id, x.wav)))}><PlayIcon on={P.on === x.id} />{P.on === x.id ? '停止' : '播放'}</button></div>)}</fieldset>}
    {L.length > 0 && <Field label="聲音名稱" hint="之後唸旁白時，每個分鏡都會照這一段的音色。"><input type="text" maxLength={20} value={name} placeholder="例如：溫和老師" onChange={(e) => setName(e.target.value)} /></Field>}
  </Dialog>;
}
