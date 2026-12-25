import { StrictMode, useCallback, useEffect, useRef, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { effortName, effortOf } from '../shared/rules.ts';
import type { AppState, ProviderState } from '../shared/types.ts';
import { api, App, libFile } from './api.ts';
import { Home } from './home.tsx';
import { ProjectPage } from './project.tsx';
import { SettingsPage } from './settings.tsx';
import './style.css';
import { Slate } from './ui.tsx';

export const STATE_NAMES: Record<ProviderState, string> = { ok: '已連線', login: '未登入', none: '未設定', down: '無法連線', quota: '額度不足', checking: '檢查中' };
const route = () => { try { return location.hash.replace(/^#\/?/, '').split('/').map(decodeURIComponent); } catch { return ['']; } };

function Root() {
  const [state, setState] = useState<AppState | null>(null), [r, setR] = useState(route), [message, setMessage] = useState(''), [fatal, setFatal] = useState(''), timer = useRef(0);
  const toast = useCallback((m: string) => { setMessage(m); clearTimeout(timer.current); timer.current = window.setTimeout(() => setMessage(''), Math.max(3500, m.length * 130)); }, []);
  const attempt = useCallback(async <T,>(fn: () => Promise<T>) => { try { return await fn(); } catch (e) { toast((e as Error).message); return null; } }, [toast]);
  useEffect(() => { api<AppState>('GET', 'state').then(setState, (e) => setFatal(e.message)); }, []);
  useEffect(() => { const f = () => { setR(route()); scrollTo(0, 0); document.getElementById('main')?.focus({ preventScroll: true }); }; addEventListener('hashchange', f); return () => removeEventListener('hashchange', f); }, []);
  // 啟動時的連線檢查在背景進行，完成前每秒更新一次狀態
  const checking = state?.providers.some((p) => p.state === 'checking') || state?.cloud.state === 'checking';
  useEffect(() => { if (!checking) return; const t = setInterval(() => { api<AppState>('GET', 'state').then(setState, () => {}); }, 1000); return () => clearInterval(t); }, [checking]);
  const fonts = state?.library.fonts;
  useEffect(() => { for (const f of fonts ?? []) if (f.file && ![...document.fonts].some((x) => x.family.replace(/"/g, '') === f.family)) { const face = new FontFace(f.family, `url(${libFile(f.file)})`, f.file === 'noto-sans-tc.ttf' ? { weight: '100 900' } : {}); document.fonts.add(face); face.load().catch(() => {}); } }, [fonts]);

  if (!state) return <main id="main">{fatal ? <div className="note bad">{fatal}</div> : <p className="row"><span className="spin" />開啟中…</p>}</main>;
  return (
    <App value={{ state, setState, toast, attempt }}>
      <a className="skip" href="#main" onClick={(e) => { e.preventDefault(); document.getElementById('main')?.focus(); }}>跳到主要內容</a>
      <Topbar settings={r[0] === 'settings'} />
      {!state.browser && <div className="note bad small" role="alert" style={{ margin: '12px 20px 0' }}><strong>{state.edition === 'student' ? '還沒有安裝 Google Chrome' : '找不到 Chrome 或 Edge'}</strong><p>檢查動畫與輸出影片都需要 Chrome。請到 <a href="https://www.google.com/chrome/" target="_blank" rel="noreferrer">google.com/chrome</a> 下載並安裝，完成後<button className="btn sm ghost" onClick={() => attempt(async () => setState(await api('GET', 'state')))}>重新檢查</button></p></div>}
      {r[0] === 'settings' ? <SettingsPage page={r[1] || 'general'} rest={r.slice(2)} /> : r[0] === 'p' && r[1] ? <ProjectPage key={r[1]} folder={r[1]} page={r[2] || 'overview'} focus={r[3]} /> : <Home />}
      <div id="toast" role="status" aria-live="polite" className={message ? 'on' : ''}>{message}</div>
    </App>
  );

  function Topbar({ settings }: { settings: boolean }) {
    const { ai } = state!.settings, usable = state!.providers.filter((p) => p.usable), p = state!.providers.find((x) => x.id === ai.provider)!, m = p.models.find((x) => x.id === ai.model);
    const change = (v: Partial<typeof ai>) => attempt(async () => setState(await api('PATCH', 'settings', { ai: { ...ai, ...v } })));
    return (
      <header className="top">
        <a className="brand" href="#/"><Slate />導演台</a>
        <nav aria-label="主選單"><a href="#/" aria-current={settings ? undefined : 'page'}>專案</a><a href="#/settings/general" aria-current={settings ? 'page' : undefined}>設定</a></nav>
        <div className="ai">
          <a className="row small" href="#/settings/ai" title={p.detail}><span className={`dot ${p.state}`} />{STATE_NAMES[p.state]}</a>
          <select aria-label="AI 供應商" value={ai.provider} onChange={(e) => { const n = usable.find((x) => x.id === e.target.value)!; if (!n.models.length) return toast(`${n.name} 目前沒有可用的模型，請到「設定 → AI 連線」檢查`); void change({ provider: n.id, model: n.models[0].id }); }}>{usable.map((x) => <option key={x.id} value={x.id}>{x.name}（{x.method}）</option>)}</select>
          <select aria-label="AI 模型" value={ai.model} onChange={(e) => change({ model: e.target.value })}>{!m && <option value={ai.model}>{ai.model}</option>}{p.models.map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}</select>
          {!!m?.efforts.length && <select aria-label="思考程度" value={effortOf(p.method, m.efforts, ai.effort)} onChange={(e) => change({ effort: e.target.value as typeof ai.effort })}>{m.efforts.map((x) => <option key={x} value={x}>{effortName(p.method, x)}</option>)}</select>}
        </div>
      </header>
    );
  }
}

createRoot(document.getElementById('root')!).render(<StrictMode><Root /></StrictMode>);
