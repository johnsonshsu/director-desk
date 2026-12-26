// 配樂與音效：背景音樂從片頭播到片尾；音效在指定的時刻播放，可以請 AI 設計，也可以自己調整
import { memo, useEffect, useMemo, useState } from 'react';
import { needsVoice, soundBlockers, timeline } from '../shared/rules.ts';
import { cueTimes, pinAt, wordPos } from '../shared/sound.ts';
import type { AudioItem, SfxCue } from '../shared/types.ts';
import { libFile, link, useApp, useProject, when } from './api.ts';
import { SendNote, useAiFor } from './jobs.tsx';
import { type Entry, tc, usePlayer } from './player.tsx';
import { PlayIcon, useLatest } from './stage.tsx';
import { Dialog, Empty, Field, Head, Status } from './ui.tsx';

/** 顯示到 0.1 秒，四捨五入 */
const clock = (ms: number) => tc(Math.round(ms / 100) * 100);
interface Row { x: Entry; c: SfxCue; i: number; /** 在整部片的時間 */ at: number }
const rowsOf = (T: Entry[]): Row[] => T.flatMap((x) => { const t = cueTimes(x.shot, x.end - x.start); return (x.shot.sfx ?? []).map((c, i) => ({ x, c, i, at: x.start + t[i] })).sort((a, b) => a.at - b.at); });

/** 拖曳時只更新畫面，放開才存檔 */
function Level({ label, value, save }: { label: string; value: number; save(v: number): void }) {
  const [v, setV] = useState(value), done = () => { if (v !== value) save(v); };
  useEffect(() => setV(value), [value]);
  return <div className="row lvl"><input type="range" min={-30} max={12} step={1} value={v} aria-label={label} aria-valuetext={`${v} 分貝`} onChange={(e) => setV(Number(e.target.value))} onPointerUp={done} onKeyUp={done} onBlur={done} /><span className="tc" style={{ width: 58, textAlign: 'right', whiteSpace: 'nowrap' }}>{v > 0 ? '+' : ''}{v} dB</span></div>;
}
/** 可以輸入 1:23.4 或 83.4 */
function TimeBox({ label, value, save }: { label: string; value: number; save(ms: number): void }) {
  const [v, setV] = useState(clock(value)); useEffect(() => setV(clock(value)), [value]);
  const done = () => { const m = /^(?:(\d+)[:：])?(\d+(?:\.\d+)?)$/.exec(v.trim()), ms = m ? Math.round((Number(m[1] ?? 0) * 60 + Number(m[2])) * 1000) : -1; if (ms < 0) setV(clock(value)); else if (clock(ms) !== clock(value)) save(ms); };
  return <input type="text" className="tc" style={{ width: 84 }} aria-label={label} value={v} onChange={(e) => setV(e.target.value)} onBlur={done} onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); done(); } }} />;
}

