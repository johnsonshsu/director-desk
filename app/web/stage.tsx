// 動畫沙箱的外層：動畫程式只在隔離的 iframe 裡執行，這裡只負責傳資料與時間
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { isPage } from '../shared/page.ts';
import type { StageConfig } from '../shared/timing.ts';
import type { Project, Shot } from '../shared/types.ts';
import { libFile, shotFile, snapFile } from './api.ts';

export class StageLink {
  #frame: HTMLIFrameElement; #wait = new Map<number, { ok(v: unknown): void; no(e: Error): void }>(); #n = 0; #ready: Promise<void>; #keys = new Map<string, string>(); #loaded = new Set<string>(); #busy = false; #next: [string, number] | null = null;
  onError: (id: string, message: string) => void = () => {};
  constructor(frame: HTMLIFrameElement) {
    this.#frame = frame;
    let ready = () => {}; this.#ready = new Promise((ok) => { ready = ok; });
    this.#listen = (e) => {
      if (e.source !== frame.contentWindow) return;
      if (e.data?.ready) return ready();
      const w = this.#wait.get(e.data?.n); this.#wait.delete(e.data?.n);
      if (w) e.data.error ? w.no(new Error(String(e.data.error))) : w.ok(e.data.value);
    };
    addEventListener('message', this.#listen);
    frame.src = '/stage';
  }
  #listen: (e: MessageEvent) => void;
  close() { removeEventListener('message', this.#listen); this.#wait.clear(); }
  async call(t: string, ...args: unknown[]) { await this.#ready; return new Promise((ok, no) => { const n = ++this.#n; this.#wait.set(n, { ok, no }); this.#frame.contentWindow?.postMessage({ n, t, args }, '*'); }); }
  /** 匯入的字體與角色圖片以位元組傳進沙箱，因為沙箱本身不能讀取檔案 */
  async assets(p: Project) {
    const bytes = async (u: string) => { const r = await fetch(u); if (!r.ok) throw new Error('讀不到角色圖片或字體'); return { data: new Uint8Array(await r.arrayBuffer()), type: r.headers.get('content-type') ?? '' }; };
    const fonts = [...new Map(Object.values(p.snapshot.fonts ?? {}).filter((f) => f.file).map((f) => [f.id, f])).values()], images = [...new Set(p.snapshot.characters.flatMap((c) => c.expressions.flatMap((e) => (e.image ? [e.image] : []))))];
    await this.call('assets', { fonts: await Promise.all(fonts.map(async (f) => ({ family: f.family, data: (await bytes(libFile(f.file!))).data }))), images: await Promise.all(images.map(async (id) => ({ id, ...(await bytes(snapFile(p.folder, id))) }))) });
  }
  /** 載入分鏡動畫；程式與時間都沒變就沿用 */
  async load(p: Project, s: Shot, cfg: StageConfig) {
    // 由導演台排版的分鏡沒有動畫檔，內容都在 cfg 裡
    const pic = isPage(s) ? null : s.media.picture; if (!pic && !isPage(s)) return false;
    const key = (pic?.file ?? 'page') + JSON.stringify(cfg);
    if (this.#keys.get(s.id) === key) return true;
    this.#keys.set(s.id, key); this.#loaded.delete(s.id);
    try { let code = ''; if (pic) { const r = await fetch(shotFile(p.folder, s.id, pic.file)); if (!r.ok) throw new Error('找不到動畫檔'); code = await r.text(); } await this.call('load', s.id, code, cfg); if (this.#keys.get(s.id) !== key) return false; this.#loaded.add(s.id); this.#trim(); return true; } catch (e) { if (this.#keys.get(s.id) === key) { this.#keys.delete(s.id); this.onError(s.id, (e as Error).message); } return false; }
  }
  /** 每個動畫佔用一個背景程式，因此最多保留 12 個 */
  #trim() { while (this.#loaded.size > 12) { const id = this.#loaded.values().next().value!; this.#loaded.delete(id); this.#keys.delete(id); void this.call('unload', id).catch(() => {}); } }
  /** 只保留最新的時間：上一格還沒畫完時不排隊 */
  seek(id: string, ms: number) {
    if (!this.#loaded.has(id)) return; // 還在載入；載入完成後頁面會再要求一次
    this.#next = [id, ms]; if (this.#busy) return;
    this.#busy = true;
    void (async () => { while (this.#next) { const [i, t] = this.#next; this.#next = null; try { await this.call('seek', i, t); } catch (e) { if (!this.#loaded.delete(i)) continue; this.#keys.delete(i); this.onError(i, (e as Error).message); } } this.#busy = false; })();
  }
}

/** 16:9 畫面。children 是疊在動畫上的內容（示意圖、字幕） */
export function StageView({ onLink, children }: { onLink(l: StageLink | null): void; children?: ReactNode }) {
  const ref = useRef<HTMLIFrameElement>(null);
  useEffect(() => { const l = new StageLink(ref.current!); onLink(l); return () => { onLink(null); l.close(); }; }, []);
  return <div className="stage"><iframe ref={ref} title="動畫畫面" sandbox="allow-scripts" tabIndex={-1} />{children}</div>;
}

let shared: AudioContext | null = null;
export const audioContext = () => (shared ??= new AudioContext());
const cache = new Map<string, Promise<AudioBuffer>>();
/** 專案刪除後，同名的新專案會用到相同的網址，不能播放舊的聲音 */
export const forgetAudio = (folder: string) => { const at = shotFile(folder, '', '').replace(/\/+$/, '/'); for (const k of cache.keys()) if (k.startsWith(at)) cache.delete(k); };
export function loadVoice(url: string) {
  let b = cache.get(url);
  if (!b) { b = fetch(url).then((r) => { if (!r.ok) throw new Error('讀不到人聲檔'); return r.arrayBuffer(); }).then((x) => audioContext().decodeAudioData(x)); b.catch(() => cache.delete(url)); cache.set(url, b); if (cache.size > 80) cache.delete(cache.keys().next().value!); }
  return b;
}
/** 視覺上的播放鍵 */
export const PlayIcon = ({ on }: { on: boolean }) => <svg viewBox="0 0 16 16" width="16" height="16" aria-hidden="true">{on ? <path d="M4 2h3v12H4zM9 2h3v12H9z" fill="currentColor" /> : <path d="M4 2L13 8L4 14Z" fill="currentColor" />}</svg>;
export const useLatest = <T,>(v: T) => { const r = useRef(v); r.current = v; return r; };
export function useMessage() { const [m, setM] = useState<Record<string, string>>({}); return { m, set: (id: string, t: string) => setM((x) => (x[id] === t ? x : { ...x, [id]: t })), clear: () => setM({}) }; }
