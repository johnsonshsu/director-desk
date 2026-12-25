// 設定 → 人聲來源、手動對齊旁白
import { Fragment, useEffect, useMemo, useRef, useState } from 'react';
import { durationOf, hasPicture } from '../shared/rules.ts';
import { ALIGN_NAMES, alignState, anchorsOf, captionsOf, charTimes, checkMarks, cuesOf, LEAD, stageConfig, wordsOf } from '../shared/timing.ts';
import type { Anchor, AppState, Gender, Project, ProjectSummary, VoiceChoice } from '../shared/types.ts';
import { api, go, link, projectPath, shotFile, snapFile, useApp } from './api.ts';
import { hasSpeaker, voiceGroups, type VoiceInfo, voiceName, voicesOf } from '../shared/voices.ts';
import { Designed, usePlayer } from './design.tsx';
import { ShotFrame } from './figure.tsx';
import { loadVoice, PlayIcon, type StageLink, StageView, useLatest } from './stage.tsx';
import { Dialog, Empty, Field, Head } from './ui.tsx';

const hasModel = (s: AppState, k: 'tts' | 'asr') => s.models.models.some((m) => m.kind === k && m.ready);
const hasEngine = (s: AppState, e: 'python' | 'chrome' | 'design') => s.models.models.some((m) => m.kind === 'tts' && m.engine === e && m.ready);
/** 依口音、本機或雲端分組的選項 */
const VoiceOptions = ({ list, value, text }: { list: VoiceInfo[]; value(x: VoiceInfo): string; text(x: VoiceInfo): string }) => voiceGroups(list).map((g) => <optgroup key={g.name} label={g.name}>{g.voices.map((x) => <option key={value(x)} value={value(x)}>{text(x)}</option>)}</optgroup>);
/** gender 有值時是角色的聲音，只列出相符的；沒有值時是預設人聲 */
export function VoiceSelect({ value, onChange, gender }: { value: VoiceChoice | undefined; onChange(v: VoiceChoice | undefined): void; gender?: Gender }) {
  const { state } = useApp(), all = voicesOf(state.models.speakers, state.cloud.voices), id = (x: VoiceInfo) => `${x.source}:${x.id}`, v = value ? (value.source === 'record' ? 'record' : `${value.source}:${value.speaker}`) : '', list = all.filter((x) => (x.source === 'local' || state.cloud.keyTail) && (!gender || gender === 'any' || x.gender === gender)), known = !v || v === 'record' || list.some((x) => v === id(x));
  return <select value={v} onChange={(e) => { const t = e.target.value, i = t.indexOf(':'), source = i < 0 ? t : t.slice(0, i), speaker = i < 0 ? '' : t.slice(i + 1); onChange(source ? { source: source as VoiceChoice['source'], speaker } : undefined); }}>{!v && <option value="">請選擇聲音來源</option>}<option value="record">自己錄音</option><VoiceOptions list={list} value={id} text={(x) => `${voiceName({ source: x.source, speaker: x.id }, all)}${x.source === 'local' && !hasSpeaker(state.models, x.id) ? '－未安裝' : ''}`} />{!known && <option value={v}>{voiceName(value!, all)}－目前無法使用</option>}</select>;
}

export function VoicePage({ rest }: { rest: string[] }) { return rest[0] === 'align' && rest[1] && rest[2] ? <AlignLoader key={rest.join('/')} folder={rest[1]} id={rest[2]} from={rest[3]} /> : <Sources />; }

