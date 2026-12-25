// 章節檢查：分章播放輸出的影片，標記狀態與留言；只重算需要修改的章節
import { useEffect, useMemo, useRef, useState } from 'react';
import { needsPicture, needsVoice, renderOf, seconds, STATUS_NAMES, timeline, usedChapters } from '../shared/rules.ts';
import type { Chapter, ReviewStatus } from '../shared/types.ts';
import { link, renderFile, useProject, when } from './api.ts';
import { Notes } from './notes.tsx';
import { Progress, RenderDialog, useRenders } from './output.tsx';
import { tc } from './player.tsx';
import { PlayIcon } from './stage.tsx';
import { Dialog, Empty, Field, Head, Icon } from './ui.tsx';

const KEYS = Object.keys(STATUS_NAMES) as ReviewStatus[];
export function ChaptersPage({ focus }: { focus?: string }) {
  const { p } = useProject(), out = useRenders(), L = usedChapters(p), of = (c: Chapter): ReviewStatus => (p.reviews[c.id] && !p.reviews[c.id].stale ? p.reviews[c.id].status : 'pending'), [id, setId] = useState(focus ?? L.find((c) => of(c) !== 'approved')?.id ?? L[0]?.id), cur = L.find((c) => c.id === id) ?? L[0], left = L.filter((c) => of(c) !== 'approved').length;
  if (!cur || !p.renders.some((r) => r.target !== 'sample')) return <><Head title="章節檢查" /><div className="stack lg"><Progress out={out} /><Empty><p>還沒有可以檢查的影片。先導出成片，再回來逐章檢查。</p><a className="btn" href={link(p.folder, 'export')}>前往導出成片</a></Empty></div></>;
  return <>
    <Head title="章節檢查" desc="逐章看過輸出的影片並標記。需要修改時，只重算那一章，其他章節不變。" />
    <div className="stack lg">
      <Progress out={out} />
      {!left && <div className="note good">每一章都檢查通過。{p.renders.some((r) => r.target === 'film' && !r.stale) ? <>成片就是目前的內容。<a href={link(p.folder, 'proof')}>前往校對台</a>逐一確認分鏡，再導出定版。</> : <>有章節在導出後修改過，請<a href={link(p.folder, 'export')}>重新導出成片</a>，沒變動的分鏡會直接沿用。</>}</div>}
      <div className="tabs" role="group" aria-label="章節">{L.map((c) => <button key={c.id} aria-pressed={c === cur} onClick={() => setId(c.id)}><span className="row" style={{ gap: 6 }}><span className={`st ${of(c)}`}><Icon name={of(c)} /><span className="sr">{STATUS_NAMES[of(c)]}</span></span>{c.name}</span></button>)}</div>
      <ChapterView key={cur.id} c={cur} status={of(cur)} out={out} />
    </div>
  </>;
}

