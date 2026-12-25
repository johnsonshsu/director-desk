// 一鍵製作：人聲、對齊、動畫、音效、檢查一路做完；要花錢或下載時，只在第一次詢問
import { useEffect, useState } from 'react';
import { isDrawn } from '../shared/page.ts';
import { needsPicture, needsSfx, needsVoice } from '../shared/rules.ts';
import { alignState } from '../shared/timing.ts';
import type { AppState, ModelsState, Shot } from '../shared/types.ts';
import { hasSpeaker, speakerOf, voiceFor, voiceName, voicesOf } from '../shared/voices.ts';
import { api, useApp, useProject } from './api.ts';
import { SendNote, useAiFor } from './jobs.tsx';
import { Dialog } from './ui.tsx';

const mb = (n: number) => (n < 1e9 ? `${Math.max(1, Math.round(n / 1e6))} MB` : `${(n / 1e9).toFixed(1)} GB`);
/** 每一種還有哪些分鏡要做；local 是由本機模型做的動畫 */
export function leftIn(shots: Shot[], record: (s: Shot) => boolean, /** 素材庫有沒有音效 */ sounds: boolean) {
  const voice = shots.filter((s) => needsVoice(s) && !record(s)), align = shots.filter((s) => alignState(s) === 'estimate'), picture = shots.filter((s) => isDrawn(s) && (needsPicture(s) || !!s.media.picture?.issues?.length)), local = shots.filter((s) => isDrawn(s) && !picture.includes(s) && !/^Claude/.test(s.media.picture!.model)), sfx = sounds ? shots.filter(needsSfx) : [];
  return { voice, align, picture, local, sfx, all: new Set([...voice, ...align, ...picture, ...sfx]).size };
}

/** 沒有語音辨識時只問一次；選「不用」之後不再出現 */
export function AsrAsk() {
  const { state, setState, attempt } = useApp(), m = state.models.models.find((x) => x.kind === 'asr'), live = m?.state === 'down';
  useEffect(() => { if (!live) return; const t = setInterval(() => { void api<ModelsState>('GET', 'models').then((models) => setState({ ...state, models }), () => {}); }, 1500); return () => clearInterval(t); });
  if (!m || m.ready || (state.settings.agreed?.asr === false && !live)) return null;
  const size = (m.path && m.state !== 'paused' ? 0 : m.modelBytes) + (m.runtime.state === 'ok' ? 0 : m.runtimeDownload);
  if (live) return <div className="note small" role="status"><span className="spin" />　正在準備語音辨識：{m.progress?.step}　{m.progress && `${Math.round((m.progress.done / m.progress.total) * 100)}%`}。完成後會自動對齊。</div>;
  return <div className="note stack sm small"><strong>要讓字幕和動作準確對上聲音嗎？</strong><p>需要下載一次語音辨識（約 {mb(size)}，來自 Hugging Face 與 Python 官方套件庫）。之後每一段人聲都會自動對齊，不必手動調整。不下載也能製作，時間會用推算的。</p>{m.error && <p className="err wrap">{m.error}</p>}
    <div className="row"><button type="button" className="btn sm pri" onClick={() => attempt(async () => setState({ ...state, models: await api('POST', `models/${m.id}/download`, {}) }))}>下載</button><button type="button" className="btn sm ghost" onClick={() => attempt(async () => setState(await api<AppState>('PATCH', 'settings', { agreed: { asr: false } })))}>不用，不要再問</button></div></div>;
}

/** 要用的本機聲音還沒安裝時，說明是哪一個，並列出下載與改用其他聲音的位置。不會自動換成別的聲音 */
export function MissingVoice({ shots }: { shots: Shot[] }) {
  const { state } = useApp(), { p } = useProject(), voices = voicesOf(state.models.speakers, state.cloud.voices), L = shots.filter((s) => { const v = voiceFor(p, s, state.settings); return v.source === 'local' && !hasSpeaker(state.models, v.speaker); });
  if (!L.length) return null;
  const names = [...new Set(L.map((s) => voiceName(voiceFor(p, s, state.settings), voices).replace(/^本機 TTS：/, '')))], cast = L.some((s) => speakerOf(p.snapshot.characters, s));
  return <div className="note small">{names.join('、')}還沒安裝，{L.length} 個分鏡目前不能產生人聲。請到<a href="#/settings/models">模型管理</a>下載；也可以到{cast ? <><a href="#/settings/characters">角色</a>改選其他聲音，再回到這裡按「套用最新設定」</> : <><a href="#/settings/voice">人聲來源</a>改選其他聲音</>}。</div>;
}

export function AutoDialog({ shots, wait, onClose }: { shots: Shot[]; /** 還沒審核通過的分鏡 */ wait: string[]; onClose(): void }) {
  const { state } = useApp(), { p, startAuto } = useProject(), { local, unpaid } = useAiFor('animation'), L = leftIn(shots, (s) => voiceFor(p, s, state.settings).source === 'record', state.library.audio.some((a) => a.kind === 'sfx')), { name: designer, local: near } = useAiFor('sfx'), [redo, setRedo] = useState(true), n = L.picture.length + (redo && !local ? L.local.length : 0);
  const draw = shots.some(isDrawn), azure = L.voice.filter((s) => voiceFor(p, s, state.settings).source === 'cloud').length;
  const row = (t: string, k: number, d: string) => <tr><td><strong>{t}</strong></td><td className="tc">{k || '不需要'}</td><td className="small muted">{d}</td></tr>;
  return <Dialog title="一鍵製作" submit="開始製作" disabled={unpaid && draw} onClose={onClose} onSubmit={() => startAuto([...shots.map((s) => s.id), ...wait], redo && !local)}>
    <p>按下開始後會依序做完，中途不需要操作，也可以先去做別的事。</p>
    <table><tbody>{row('人聲', L.voice.length, azure ? `其中 ${azure} 段的旁白會送到 Microsoft Azure 並計費` : '')}{row('對齊旁白', L.voice.length + L.align.length, '由電腦聽聲音，自動對上字幕與動作')}{row('動畫', n, '畫面有重疊或遮住文字時，會自動重做')}{row('音效', L.sfx.length, L.sfx.length ? 'AI 依旁白與畫面決定放在哪些時刻，之後可以調整' : '')}{row('檢查', shots.length, '有問題的舊動畫也會自動重做')}</tbody></table>
    {L.local.length > 0 && !local && <label className="check"><input type="checkbox" checked={redo} onChange={(e) => setRedo(e.target.checked)} />用 Claude 重做 {L.local.length} 個由本機模型製作的動畫（舊版會保留）</label>}
    {wait.length > 0 && <p className="small warn">{wait.slice(0, 6).join('、')}{wait.length > 6 && ` 等 ${wait.length} 個分鏡`}還沒審核通過，這次會先略過。</p>}
    <MissingVoice shots={L.voice} />
    <AsrAsk />
    {draw && <SendNote kind="animation" n={n} />}
    {L.sfx.length > 0 && (draw ? <p className="small muted">音效由 {designer} 設計，{near ? '只在這台電腦處理' : '會送出完整講稿、分鏡的主題與畫面文字、素材庫音效的名稱與用途'}。</p> : <SendNote kind="sfx" />)}
  </Dialog>;
}