function Sources() {
  const { state, setState, attempt, toast } = useApp(), [list, setList] = useState<ProjectSummary[] | null>(null), [folder, setFolder] = useState(''), [p, setP] = useState<Project | null>(null), V = state.settings.voice, c = state.cloud;
  useEffect(() => { void attempt(async () => { const l = (await api<ProjectSummary[]>('GET', 'projects')).filter((x) => !x.error && x.shotCount); setList(l); setFolder(l[0]?.folder ?? ''); }); }, []);
  useEffect(() => { setP(null); if (folder) void attempt(async () => setP(await api('GET', projectPath(folder)))); }, [folder]);
  const row = (name: string, note: string, need: string, dot: string, label: React.ReactNode) => <tr><td><strong>{name}</strong><div className="small muted">{note}</div></td><td className="small">{need}</td><td><span className="row small"><span className={`dot ${dot}`} />{label}</span></td></tr>;
  return <>
    <Head title="人聲來源" desc="可以混用。有選用角色的專案用角色指定的聲音，沒有選用角色的專案用預設人聲。" />
    <div className="stack lg">
      <section className="panel"><table><thead><tr><th>來源</th><th>需要</th><th>狀態</th></tr></thead><tbody>
        {row('自己錄音', '在樣片頁直接錄，或匯入聲音檔', '麥克風', 'ok', '可以使用')}
        {([['BreezyVoice', '台灣口音，可以用注音指定破音字', '模型與支援 WebGPU 的顯示卡', 'chrome'], ['Qwen3-TTS', '多種音色，普通話口音', '模型與 NVIDIA 顯示卡', 'python'], ['Qwen3-TTS 聲音設計', '用文字描述設計自己的聲音', '模型與 NVIDIA 顯示卡', 'design']] as const).map(([n, d, need, e]) => <Fragment key={e}>{row(`本機 TTS（${n}）`, `在自己的電腦產生人聲，旁白不會送出。${d}`, need, hasEngine(state, e) ? 'ok' : 'none', <>{hasEngine(state, e) ? '可以使用' : '未安裝'}　<a href="#/settings/models">模型管理</a></>)}</Fragment>)}
        {row('雲端 TTS（Azure Speech）', '台灣口音與普通話，可以用注音指定破音字。旁白文字會送到 Microsoft Azure 產生人聲，依用量計費', '網路與 Azure 金鑰', c.state, c.state === 'ok' ? '可以使用' : c.detail)}</tbody></table></section>
      <Designed />
      <CloudPanel />
      <section className="panel stack" style={{ maxWidth: 560 }}><Field label="預設人聲" hint={V.source === 'local' && !hasSpeaker(state.models, V.speaker) ? <span className="err">這個聲音還沒安裝，目前無法產生。請到<a href="#/settings/models">模型管理</a>下載，或選擇其他聲音。</span> : state.settings.voice.source === 'cloud' && !c.keyTail ? <span className="err">Azure 還沒設定金鑰，目前無法產生。</span> : '用在沒有選用角色的專案。角色的聲音請到「角色」指定。'}><VoiceSelect value={state.settings.voice} onChange={(voice) => attempt(async () => { setState(await api('PATCH', 'settings', { voice })); toast('已儲存'); })} /></Field></section>
      <section className="panel stack"><div className="row between"><div className="grow"><h2>手動對齊旁白</h2><p className="small muted">邊聽邊標出詞開始的時間，讓動畫跟上聲音。不需要安裝任何模型。</p></div>{!!list?.length && <label className="field" style={{ width: 300 }}><span>專案</span><select value={folder} onChange={(e) => setFolder(e.target.value)}>{list.map((x) => <option key={x.folder} value={x.folder}>{x.name}</option>)}</select></label>}</div>
        {!list || (folder && !p) ? <p className="row"><span className="spin" />讀取中…</p> : !p ? <p className="muted">還沒有含分鏡的專案。</p> : <div style={{ overflowX: 'auto' }}><table><thead><tr><th>分鏡</th><th>旁白</th><th>對齊狀態</th><th /></tr></thead><tbody>{p.shots.map((s) => { const v = s.media.voice, ok = v && !v.stale; return <tr key={s.id}><td className="tc">{s.id}</td><td>{s.narration || '—'}</td><td className="small">{s.narration.trim() ? ALIGN_NAMES[alignState(s)] : '沒有旁白'}</td><td>{ok ? <a className="btn sm" aria-label={`${s.id} 對齊旁白`} href={`#/settings/voice/align/${encodeURIComponent(p.folder)}/${s.id}`}>對齊旁白</a> : s.narration.trim() && <a className="btn sm ghost" href={link(p.folder, 'sample')}>先製作人聲</a>}</td></tr>; })}</tbody></table></div>}</section>
    </div></>;
}