interface Act { hear(r: Row): void; move(r: Row, ms: number): void; here(r: Row): void; swap(r: Row, c: SfxCue | null): void }
const keyOf = (r: Row) => `${r.x.shot.id}-${r.i}`;
/** 播放時畫面每秒更新很多次，清單的內容沒變就不重畫 */
const Cues = memo(function Cues({ rows, sounds, on, act }: { rows: Row[]; sounds: AudioItem[]; on: string; act: { current: Act } }) {
  return <div style={{ overflowX: 'auto' }}><table className="making cues"><thead><tr><th scope="col">時間</th><th scope="col">位置</th><th scope="col">音效</th><th scope="col">音量</th><th scope="col"><span className="sr">操作</span></th></tr></thead><tbody>{rows.map((r) => { const { x, c } = r, lost = !!c.word && wordPos(x.shot.narration, c) < 0, name = `${clock(r.at)} 的「${c.name}」`; return <tr key={keyOf(r)}>
          <td><div className="row" style={{ flexWrap: 'nowrap' }}><button className="btn icon" aria-label={`${on === keyOf(r) ? '停止' : '播放'} ${name}`} onClick={() => act.current.hear(r)}><PlayIcon on={on === keyOf(r)} /></button><TimeBox label={`${name} 的時間`} value={r.at} save={(ms) => act.current.move(r, ms)} /></div></td>
          <td className="small" style={{ minWidth: 150 }}><span className="tc">{x.shot.id}</span>　{c.word ? `旁白「${c.word.text}」` : '分鏡開頭'}{c.why && <p className="muted wrap">{c.why}</p>}{lost && <p className="err">這個詞已經不在旁白裡，請確認時間</p>}{r.at >= x.end - 100 && <p className="err">超出這個分鏡，不會播出</p>}</td>
          <td style={{ minWidth: 150 }}><select aria-label={`${name} 換成`} value={c.id} onChange={(e) => { const a = sounds.find((y) => y.id === e.target.value); if (a) act.current.swap(r, { ...c, id: a.id, name: a.name }); }}>{!sounds.some((a) => a.id === c.id) && <option value={c.id}>{c.name}（已不在素材庫）</option>}{sounds.map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}</select></td>
          <td style={{ minWidth: 190 }}><Level label={`${name} 的音量`} value={c.db} save={(db) => act.current.swap(r, { ...c, db })} /></td>
          <td><div className="row" style={{ flexWrap: 'nowrap' }}><button className="btn sm" style={{ whiteSpace: 'nowrap' }} title="移到播放器目前的時間" onClick={() => act.current.here(r)}>移到目前位置</button><button className="btn sm ghost" style={{ whiteSpace: 'nowrap' }} aria-label={`移除 ${name}`} onClick={() => act.current.swap(r, null)}>移除</button></div></td></tr>; })}</tbody></table></div>;
});

