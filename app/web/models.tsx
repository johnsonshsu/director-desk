// 設定 → 模型管理：按下「下載」並確認後才會連網
import { useEffect, useState } from 'react';
import type { ModelInfo, ModelsState } from '../shared/types.ts';
import { api, useApp } from './api.ts';
import { STATE_NAMES } from './main.tsx';
import { Dialog, Field, Head } from './ui.tsx';

const gb = (n: number) => (n < 1e9 ? `${Math.round(n / 1e6)} MB` : `${(n / 1e9).toFixed(2)} GB`);
const STATES: Record<ModelInfo['state'], [string, string]> = { none: ['未安裝', 'none'], down: ['下載中', 'login'], paused: ['已暫停', 'login'], broken: ['尚未完整', 'down'], ok: ['已安裝', 'ok'] };
type Open = { kind: 'get' | 'link' | 'remove'; id: string };

/** 模型資料夾：「一般」與「模型管理」共用 */
export function ModelsRoot() {
  const { state, setState, attempt, toast } = useApp(), M = state.models, [root, setRoot] = useState(M.root);
  return <form className="panel stack" style={{ maxWidth: 760 }} onSubmit={(e) => { e.preventDefault(); void attempt(async () => { const s = await api<typeof state>('PATCH', 'settings', { modelsRoot: root }); setState(s); setRoot(s.models.root); toast('已更換模型資料夾'); }); }}><Field label="模型資料夾" hint={`所有專案共用，刪除或更換專案不會影響模型。這個磁碟剩餘 ${gb(M.free)}。更換後，已下載的模型留在原位置，仍可使用。`}><input type="text" value={root} onChange={(e) => setRoot(e.target.value)} /></Field><button className="btn" style={{ justifySelf: 'start' }} disabled={!root.trim() || root.trim() === M.root}>更換位置</button></form>;
}
export function ModelsPage() {
  const { state, setState, attempt, toast } = useApp(), M = state.models, [open, setOpen] = useState<Open | null>(null), cur = M.models.find((m) => m.id === open?.id), live = M.models.some((m) => m.state === 'down'), ollama = state.providers.find((x) => x.id === 'ollama')!;
  const apply = (models: ModelsState) => setState({ ...state, models });
  useEffect(() => { void api<ModelsState>('GET', 'models').then(apply, () => {}); }, []);
  useEffect(() => { if (!live) return; const t = setInterval(() => { void api<ModelsState>('GET', 'models').then((n) => { for (const m of n.models) if (m.ready && M.models.find((x) => x.id === m.id)?.state === 'down') toast(`${m.name} 已安裝，檔案核對完成`); apply(n); }, () => {}); }, 1000); return () => clearInterval(t); });
  const act = (id: string, what: string, body: object = {}, done = '') => attempt(async () => { apply(await api('POST', `models/${id}/${what}`, body)); if (done) toast(done); return true; });
  const row = (m: ModelInfo) => {
    const b = (t: string, f: () => void, pri = false) => <button className={`btn sm ${pri ? 'pri' : ''}`} aria-label={`${t} ${m.name}`} onClick={f}>{t}</button>, pr = m.progress, pct = pr ? Math.min(100, (pr.done / pr.total) * 100) : 0, some = m.linked || (m.engine !== 'chrome' && m.runtime.state !== 'none');
    return <section className="panel stack sm" key={m.id}><div className="row between"><div className="grow"><h2>{m.name}</h2><p className="small muted">{m.use}</p></div><span className="row small"><span className={`dot ${STATES[m.state][1]}`} />{m.state === 'ok' && m.linked ? '使用現有資料夾' : STATES[m.state][0]}</span></div>
      <dl className="spec"><dt>語言</dt><dd className="small">{m.lang}</dd><dt>顯卡</dt><dd className="small">{m.gpu}</dd><dt>大小</dt><dd className="small">下載：模型 {gb(m.modelBytes)}{m.runtimeDownload > 0 && `、執行套件約 ${gb(m.runtimeDownload)}`}；共需要約 {gb(m.modelBytes + m.runtimeBytes)} 空間</dd><dt>授權</dt><dd className="small">{m.license}　<a href={m.url} target="_blank" rel="noopener noreferrer">{m.engine === 'chrome' ? '社群轉換版來源' : '官方來源'}</a>　版本 {m.version}</dd>{m.path && <><dt>模型</dt><dd className="small wrap">{m.path}</dd></>}{m.runtime.path && <><dt>套件</dt><dd className="small wrap">{m.runtime.path}{m.runtime.linked && '（使用現有的 Python 環境）'}{m.runtime.state === 'broken' && <span className="err">　找不到</span>}</dd></>}</dl>
      {m.state === 'broken' && !m.error && <p className="err">{!m.path ? '還缺少模型檔案。' : m.runtime.state === 'none' ? '還缺少執行套件，或模型檔案不完整。' : '檔案不完整。'}按「繼續下載」補齊，或指定現有的資料夾。</p>}
      {m.error && <p className="err wrap" role="alert">{m.error}</p>}
      {pr && <><div className="bar" role="progressbar" aria-label={`${m.name} 下載進度`} aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(pct)}><i style={{ width: `${pct}%` }} /></div><p className="small muted">{pr.step}　<span className="tc">{gb(pr.done)} / {gb(pr.total)}</span></p></>}
      <div className="row">{m.state === 'down' ? <>{b('暫停', () => act(m.id, 'pause'))}{b('取消', () => act(m.id, 'cancel', {}, '已取消，未完成的檔案已清除'))}</> : m.state === 'paused' ? <>{b('繼續', () => act(m.id, 'download'), true)}{b('取消', () => act(m.id, 'cancel', {}, '已取消，未完成的檔案已清除'))}</> : <>{m.state !== 'ok' && b(m.state === 'broken' ? '繼續下載' : '下載', () => setOpen({ kind: 'get', id: m.id }), true)}{m.state !== 'ok' && b('使用現有資料夾', () => setOpen({ kind: 'link', id: m.id }))}{(m.state !== 'none' || some) && b(m.frees ? '移除' : '取消使用', () => setOpen({ kind: 'remove', id: m.id }))}</>}</div></section>;
  };
  return <>
    <Head title="模型管理" desc="模型由所有專案共用，都是選配，按下「下載」並確認後才會下載。沒有安裝時，其他功能照常運作。" />
    <div className="stack lg">
      <ModelsRoot />
      {([['tts', '本機 TTS', <>在自己的電腦產生人聲。不安裝也可以<a href="#/settings/voice">自己錄音</a>。</>], ['asr', '語音辨識', <>自動找出每個字的時間，讓動畫對齊旁白。不安裝也可以<a href="#/settings/voice">手動對齊旁白</a>。</>]] as const).map(([k, t, d]) => <section className="stack" key={k}><div><h2>{t}</h2><p className="small muted">{d}</p></div><div className="cols c2">{M.models.filter((m) => m.kind === k).map(row)}</div></section>)}
      <section className="panel row between"><div className="grow"><h2>Ollama 模型</h2><p className="small muted">由 Ollama 自行管理，這裡只顯示狀態。{ollama.models.length > 0 && `目前有 ${ollama.models.length} 個模型。`}<a href="https://ollama.com" target="_blank" rel="noopener noreferrer">Ollama 官網</a></p></div><span className="row small"><span className={`dot ${ollama.state}`} />{STATE_NAMES[ollama.state]}</span></section></div>
    {cur && open?.kind === 'get' && <GetDialog m={cur} state={M} onClose={() => setOpen(null)} start={() => act(cur.id, 'download')} />}
    {cur && open?.kind === 'link' && <LinkDialog m={cur} onClose={() => setOpen(null)} save={(path, python) => act(cur.id, 'link', { path, python }, '已設定')} />}
    {cur && open?.kind === 'remove' && <Dialog title={`${cur.frees ? '移除' : '取消使用'} ${cur.name}？`} submit={cur.frees ? '移除' : '取消使用'} danger onClose={() => setOpen(null)} onSubmit={async () => (await act(cur.id, 'remove', {}, cur.frees ? '已移除' : '已取消使用')) ?? false}>{cur.frees > 0 && <p>會刪除導演台下載的檔案，釋出約 {gb(cur.frees)}。</p>}{(cur.linked || cur.runtime.linked) && <p>你指定的現有資料夾不會被刪除。</p>}<p className="small muted">使用這個模型的功能會停用；已產生的人聲與對齊結果不受影響。</p></Dialog>}
  </>;
}
function GetDialog({ m, state, start, onClose }: { m: ModelInfo; state: ModelsState; start(): Promise<unknown>; onClose(): void }) {
  const need = m.need + 1e9, lack = state.free < need, rt = m.runtime.state !== 'ok';
  return <Dialog title={`下載 ${m.name}`} submit={lack ? undefined : '開始下載'} onClose={onClose} onSubmit={async () => (await start()) ?? false}>
    <dl className="spec"><dt>來源</dt><dd className="wrap">{m.url}（版本 {m.version}）</dd><dt>授權</dt><dd>{m.license}</dd><dt>下載</dt><dd>{m.linked ? '' : `模型 ${gb(m.modelBytes)}`}{!m.linked && rt && '，'}{rt && `執行套件約 ${gb(m.runtimeDownload)}`}</dd><dt>需要空間</dt><dd>約 {gb(need)}（含 1 GB 預留）</dd><dt>剩餘空間</dt><dd>{gb(state.free)}</dd><dt>位置</dt><dd className="wrap">{state.root}</dd></dl>
    {lack && <div className="note bad">空間不足，請先更換存放位置或清出空間。</div>}
    <p className="small muted">{m.engine === 'chrome' && '在 Chrome 內執行，不需要 Python。大小包含 Microsoft 的 ONNX Runtime Web（29 MB，MIT 授權，從 cdn.jsdelivr.net 下載）。這個版本由社群轉換並壓縮，原始模型來自聯發創新基地。'}{rt && '執行套件包含安裝工具 uv 與 Python（由 Astral 提供，從 github.com 與 astral.sh 下載），以及語音套件（PyPI 與 PyTorch 官方），裝在上述位置的專用資料夾，不會更動你原有的 Python，也不需要管理員權限。'}可以隨時暫停，完成後會核對每個檔案。</p></Dialog>;
}
function LinkDialog({ m, save, onClose }: { m: ModelInfo; save(path: string, python: string): Promise<unknown>; onClose(): void }) {
  const [path, setPath] = useState(''), [py, setPy] = useState('');
  return <Dialog title={`使用現有的 ${m.name}`} submit="檢查並使用" disabled={!path.trim() && !py.trim()} onClose={onClose} onSubmit={async () => (await save(path, py)) ?? false}>
    <Field label="模型資料夾" hint={m.engine === 'chrome' ? `要是導演台下載過的 BreezyVoice 資料夾（含 ort 子資料夾），版本須為 ${m.version}。` : m.engine === 'design' ? '裡面要有 design（VoiceDesign 模型）與 base（Base 模型）兩個子資料夾，檔案須和官方版本相同。' : `裡面要有 ${m.kind === 'tts' ? 'config.json 與 model.safetensors' : 'config.json 與 model.bin'}，版本須為 ${m.version}。`}><input type="text" data-focus value={path} onChange={(e) => setPath(e.target.value)} /></Field>
    {m.engine !== 'chrome' && <Field label="Python 環境的資料夾（選填）" hint={`已有裝好 ${m.kind === 'tts' ? 'qwen-tts 與 torch' : 'faster-whisper'} 的環境才需要填。留空時，之後按「下載」只會補上執行套件。`}><input type="text" value={py} onChange={(e) => setPy(e.target.value)} /></Field>}
    <p className="small muted">導演台只會讀取，不會修改或刪除這些資料夾。{m.engine !== 'chrome' && '檢查 Python 環境可能需要一分鐘。'}</p></Dialog>;
}