/* ---------- 雲端 TTS ---------- */
function CloudPanel() {
  const { state, setState, attempt, toast } = useApp(), c = state.cloud, [key, setKey] = useState(''), [region, setRegion] = useState(c.region), [busy, setBusy] = useState(''), [voice, setVoice] = useState(''), P = usePlayer();
  const run = (id: string, fn: () => Promise<AppState>) => attempt(async () => { setBusy(id); try { const s = await fn(); setState(s); return s.cloud; } finally { setBusy(''); } });
  const pick = c.voices.find((x) => x.id === voice) ?? c.voices[0], same = region.trim() === c.region;
  const listen = () => attempt(async () => {
    P.stop(); setBusy('listen');
    try { await P.play(pick.id, (await api<{ wav: string }>('POST', 'cloud/preview', { voice: pick.id })).wav); } finally { setBusy(''); }
  });
  return <section className="panel stack">
    <div className="row between"><div className="grow"><h2>Azure Speech 連線</h2><p className="small muted">在 Azure 入口網站建立「語音服務」資源後，到「金鑰與端點」複製金鑰與區域。金鑰存入 Windows 認證管理員，只會送到 Azure。</p></div>{c.keyTail && <button className="btn sm" disabled={!!busy} onClick={() => run('check', () => api('POST', 'cloud/check'))}>{busy === 'check' && <span className="spin" />}重新檢查</button>}</div>
    <form className="cloud" onSubmit={(e) => { e.preventDefault(); void run('save', () => api('PUT', 'cloud', { key, region })).then((r) => { if (!r) return; setKey(''); setRegion(r.region); toast(r.state === 'ok' ? 'Azure 已連線' : `已儲存，但還不能使用：${r.detail}`); }); }}>
      <Field label="區域" hint="和金鑰同一頁，例如 eastasia"><input type="text" autoComplete="off" spellCheck={false} placeholder="eastasia" value={region} onChange={(e) => setRegion(e.target.value)} /></Field>
      <Field label="金鑰" hint={c.keyTail ? <>目前的金鑰：<span className="tc">••••{c.keyTail}</span></> : '「金鑰 1」或「金鑰 2」都可以'}><input type="password" autoComplete="off" spellCheck={false} placeholder={c.keyTail ? '要更換時才貼上新的金鑰' : '貼上金鑰'} value={key} onChange={(e) => setKey(e.target.value)} /></Field>
      <div className="row"><button className="btn pri" disabled={!!busy || !region.trim() || (!key.trim() && (!c.keyTail || same))}>{busy === 'save' && <span className="spin" />}儲存並連線</button>{c.keyTail && <button type="button" className="btn ghost" disabled={!!busy} onClick={() => run('delete', () => api('DELETE', 'cloud')).then((r) => { if (r) toast('金鑰已從這台電腦刪除；要停用請到 Azure 網站'); })}>刪除金鑰</button>}</div>
    </form>
    {c.keyTail && c.state !== 'ok' && c.state !== 'checking' && <p className="err" role="alert">{c.detail}</p>}
    {c.state === 'ok' && pick && <div className="cloud"><Field label="試聽音色" hint="每個音色第一次試聽約用 80 字元的額度"><select value={pick.id} onChange={(e) => { P.stop(); setVoice(e.target.value); }}><VoiceOptions list={voicesOf([], c.voices)} value={(x) => x.id} text={(x) => `${x.name}（${x.note}）`} /></select></Field><div className="row"><button className="btn" disabled={!!busy} onClick={listen}>{busy === 'listen' ? <span className="spin" /> : <PlayIcon on={false} />}試聽</button></div></div>}
  </section>;
}