export function SoundPage({ focus }: { focus?: string }) {
  const { state } = useApp(), { p, op, jobs } = useProject(), T = useMemo(() => timeline(p.shots), [p.shots]), rows = useMemo(() => rowsOf(T), [T]), pl = usePlayer(T), [now, setNow] = useState(''), [ask, setAsk] = useState(false), [clear, setClear] = useState(false), [pick, setPick] = useState('');
  const songs = state.library.audio.filter((a) => a.kind === 'music'), sounds = useMemo(() => state.library.audio.filter((a) => a.kind === 'sfx'), [state.library.audio]), m = p.music, song = songs.find((a) => a.id === m.pick?.id), chosen = sounds.find((a) => a.id === pick) ?? sounds[0], job = jobs.find((j) => j.input.kind === 'sfx' && j.state === 'running');
  const passed = p.soundPass.passed && !p.soundPass.stale, block = soundBlockers(p, state.library.audio), todo = sounds.length > 0 && p.shots.some((s) => !s.sfx);
  useEffect(() => { const x = T.find((y) => y.shot.id === focus); if (x) pl.seek(x.start); }, [focus]);
  if (!T.length) return <><Head title="配樂與音效" /><Empty><p>還沒有分鏡。先寫講稿，每一段講稿就是一個分鏡。</p><a className="btn" href={link(p.folder, 'script')}>寫講稿</a></Empty></>;

  const place = (ms: number) => { const t = Math.max(0, Math.min(pl.total - 100, ms)), x = T.find((y) => t < y.end) ?? T.at(-1)!; return { x, pin: pinAt(x.shot, t - x.start, x.end - x.start) }; };
  const swap = (r: Row, c: SfxCue | null) => op({ op: 'sfx', items: [{ id: r.x.shot.id, cues: r.x.shot.sfx!.flatMap((y, k) => (k !== r.i ? [y] : c ? [c] : [])) }] });
  /** 移到整部片的某個時刻；可能會換到另一個分鏡 */
  const move = (r: Row, ms: number) => {
    const { x, pin } = place(ms), { at: _a, word: _w, ...rest } = r.c, c = { ...rest, ...pin };
    return x.shot.id === r.x.shot.id ? swap(r, c) : op({ op: 'sfx', items: [{ id: r.x.shot.id, cues: r.x.shot.sfx!.filter((_, k) => k !== r.i) }, { id: x.shot.id, cues: [...(x.shot.sfx ?? []), c] }] });
  };
  const act = useLatest<Act>({ hear: (r) => hear(r), move: (r, ms) => void move(r, ms), here: (r) => void move(r, pl.t), swap: (r, c) => void swap(r, c) });
  const add = () => { const { x, pin } = place(pl.t); pl.stop(); return op({ op: 'sfx', items: [{ id: x.shot.id, cues: [...(x.shot.sfx ?? []), { id: chosen.id, name: chosen.name, db: -3, ...pin }] }] }, `已在 ${clock(pl.t)} 加入「${chosen.name}」`); };
  /** 從音效前一秒多開始播；再按一次停止 */
  const hear = (r: Row) => { const again = pl.on && now === keyOf(r); pl.stop(); if (again) return; setNow(keyOf(r)); pl.seek(r.at - 1200); void pl.play(); }, pc = (ms: number) => `${(ms / pl.total) * 100}%`;
  return <>
    <Head title="配樂與音效" desc="音樂從片頭播到片尾，當整部片的背景。音效在指定的時刻播放，可以交給 AI 設計，再自己調整。聽過沒問題後，按「配樂與音效通過」。"><button className={`btn ${todo && !passed ? 'pri' : ''}`} disabled={!!job || !sounds.length} onClick={() => { pl.stop(); setAsk(true); }}>{job && <span className="spin" />}{job ? 'AI 設計中' : 'AI 設計音效'}</button>{passed ? <><Status s="approved">已通過</Status><button className="btn" onClick={() => op({ op: 'passSound', on: false }, '已取消通過')}>取消通過</button></> : <button className={`btn ${todo ? '' : 'pri'}`} disabled={!!job || block.length > 0} onClick={() => { pl.stop(); void op({ op: 'passSound', on: true }, '配樂與音效已通過'); }}>配樂與音效通過</button>}</Head>
    <div className="stack lg">
      {p.soundPass.stale && <div className="note">配樂與音效在 {when(p.soundPass.passed!.at)} 通過後，音樂、音效或分鏡長度又有變動，請重新確認。</div>}
      {!passed && block.length > 0 && <div className="note">通過前還需要：{block.join('；')}。</div>}
      <div className="cols main-side"><div className="stack">{pl.view}
        {rows.length > 0 && <div className="cuebar" role="group" aria-label="音效的位置">{T.slice(1).map((x) => <i key={x.shot.id} style={{ left: pc(x.start) }} />)}<b style={{ left: pc(pl.t) }} />{rows.map((r) => <button type="button" key={`${r.x.shot.id}-${r.i}`} style={{ left: pc(Math.min(r.at, pl.total)) }} title={`${clock(r.at)}　${r.c.name}`} aria-label={`從 ${clock(r.at)} 的「${r.c.name}」播放`} onClick={() => hear(r)} />)}</div>}</div>
        <aside className="panel stack"><div><h2>背景音樂</h2><p className="small muted">整部片用同一首，播完會自動從頭接續，直到影片結束。說話時會再自動調小。</p></div>
        {songs.length || m.pick ? <div className="stack"><Field label="音樂"><select value={m.pick?.id ?? ''} onChange={(e) => { const a = songs.find((y) => y.id === e.target.value); pl.stop(); void op({ op: 'music', music: { pick: a ? { id: a.id, name: a.name } : null, db: m.db } }, a ? `背景音樂改為「${a.name}」` : '已取消背景音樂'); }}><option value="">不使用音樂</option>{m.pick && !song && <option value={m.pick.id}>{m.pick.name}（已不在素材庫）</option>}{songs.map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}</select></Field>
          <div className="field"><span>音量</span>{m.pick ? <Level label="背景音樂的音量" value={m.db} save={(db) => { pl.stop(); void op({ op: 'music', music: { ...m, db } }); }} /> : <p className="small muted">先選一首音樂</p>}</div>
          <div className="field"><span>單獨試聽這首音樂</span>{song ? <><audio controls preload="none" src={libFile(song.file)} style={{ width: '100%', height: 36 }} />{song.mood && <small>{song.mood}</small>}</> : <p className="small muted">—</p>}</div></div>
          : <p>素材庫還沒有音樂。<a href="#/settings/audio">前往匯入</a></p>}</aside></div>
      <section className="panel stack"><div className="row between"><div className="grow"><h2>音效（{rows.length}）</h2><p className="small muted">音效會跟著旁白的字，重做人聲後時間會自動調整。時間可以直接輸入，例如 1:23.4。</p></div>{rows.length > 0 && <button className="btn sm ghost" onClick={() => setClear(true)}>移除全部音效</button>}</div>
        {sounds.length ? <div className="row"><select aria-label="要加入的音效" style={{ width: 'auto' }} value={chosen.id} onChange={(e) => setPick(e.target.value)}>{sounds.map((a) => <option key={a.id} value={a.id}>{a.name}{a.mood && `（${a.mood}）`}</option>)}</select><button className="btn" onClick={add}>在 {clock(pl.t)} 加入</button></div> : <p>素材庫還沒有音效。<a href="#/settings/audio">前往匯入</a></p>}
        {rows.length ? <Cues rows={rows} sounds={sounds} on={pl.on ? now : ''} act={act} />
          : <p className="muted">{p.shots.some((s) => !s.sfx) ? '還沒有音效。按「AI 設計音效」，或在播放器停在想要的時刻再加入。' : '這部片目前不使用音效。'}</p>}</section>
    </div>
    {ask && <DesignDialog onClose={() => setAsk(false)} />}
    {clear && <Dialog title="移除全部音效？" submit="移除" onClose={() => setClear(false)} onSubmit={async () => (await op({ op: 'sfx', items: p.shots.filter((s) => s.sfx?.length).map((s) => ({ id: s.id, cues: [] })) }, '已移除全部音效')) ?? false}><p>會移除 {rows.length} 個音效，背景音樂不受影響。之後可以在校對台逐一選回舊版本。</p></Dialog>}
  </>;
}