function ChapterView({ c, status, out }: { c: Chapter; status: ReviewStatus; out: ReturnType<typeof useRenders> }) {
  const { p, op } = useProject(), L = useMemo(() => timeline(p.shots).filter((x) => x.shot.chapterId === c.id), [p.shots, c.id]), start = L[0].start, found = renderOf(p, c.id), review = p.reviews[c.id], [ask, setAsk] = useState<'reason' | 'render' | null>(null), [t, setT] = useState(0), [on, setOn] = useState(false), [bad, setBad] = useState(''), ref = useRef<HTMLVideoElement>(null), a = found?.part.start ?? 0, len = found ? found.part.end - found.part.start : 0, cur = L.find((x) => t < x.end - start) ?? L.at(-1)!, todo = L.filter(({ shot }) => needsVoice(shot) || needsPicture(shot)).map((x) => x.shot.id);
  const seek = (ms: number) => { const v = ref.current; if (!v) return; const x = Math.max(0, Math.min(len - 40, ms)); v.currentTime = (a + x) / 1000 + 0.001; setT(x); };
  const stop = () => ref.current?.pause(), play = () => { if (t >= len - 100) seek(0); void ref.current?.play().catch(() => {}); };
  // 到這一章的結尾就停在最後一格，不露出下一章的畫面
  useEffect(() => { if (!on) return; let id = 0; const f = () => { const v = ref.current; if (v) { const ms = v.currentTime * 1000 - a; if (ms >= len - 50) { v.pause(); v.currentTime = (a + len - 40) / 1000; setT(len); } else setT(Math.max(0, ms)); } id = requestAnimationFrame(f); }; id = requestAnimationFrame(f); return () => cancelAnimationFrame(id); }, [on, a, len]);
  useEffect(() => { setT(0); setOn(false); setBad(''); }, [found?.r.file]);
  const mark = (s: ReviewStatus) => (s === 'needs_changes' ? setAsk('reason') : void op({ op: 'chapterStatus', id: c.id, status: s }));
  return <div className="cols main-side"><div className="stack">
    {found?.part.stale && <div className="note row between"><span className="grow">這是修改前的影片。內容已經變動，重新算這一章後再檢查。{todo.length > 0 && <>　{todo.join('、')} 還缺人聲或畫面，<a href={link(p.folder, 'export')}>前往製作</a></>}</span><button className="btn sm" disabled={out.busy || todo.length > 0} onClick={() => setAsk('render')}>重算這一章</button></div>}
    {!found ? <Empty><p>這一章還沒有輸出影片。</p><button className="btn" disabled={out.busy} onClick={() => setAsk('render')}>只輸出這一章</button></Empty> : <div>
      <div className="stage"><video key={found.r.file} ref={ref} className="full" src={renderFile(p.folder, found.r.file)} preload="auto" playsInline onLoadedMetadata={() => seek(0)} onPlay={() => setOn(true)} onPause={() => setOn(false)} onError={() => setBad('讀不到影片檔，可能已被移動或刪除。請重新輸出。')} /></div>
      <div className="ctl"><button className="btn icon" aria-label={on ? '暫停' : '播放'} onClick={() => (on ? stop() : play())}><PlayIcon on={on} /></button><input type="range" min={0} max={Math.round(len)} step={50} value={t} aria-label="播放位置" aria-valuetext={`${tc(t)}，${cur.shot.id}`} onChange={(e) => seek(Number(e.target.value))} /><span className="tc">{tc(t)} / {tc(len)}　{cur.shot.id}</span></div>{bad && <p className="err" role="alert">{bad}</p>}</div>}
    <ul>{L.map(({ shot: s, start: x, end }) => <li className="li" key={s.id}><button className="btn sm ghost tc" style={{ paddingLeft: 0 }} disabled={!found} onClick={() => { stop(); seek(x - start); }}>{s.id}　{tc(x - start)}</button><span className="grow wrap small">{s.summary || s.narration}</span><span className="small muted tc">{seconds(end - x)}</span></li>)}</ul>
  </div><aside className="stack">
    <section className="panel stack sm"><h2>{c.name}</h2><div className="seg" role="group" aria-label={`${c.name}的狀態`}>{KEYS.map((k) => <button key={k} className={`st ${k}`} aria-pressed={status === k} disabled={k === 'approved' && (!found || found.part.stale)} title={k === 'approved' && found?.part.stale ? '內容已變動，請先重算這一章' : undefined} onClick={() => mark(k)}><Icon name={k} />{STATUS_NAMES[k]}</button>)}</div>
      {review && <p className="small muted">{review.stale ? `${when(review.at)} 檢查後內容又有變動` : `${review.by}・${when(review.at)}`}</p>}
      {review?.status === 'needs_changes' && <div className="note bad wrap">{review.reason}</div>}
      {status === 'needs_changes' && <p className="small">修改方式：<a href={link(p.folder, 'export')}>調整人聲、畫面或聲音</a>，或<a href={link(p.folder, 'storyboard')}>回到分鏡</a>。</p>}</section>
    <Notes L={L} from={start} at={found ? { s: cur.shot, offset: Math.max(0, t - (cur.start - start)), t } : null} onPause={stop} onSeek={seek} />
  </aside>
    {ask === 'reason' && <Reason name={c.name} old={review?.reason ?? ''} onClose={() => setAsk(null)} save={(reason) => op({ op: 'chapterStatus', id: c.id, status: 'needs_changes', reason })} />}
    {ask === 'render' && <RenderDialog title={`輸出章節「${c.name}」`} target={{ target: 'chapter', chapterId: c.id }} out={out} onClose={() => setAsk(null)} />}
  </div>;
}
function Reason({ name, old, save, onClose }: { name: string; old: string; save(t: string): Promise<unknown>; onClose(): void }) {
  const [t, setT] = useState(old);
  return <Dialog title={`「${name}」需要修改什麼？`} submit="標示待修改" disabled={!t.trim()} onClose={onClose} onSubmit={async () => (await save(t)) ?? false}><Field label="原因" hint="針對某個時間點的意見，可以用右側的留言記下來。"><textarea rows={3} data-focus maxLength={500} value={t} onChange={(e) => setT(e.target.value)} /></Field></Dialog>;
}