/* ---------- 手動對齊 ---------- */
function AlignLoader({ folder, id, from }: { folder: string; id: string; from?: string }) {
  const [p, setP] = useState<Project | null>(null), [bad, setBad] = useState('');
  const load = () => api<Project>('GET', projectPath(folder)).then(setP, (e) => setBad(e.message));
  useEffect(() => { void load(); }, []);
  const s = p?.shots.find((x) => x.id === id), v = s?.media.voice, back = from === 'sample' ? link(folder, 'sample') : from === 'proof' ? `${link(folder, 'proof')}/${id}` : '#/settings/voice';
  if (!p && !bad) return <p className="row"><span className="spin" />讀取中…</p>;
  if (!p || !s || !v || v.stale) return <><Head title="手動對齊旁白" /><Empty><p>{bad || (v?.stale ? '旁白或讀音在製作人聲後改過，原本的標記已經失效。請先重新製作人聲，再對齊。' : '這個分鏡還沒有人聲。')}</p><a className="btn" href={p && from !== 'proof' ? link(folder, 'sample') : back}>{p && from !== 'proof' ? '前往樣片' : '返回'}</a></Empty></>;
  return <Align key={`${v.version}-${v.auto.length}`} p={p} s={s} v={v} back={back} reload={load} />;
}
const sec = (ms: number) => (ms / 1000).toFixed(2);
function Align({ p, s, v, back, reload }: { p: Project; s: Project['shots'][number]; v: NonNullable<Project['shots'][number]['media']['voice']>; back: string; reload(): Promise<void> }) {
  const { state, attempt, toast } = useApp(), text = s.narration, cues = cuesOf(s), W = useMemo(() => wordsOf(text, cues), [text]), url = shotFile(p.folder, s.id, v.file);
  const [marks, setMarks] = useState<Anchor[]>(v.marks), [past, setPast] = useState<Anchor[][]>([]), [all, setAll] = useState(false), [rate, setRate] = useState(1), [on, setOn] = useState(false), [t, setT] = useState(0), [bars, setBars] = useState<number[]>([]), [err, setErr] = useState<ReturnType<typeof checkMarks>>(null), [quit, setQuit] = useState(false), [busy, setBusy] = useState(''), [stage, setStage] = useState<StageLink | null>(null), [broken, setBroken] = useState(''), audio = useRef<HTMLAudioElement>(null), wave = useRef<HTMLDivElement>(null), drag = useRef<number | null>(null);
  const times = useMemo(() => charTimes(text, marks, v.auto, v.ms), [marks]), have = useMemo(() => new Map(anchorsOf(marks, v.auto).map((a) => [a.pos, a.at])), [marks]), human = new Set(marks.map((m) => m.pos)), dirty = JSON.stringify(marks) !== JSON.stringify(v.marks), left = W.filter((w) => w.key && !have.has(w.pos)).length;
  const list = W.filter((w) => all || w.key || human.has(w.pos)), last = Math.max(-1, ...marks.map((m) => m.pos)), next = list.find((w) => w.pos > last && !human.has(w.pos)) ?? list.find((w) => !have.has(w.pos));
  const put = (m: Anchor[]) => { setPast((h) => [...h.slice(-50), marks]); setMarks(m.sort((a, b) => a.pos - b.pos)); setErr(null); };
  const set = (pos: number, at: number, keep = false) => { const m = [...marks.filter((x) => x.pos !== pos), { pos, at: Math.round(Math.max(0, Math.min(v.ms, at))) }].sort((a, b) => a.pos - b.pos); if (keep) { setMarks(m); setErr(null); } else put(m); };
  const ready = s.visualType === 'animation' && hasPicture(s), drawn = ready && !broken, dur = durationOf(s);

  useEffect(() => { void loadVoice(url).then((b) => { const d = b.getChannelData(0), n = 240, w = d.length / n, L = Array.from({ length: n }, (_, i) => { let m = 0; for (let k = Math.floor(i * w); k < (i + 1) * w; k++) m = Math.max(m, Math.abs(d[k])); return m; }), max = Math.max(...L, 0.01); setBars(L.map((x) => x / max)); }, (e) => toast(e.message)); }, [url]);
  const shown = useLatest(() => stage?.seek(s.id, LEAD + (audio.current?.currentTime ?? 0) * 1000));
  useEffect(() => { if (!stage) return; stage.onError = (_, m) => setBroken(m); void stage.assets(p).catch((e) => toast(e.message)); }, [stage]);
  useEffect(() => { if (!stage || !ready) return; const h = setTimeout(() => { void stage.load(p, s, stageConfig(p, s, dur, { marks, auto: v.auto, ms: v.ms })).then((ok) => ok && shown.current()); }, 150); return () => clearTimeout(h); }, [stage, marks]);
  useEffect(() => { if (!on) return; let r = 0; const f = () => { setT((audio.current?.currentTime ?? 0) * 1000); shown.current(); r = requestAnimationFrame(f); }; r = requestAnimationFrame(f); return () => cancelAnimationFrame(r); }, [on]);
  const jump = (ms: number) => { if (audio.current) audio.current.currentTime = Math.max(0, Math.min(v.ms, ms)) / 1000; setT(ms); shown.current(); };
  const toggle = () => { const a = audio.current!; if (a.paused) { if (a.ended || a.currentTime * 1000 >= v.ms - 20) a.currentTime = 0; void a.play(); } else a.pause(); };
  const mark = () => { if (next) set(next.pos, (audio.current?.currentTime ?? 0) * 1000); };
  // 播放中按空白鍵標記；暫停時空白鍵維持原本的按鈕操作
  const key = useLatest((e: KeyboardEvent) => { if (e.code !== 'Space' || !on || (e.target as Element).closest('input,select,textarea,dialog')) return; e.preventDefault(); if (e.type === 'keydown' && !e.repeat) mark(); });
  useEffect(() => { const f = (e: KeyboardEvent) => key.current(e); addEventListener('keydown', f); addEventListener('keyup', f); return () => { removeEventListener('keydown', f); removeEventListener('keyup', f); }; }, []);
  const warn = useLatest(dirty); useEffect(() => { const f = (e: BeforeUnloadEvent) => { if (warn.current) e.preventDefault(); }; addEventListener('beforeunload', f); return () => removeEventListener('beforeunload', f); }, []);
  const at = (e: React.PointerEvent) => { const r = wave.current!.getBoundingClientRect(); return Math.max(0, Math.min(1, (e.clientX - r.left) / r.width)) * v.ms; };

  const save = async () => {
    audio.current?.pause(); const bad = checkMarks(text, cues, marks, v.auto, v.ms); setErr(bad);
    if (bad) { setTimeout(() => document.getElementById(`wt-${bad.pos}`)?.focus()); return; }
    setBusy('save'); const ok = await attempt(() => api('POST', `${projectPath(p.folder)}/op`, { op: 'marks', id: s.id, version: v.version, marks })); setBusy('');
    if (ok) { toast(`${s.id} 已對齊，只影響這個分鏡的畫面與字幕時間`); go(back); }
  };
  const auto = async () => {
    setBusy('auto');
    await attempt(async () => {
      let k = await api<{ id: string; state: string; items: { error: string }[] }>('POST', `${projectPath(p.folder)}/media`, { kind: 'align', ids: [s.id] });
      while (k.state === 'running') { await new Promise((r) => setTimeout(r, 700)); k = (await api<(typeof k)[]>('GET', `${projectPath(p.folder)}/media`)).find((x) => x.id === k.id) ?? { ...k, state: 'done' }; }
      if (k.items[0]?.error) throw new Error(k.items[0].error);
      toast('已填入自動對齊的時間，你原本的標記沒有改動'); await reload();
    });
    setBusy('');
  };
  const cap = captionsOf(text, times).findLast((c) => c.at <= LEAD + t), now = W.findLast((w) => times[w.pos] <= t);
  return <>
    <Head title={`手動對齊旁白：${s.id}`} desc={`${p.name}・聲音 ${sec(v.ms)} 秒`}><button className="btn" onClick={() => (dirty ? setQuit(true) : go(back))}>取消</button><button className="btn pri" disabled={!!busy} onClick={save}>{busy === 'save' && <span className="spin" />}儲存</button></Head>
    <audio ref={audio} src={url} preload="auto" onPlay={(e) => { e.currentTarget.playbackRate = rate; setOn(true); }} onPause={(e) => { setOn(false); setT(e.currentTarget.currentTime * 1000); }} hidden />
    <div className="cols main-side"><div className="stack"><section className="panel stack">
      <div className="wave" ref={wave} onPointerDown={(e) => { const m = (e.target as Element).closest<HTMLElement>('[data-mark]'); if (m) { drag.current = Number(m.dataset.mark); setPast((h) => [...h, marks]); m.focus({ preventScroll: true }); wave.current!.setPointerCapture(e.pointerId); e.preventDefault(); } else jump(at(e)); }} onPointerMove={(e) => { if (drag.current !== null) set(drag.current, at(e), true); }} onPointerUp={() => { drag.current = null; }} onPointerCancel={() => { drag.current = null; }}>
        <svg viewBox="0 0 960 100" preserveAspectRatio="none" aria-hidden="true">{bars.map((h, i) => <rect key={i} x={i * 4} y={50 - h * 46} width="2.6" height={Math.max(1, h * 92)} />)}</svg><i id="al-head" style={{ left: `${(t / v.ms) * 100}%` }} />
        {W.filter((w) => have.has(w.pos) && (human.has(w.pos) || w.key || all)).map((w) => { const x = have.get(w.pos)!; return <button key={w.pos} type="button" data-mark={w.pos} className={`mk0 ${w.key ? 'key' : ''} ${human.has(w.pos) ? '' : 'auto'} ${err?.pos === w.pos ? 'bad' : ''}`} role="slider" aria-label={`${w.text} 的開始時間`} aria-valuemin={0} aria-valuemax={v.ms / 1000} aria-valuenow={x / 1000} aria-valuetext={`${sec(x)} 秒`} style={{ left: `${(x / v.ms) * 100}%` }} onKeyDown={(e) => { if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return; e.preventDefault(); set(w.pos, x + (e.key === 'ArrowLeft' ? -1 : 1) * (e.shiftKey ? 100 : 10)); }}><span>{w.text}</span></button>; })}</div>
      <div className="row between"><div className="row"><button className="btn" onClick={toggle}><PlayIcon on={on} />{on ? '暫停' : '播放'}</button><button className="btn pri" disabled={!next} onClick={mark}>{next ? `標記「${next.text}」` : '已全部標記'}</button><span className="tc">{sec(t)} / {sec(v.ms)} 秒</span></div>
        <div className="row"><label className="row small">速度<select style={{ width: 'auto' }} value={rate} onChange={(e) => { const r = Number(e.target.value); setRate(r); audio.current!.playbackRate = r; }}><option value={1}>1 倍</option><option value={0.75}>0.75 倍</option><option value={0.5}>0.5 倍</option></select></label><button className="btn sm" disabled={!past.length} onClick={() => { setMarks(past.at(-1)!); setPast(past.slice(0, -1)); setErr(null); }}>復原</button><button className="btn sm" disabled={!marks.length} onClick={() => put([])}>清除手動標記</button></div></div>
      <p className="small muted">播放時按空白鍵標記下一個詞。點波形可跳到該處；拖曳標記，或選取後按左右鍵微調 0.01 秒（加 Shift 為 0.1 秒）。</p></section>
      {err ? <div className="note bad" role="alert">{err.message}</div> : <div className={`note ${left ? '' : 'good'}`}>{left ? `還有 ${left} 個必標的詞` : '必標的詞都有時間，可以預覽後儲存。'}</div>}
      <section className="panel stack"><div className="row between"><h2>詞的開始時間（秒）</h2><label className="check small"><input type="checkbox" checked={all} onChange={(e) => setAll(e.target.checked)} />顯示所有的詞</label></div>
        <div className="wl">{list.map((w) => <label key={w.pos} className={`wi ${next?.pos === w.pos ? 'next' : ''} ${err?.pos === w.pos ? 'bad' : ''}`}><span>{w.text}{w.key && <b>必標</b>}{!human.has(w.pos) && have.has(w.pos) && <small className="muted">　自動</small>}</span><TimeInput id={`wt-${w.pos}`} label={`${w.text} 的開始秒數`} max={v.ms / 1000} value={human.has(w.pos) ? sec(have.get(w.pos)!) : ''} hint={`約 ${sec(times[w.pos])}`} save={(x) => { if (x === '') put(marks.filter((m) => m.pos !== w.pos)); else { const m = [...marks.filter((y) => y.pos !== w.pos), { pos: w.pos, at: Math.round(Number(x) * 1000) }]; put(m); const bad = checkMarks(text, cues, m, v.auto, v.ms); if (bad && !bad.message.includes('還沒有標記')) setErr(bad); } }} /></label>)}</div><p className="small muted">「必標」是語句的開頭，以及動畫用來對時的詞；其他詞沒標時，依前後標記推算。</p></section></div>
      <aside className="stack"><section><StageView onLink={setStage}>{!drawn && <div className="cover"><ShotFrame shot={s} palette={p.snapshot.style?.palette} fonts={p.snapshot.fonts} characters={p.snapshot.characters} src={(f) => snapFile(p.folder, f)} />{broken && <span className="tag">動畫無法播放：{broken}</span>}</div>}{cap && <div className="sub">{cap.text}</div>}</StageView><p className="speak">{now ? <>{text.slice(0, now.pos)}<mark>{now.text}</mark>{text.slice(now.pos + now.text.length)}</> : text}</p><p className="small muted">{drawn ? '畫面、字幕與反白的字，會依目前的標記移動。' : '還沒有動畫，先預覽字幕與反白的字。'}</p></section>
        <section className="panel stack sm"><h2>自動對齊</h2>{hasModel(state, 'asr') ? <><p className="small muted">只填入還沒標的詞，不會蓋掉你的標記。</p><button className="btn" disabled={!!busy || dirty} title={dirty ? '請先儲存目前的標記' : undefined} onClick={auto}>{busy === 'auto' && <span className="spin" />}{v.auto.length ? '重新自動對齊' : '自動對齊'}</button>{dirty && <p className="small muted">有未儲存的標記，儲存後才能使用。</p>}</> : <><p className="small muted">需要語音辨識模型。不安裝也可以手動完成。</p><a className="btn" href="#/settings/models">前往模型管理</a></>}</section></aside></div>
    {quit && <Dialog title="放棄這次的標記？" submit="放棄標記" onClose={() => setQuit(false)} onSubmit={() => go(back)}><p>還沒儲存的標記會消失。</p></Dialog>}
  </>;
}
/** 離開欄位或按 Enter 才套用，輸入途中不會跳動 */
function TimeInput({ id, label, value, hint, max, save }: { id: string; label: string; value: string; hint: string; max: number; save(v: string): void }) {
  const [x, setX] = useState(value); useEffect(() => setX(value), [value]);
  const done = () => { if (x !== value && (x === '' || Number.isFinite(Number(x)))) save(x); };
  return <input id={id} type="number" min={0} max={max} step={0.01} aria-label={label} placeholder={hint} value={x} onChange={(e) => setX(e.target.value)} onBlur={done} onKeyDown={(e) => { if (e.key === 'Enter') done(); }} />;
}
