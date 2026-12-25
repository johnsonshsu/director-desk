// 樣片：在瀏覽器直接播放前 60 秒，隨時留言；也負責人聲與畫面的製作清單
import { useMemo, useState } from 'react';
import { needsPicture, needsVoice, sampleBlockers, sampleGate, sampleShots, seconds, stepName, VISUAL_NAMES } from '../shared/rules.ts';
import { clipProblem } from '../shared/clip.ts';
import { isDrawn, isPage, layoutName } from '../shared/page.ts';
import { ALIGN_NAMES, alignState } from '../shared/timing.ts';
import { canRead, hasSpeaker, speakerOf, voiceFor, voiceName, voiceProblem, voicesOf } from '../shared/voices.ts';
import type { Shot } from '../shared/types.ts';
import { link, useApp, useProject, when } from './api.ts';
import { ClipDialog } from './clip.tsx';
import { OutputFile, Progress, RenderDialog, useRenders } from './output.tsx';
import { AsrAsk, AutoDialog, leftIn, MissingVoice } from './auto.tsx';
import { SendNote, useAiFor } from './jobs.tsx';
import { ReadingsDialog } from './readings.tsx';
import { RecordDialog } from './record.tsx';
import { Notes } from './notes.tsx';
import { usePlayer } from './player.tsx';
import { hasSound, SoundDialog } from './sound.tsx';
import { Dialog, Empty, Field, Head, Status } from './ui.tsx';

export function SamplePage() {
  const { p, op } = useProject(), L = useMemo(() => sampleShots(p.shots), [p.shots]), gate = sampleGate(p), block = sampleBlockers(p), passed = p.sample.passed && !p.sample.stale, pl = usePlayer(L), out = useRenders(), [save, setSave] = useState(false), mp4 = p.renders.find((r) => r.target === 'sample');
  if (!p.shots.length) return <><Head title="樣片" /><Empty><p>還沒有分鏡。先寫講稿，每一段講稿就是一個分鏡。</p><a className="btn" href={link(p.folder, 'script')}>寫講稿</a></Empty></>;
  return <>
    <Head title="樣片（前 60 秒）" desc="直接在這裡播放，不必先算圖。確認內容與節奏後，再按「樣片通過」。"><button className="btn" disabled={block.length > 0 || out.busy} onClick={() => { pl.stop(); setSave(true); }}>另存 MP4</button>{passed ? <><Status s="approved">樣片已通過</Status><button className="btn" onClick={() => op({ op: 'passSample', on: false }, '已取消通過')}>取消通過</button></> : <button className="btn pri" disabled={block.length > 0} onClick={() => op({ op: 'passSample', on: true }, '樣片已通過')}>樣片通過</button>}</Head>
    <div className="stack lg">
      {p.sample.stale && <div className="note">樣片在 {when(p.sample.passed!.at)} 通過後，內容又有變動，請重新確認。</div>}
      {gate.length > 0 && <div className="note stack sm"><strong>製作樣片前還需要</strong><ul>{gate.map((g) => <li key={g.text}>{g.text}　<a href={link(p.folder, g.step)}>前往{stepName(g.step)}</a></li>)}</ul></div>}
      {!gate.length && block.length > 0 && <div className="note">通過樣片或另存 MP4 前還需要：{block.join('；')}。</div>}
      <Progress out={out} />
      {mp4 && <OutputFile r={mp4} />}
      <div className="cols main-side"><div className="stack">{pl.view}</div>
        <aside className="stack"><Notes L={L} at={pl.cur ? { s: pl.cur.shot, offset: pl.t - pl.cur.start, t: pl.t } : null} others="不在樣片內" onPause={pl.stop} onSeek={pl.seek} /></aside></div>
      <Making shots={L.map((x) => x.shot)} ready={!gate.length} jump={(id) => { pl.stop(); pl.seek(L.find((x) => x.shot.id === id)!.start); scrollTo({ top: 0, behavior: 'smooth' }); }} />
    </div>
    {save && <RenderDialog title="把樣片存成 MP4" out={out} target={{ target: 'sample' }} onClose={() => setSave(false)} />}
  </>;
}