function DesignDialog({ onClose }: { onClose(): void }) {
  const { p, startJob } = useProject(), { unpaid } = useAiFor('sfx'), fresh = p.shots.filter((s) => !s.sfx), [all, setAll] = useState(!fresh.length), [note, setNote] = useState(''), L = all ? p.shots : fresh, had = p.shots.reduce((n, s) => n + (s.sfx?.length ?? 0), 0), done = L.filter((s) => s.proofStatus === 'approved').length, quiet = L.some(needsVoice);
  return <Dialog title="AI 設計音效" submit={`設計 ${L.length} 個分鏡`} disabled={unpaid || !L.length} onClose={onClose} onSubmit={() => startJob({ kind: 'sfx', ids: L.map((s) => s.id), note })}>
    <p>AI 會讀旁白與畫面，決定哪些時刻要放音效、放哪一個，完成後直接加進影片。你可以再逐一調整。</p>
    <fieldset className="stack sm"><legend>範圍</legend><label className="check"><input type="radio" name="scope" checked={!all} disabled={!fresh.length} onChange={() => setAll(false)} />只設計還沒處理過的分鏡（{fresh.length}）</label><label className="check"><input type="radio" name="scope" checked={all} onChange={() => setAll(true)} />整部片重新設計（{p.shots.length}）{had > 0 && `，會取代目前的 ${had} 個音效`}</label></fieldset>
    <Field label="額外要求（可不填）"><textarea rows={2} data-focus maxLength={1000} placeholder="例：少一點，只在換段落時放" value={note} onChange={(e) => setNote(e.target.value)} /></Field>
    {done > 0 && <div className="note small">其中 {done} 個分鏡已通過校對，加上音效後要重新校對。</div>}
    {quiet && <p className="small muted">有些分鏡還沒有人聲，時間先用推算的；人聲做好後，音效會自動跟著同一個字移動。</p>}
    <SendNote kind="sfx" />
  </Dialog>;
}