/* ---------- 製作人聲與動畫 ---------- */
export function Making({ shots, ready, jump }: { shots: Shot[]; ready: boolean; jump?(id: string): void }) {
  const { state } = useApp(), { p, tasks, startTask } = useProject(), [rec, setRec] = useState<string | null>(null), [draw, setDraw] = useState<string[] | null>(null), [read, setRead] = useState(false), [auto, setAuto] = useState(false), { local: weak } = useAiFor('animation'), [clip, setClip] = useState<string | null>(null), [sound, setSound] = useState<string | null>(null), find = (id: string | null) => shots.find((s) => s.id === id);
  const live = (id: string, k: 'voice' | 'picture') => tasks.flatMap((t) => (t.state === 'running' && (t.kind === 'picture') === (k === 'picture') ? t.items : [])).find((i) => i.id === id && (i.state === 'waiting' || i.state === 'running'));
  const voices = voicesOf(state.models.speakers, state.cloud.voices), clash = (s: Shot) => voiceProblem(p, s, state.settings, voices), from = (s: Shot) => voiceFor(p, s, state.settings).source, miss = shots.filter((s) => needsVoice(s) && from(s) !== 'record' && !live(s.id, 'voice')), pics = shots.filter((s) => isDrawn(s) && needsPicture(s) && !live(s.id, 'picture')), asr = state.models.models.some((m) => m.kind === 'asr' && m.ready), tts = (s: Shot) => hasSpeaker(state.models, voiceFor(p, s, state.settings).speaker), azure = !!state.cloud.keyTail, can = (s: Shot) => !clash(s) && (from(s) === 'local' ? tts(s) : azure), wrong = [...new Set(shots.filter((s) => s.narration.trim()).map(clash).filter(Boolean))], make = miss.filter(can).slice(0, 60), loose = shots.filter((s) => alignState(s) === 'estimate' && !live(s.id, 'voice')).slice(0, 60), cur = find(rec), cut = find(clip), mix = find(sound);
  const passed = shots.filter((s) => s.storyboardStatus === 'approved'), can1 = p.finalized && !!p.snapshot.style && !!p.snapshot.fonts && passed.length > 0, left = leftIn(passed, (s) => from(s) === 'record', state.library.audio.some((a) => a.kind === 'sfx')), running = tasks.some((t) => t.kind === 'auto' && t.state === 'running');
  return <section className="panel stack">
    <div className="row between"><div className="grow"><h2>人聲與畫面</h2><p className="small muted">按「一鍵製作」就會依序完成人聲、對齊、動畫、音效與檢查。<a href="#/settings/voice">人聲來源設定</a></p></div>
      {left.all > 0 || (left.local.length > 0 && !weak) ? <button className="btn pri" disabled={!can1 || running} onClick={() => setAuto(true)}>{running ? '製作中…' : left.all ? `一鍵製作（${left.all}）` : `用 Claude 重做動畫（${left.local.length}）`}</button> : <Status s={ready && passed.length ? 'approved' : 'pending'}>{ready && passed.length ? '都做好了' : '等分鏡審核通過'}</Status>}</div>
    <details><summary className="small">分開製作</summary><div className="row" style={{ marginTop: 8 }}>
      {(p.readings.length > 0 || shots.some((s) => canRead(voiceFor(p, s, state.settings)))) && <button className="btn" onClick={() => setRead(true)}>破音字{p.readings.length > 0 && `（${p.readings.length}）`}</button>}
      {miss.length > 0 && <button className="btn" disabled={!p.finalized || !make.length} onClick={() => startTask('voice', make.map((s) => s.id))}>產生缺少的人聲（{make.length || miss.length}）</button>}
      {asr && loose.length > 0 && <button className="btn" onClick={() => startTask('align', loose.map((s) => s.id))}>自動對齊（{loose.length}）</button>}
      {pics.length > 0 && <button className="btn" disabled={!ready} onClick={() => setDraw(pics.slice(0, 60).map((s) => s.id))}>產生缺少的動畫（{Math.min(60, pics.length)}）</button>}</div></details>
    {wrong.length > 0 && <div className="note small">{wrong.join('；')}，不能產生人聲。<a href="#/settings/characters">前往角色設定</a>，改好後回到這裡按「套用最新設定」。</div>}
    {miss.some((s) => from(s) === 'local' && !tts(s)) && <MissingVoice shots={miss} />}
    {miss.some((s) => from(s) === 'cloud') && !azure && <div className="note small">Azure 還沒設定金鑰。<a href="#/settings/voice">前往人聲來源</a>，或改用錄音。</div>}
    {shots.some((s) => from(s) === 'cloud') && azure && <p className="small muted">使用 Azure 音色的分鏡，產生人聲時會把旁白文字送到 Microsoft Azure，並依字數計費；重新產生會再計費一次。</p>}
    {!asr && loose.length > 0 && <AsrAsk />}
    <div style={{ overflowX: 'auto', position: 'relative' }}><table className="making"><thead><tr><th>分鏡</th><th>旁白</th><th>人聲</th><th>畫面</th><th>聲音</th></tr></thead><tbody>{shots.map((s) => {
      const v = s.media.voice, c = s.media.picture, lv = live(s.id, 'voice'), lp = live(s.id, 'picture'), src = voiceFor(p, s, state.settings), a = alignState(s);
      return <tr key={s.id}><td>{jump ? <button className="btn sm ghost tc" style={{ padding: 0 }} onClick={() => jump(s.id)}>{s.id}</button> : <span className="tc">{s.id}</span>}</td><td className="small" style={{ minWidth: 220 }}>{s.narration || <span className="muted">沒有旁白</span>}</td>
        <td><div className="stack sm">{lv ? <span className="row small"><span className="spin" />{lv.step}</span> : !s.narration.trim() ? <span className="small muted">不需要</span> : <>
          <Status s={!v || v.stale ? 'pending' : a === 'estimate' ? 'needs_changes' : 'approved'}>{v && !v.stale ? `${seconds(v.ms)}・${ALIGN_NAMES[a]}` : ALIGN_NAMES[a]}</Status>
          <span className="small muted wrap">{speakerOf(p.snapshot.characters, s)?.name ?? '預設人聲'}{!s.characters.length && p.snapshot.characters.length > 0 && '（旁白）'}・{clash(s) || voiceName(src, voices)}</span>
          {v && !v.stale && v.check?.wrong && !v.marks.length && <span className="err wrap">請試聽，可能唸錯：「{v.check.wrong.replace(/·+/g, '…')}」；聽到「{v.check.heard}」</span>}
          <div className="row">{src.source !== 'record' ? <button className="btn sm" disabled={!p.finalized || !can(s)} onClick={() => startTask('voice', [s.id])}>{v && !v.stale ? '重新產生' : '產生人聲'}</button> : <button className="btn sm" disabled={!p.finalized} onClick={() => setRec(s.id)}>{v && !v.stale ? '重錄' : '錄音或匯入'}</button>}
            </div><details><summary className="small muted">進階</summary><div className="row" style={{ marginTop: 6 }}>{v && !v.stale && asr && a === 'estimate' && <button className="btn sm" onClick={() => startTask('align', [s.id])}>重新自動對齊</button>}{v && !v.stale && <a className="btn sm ghost" href={`#/settings/voice/align/${encodeURIComponent(p.folder)}/${s.id}/sample`}>手動調整對齊</a>}{src.source !== 'record' && <button className="btn sm ghost" disabled={!p.finalized} onClick={() => setRec(s.id)}>改用錄音</button>}</div></details></>}</div></td>
        <td style={{ minWidth: 170 }}><div className="stack sm">{s.visualType !== 'animation' ? <><Status s={clipProblem(s) ? 'pending' : 'approved'}>{clipProblem(s) || `${VISUAL_NAMES[s.visualType]}：${s.media.clip!.file}`}</Status><div className="row"><button className="btn sm" disabled={!p.snapshot.style} onClick={() => setClip(s.id)}>{clipProblem(s) ? `選擇${VISUAL_NAMES[s.visualType]}` : s.visualType === 'image' ? '修改圖片' : '剪輯錄影'}</button></div></> : isPage(s) || s.layout === 'auto' ? <><Status s={needsPicture(s) ? 'pending' : 'approved'}>{s.layout === 'auto' ? '還沒決定版面' : needsPicture(s) ? '版面內容還不完整' : `${layoutName(s.layout)}・自動排版`}</Status><div className="row"><a className="btn sm" href={`${link(p.folder, 'storyboard')}/${s.id}`}>到分鏡修改</a></div></> : lp ? <span className="row small"><span className="spin" />{lp.step}</span> : <><Status s={!c || c.stale ? 'pending' : c.issues?.length ? 'needs_changes' : 'approved'}>{!c ? '還沒有動畫' : c.stale ? '分鏡已修改，需要重做' : `第 ${c.version} 版・${c.model}`}</Status>{c && !c.stale && !!c.issues?.length && <span className="err wrap">自動重做後排版仍有問題，下次一鍵製作會再重做：{c.issues.join('；')}</span>}<div className="row"><button className="btn sm" disabled={!ready} onClick={() => setDraw([s.id])}>{c ? '修改或重做' : '產生動畫'}</button></div></>}</div></td>
        <td style={{ minWidth: 90 }}>{hasSound(s) ? <button className="btn sm" onClick={() => setSound(s.id)}>調整音量</button> : <span className="small muted">沒有人聲</span>}</td></tr>; })}</tbody></table></div>
    {read && <ReadingsDialog onClose={() => setRead(false)} />}
    {cut && <ClipDialog s={cut} onClose={() => setClip(null)} />}
    {mix && <SoundDialog s={mix} onClose={() => setSound(null)} />}
    {cur && <RecordDialog p={p} s={cur} onClose={() => setRec(null)} />}
    {auto && <AutoDialog shots={passed} wait={shots.filter((s) => s.storyboardStatus !== 'approved').map((s) => s.id)} onClose={() => setAuto(false)} />}
    {draw && <DrawDialog ids={draw} again={draw.length === 1 && !!p.shots.find((s) => s.id === draw[0])?.media.picture} onClose={() => setDraw(null)} />}
  </section>;
}
function DrawDialog({ ids, again, onClose }: { ids: string[]; again: boolean; onClose(): void }) {
  const { unpaid } = useAiFor('animation'), { p, op, startTask } = useProject(), one = ids.length === 1 ? p.shots.find((s) => s.id === ids[0]) : undefined, refs = ids.filter((id) => p.shots.find((s) => s.id === id)?.component).length, notes = ids.length === 1 ? p.sample.notes.filter((n) => n.shotId === ids[0] && !n.done) : [], bugs = one?.media.picture && !one.media.picture.stale ? one.media.picture.issues ?? [] : [], [note, setNote] = useState([...notes.map((n) => `第 ${(n.offsetMs / 1000).toFixed(1)} 秒：${n.text}`), ...bugs].join('\n')), quiet = ids.filter((id) => { const s = p.shots.find((x) => x.id === id); return s && needsVoice(s); });
  return <Dialog title={ids.length > 1 ? `AI 撰寫 ${ids.length} 個分鏡的動畫` : `AI 撰寫 ${ids[0]} 的動畫`} submit="開始" disabled={unpaid} onClose={onClose} onSubmit={() => startTask('picture', ids, note)}>
    <Field label={again ? '修改要求（留空會整個重做）' : '額外要求（可不填）'} hint={notes.length || bugs.length ? `已帶入${[notes.length && '未處理的留言', bugs.length && '需要調整的排版問題'].filter(Boolean).join('與')}。` : undefined}><textarea rows={3} data-focus maxLength={1000} placeholder="例：光線走慢一點，箭頭加粗" value={note} onChange={(e) => setNote(e.target.value)} /></Field>
    {one && p.components.length > 0 && <Field label="參考的範本動畫" hint={again ? '修改目前的動畫時不會用到，留空重做時才會參考。' : 'AI 只參考構圖與動作，文字與角色仍以這個分鏡為準。'}><select value={one.component ?? ''} onChange={(e) => op({ op: 'component', id: one.id, component: e.target.value })}><option value="">不參考</option>{p.components.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}</select></Field>}
    {!one && refs > 0 && <p className="small muted">其中 {refs} 個分鏡會參考範本的動畫。</p>}
    <p className="small muted">寫好後會先在隔離的環境試算，有錯誤就自動修正，最多五次。完成後會存成新的一版，舊版仍保留。</p>
    {quiet.length > 0 && <div className="note small">{quiet.slice(0, 6).join('、')}{quiet.length > 6 && ` 等 ${quiet.length} 個分鏡`}還沒有人聲，動畫會先依估算時間編排；之後加入人聲時，動作會自動跟著旁白移動，不必重做。</div>}
    <SendNote kind="animation" n={ids.length} />
  </Dialog>;
}
