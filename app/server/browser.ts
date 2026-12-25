// 以 DevTools 協定控制無頭瀏覽器，用來試算 AI 寫的動畫；不需要額外套件
import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { AppError } from './files.ts';

const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));
const at = (dirs: (string | undefined)[], file: string) => dirs.filter((d) => d !== undefined).map((d) => join(d, file)).find(existsSync);
export function findBrowser(e = process.env) {
  const pf = [e.ProgramW6432, e.ProgramFiles, e['ProgramFiles(x86)']]; // 由 32 位元的安裝程式啟動時，ProgramFiles 可能指到 x86
  return e.DIRECTOR_BROWSER || at([...pf, e.LOCALAPPDATA], 'Google/Chrome/Application/chrome.exe');
}
export function browserPath() {
  const exe = findBrowser();
  if (!exe) throw new AppError('找不到 Google Chrome，無法檢查動畫或輸出影片。請先安裝 Chrome', 500);
  return exe;
}

export interface Page { /** late：逾時的說明 */ eval<T>(expression: string, timeout: number, late?: string): Promise<T>; send(method: string, params?: object): Promise<any>; close(): Promise<unknown> }
export interface Browser { /** scale 2 表示以兩倍解析度截圖（4K）。傳入網址時直接開啟該網頁 */ page(html: string | URL, scale?: number): Promise<Page>; close(): Promise<void> }

/** gpu：使用顯示卡並可連到本機（127.0.0.1），用來執行語音模型 */
export async function launch({ gpu = false, name = '檢查動畫用的瀏覽器' } = {}): Promise<Browser> {
  const exe = browserPath(), dir = await mkdtemp(join(tmpdir(), 'director-browser-'));
  const proc = spawn(exe, ['--headless=new', '--remote-debugging-port=0', `--user-data-dir=${dir}`, '--no-first-run', '--no-default-browser-check', '--hide-scrollbars', '--mute-audio', '--force-color-profile=srgb', '--font-render-hinting=none',
    '--disable-background-networking', '--disable-component-update', '--disable-sync',
    // 顯示卡繪圖會讓同一格重算後有細微差異，因此固定用處理器繪圖
    gpu ? '--force-high-performance-gpu' : '--disable-gpu',
    // 完全不連網；執行語音模型時只能連到這台電腦
    `--host-resolver-rules=MAP * ~NOTFOUND${gpu ? ' , EXCLUDE 127.0.0.1' : ''}`, '--webrtc-ip-handling-policy=disable_non_proxied_udp', '--force-webrtc-ip-handling-policy', 'about:blank'], { stdio: 'ignore', windowsHide: true });
  let failed = ''; proc.on('error', (e) => { failed = e.message; });
  let port = '', path = '';
  for (let i = 0; i < 120 && !path && !failed; i++) { await wait(125); try { [port, path = ''] = (await readFile(join(dir, 'DevToolsActivePort'), 'utf8')).split('\n'); } catch { /* 尚未就緒 */ } }
  const clean = async () => { if (proc.exitCode === null) { proc.kill(); await Promise.race([new Promise((r) => proc.once('exit', r)), wait(3000)]); } await rm(dir, { recursive: true, force: true, maxRetries: 8, retryDelay: 250 }).catch(() => {}); };
  if (!path) { await clean(); throw new AppError(`${name}無法啟動${failed && `：${failed}`}`, 500); }
  const ws = new WebSocket(`ws://127.0.0.1:${port}${path.trim()}`);
  await new Promise<void>((ok, no) => { ws.onopen = () => ok(); ws.onerror = () => no(new AppError(`無法連線到${name}`, 500)); });
  let n = 0; const pend = new Map<number, { ok(v: any): void; no(e: Error): void; method: string }>();
  ws.onmessage = ({ data }) => { const m = JSON.parse(String(data)), p = pend.get(m.id); if (p) { pend.delete(m.id); if (m.error) p.no(new Error(`${p.method}：${m.error.message}`)); else p.ok(m.result); } };
  ws.onclose = () => { for (const p of pend.values()) p.no(new Error(`${name}已關閉`)); pend.clear(); };
  const send = (method: string, params: object = {}, sessionId?: string) => new Promise<any>((ok, no) => { if (ws.readyState !== 1) return no(new Error(`${name}已關閉`)); pend.set(++n, { ok, no, method }); ws.send(JSON.stringify({ id: n, method, params, sessionId })); });
  return {
    async page(html, scale = 1) {
      const { targetId } = await send('Target.createTarget', { url: 'about:blank' }), { sessionId } = await send('Target.attachToTarget', { targetId, flatten: true }), s = (m: string, p?: object) => send(m, p, sessionId);
      await s('Page.enable'); await s('Runtime.enable');
      await s('Emulation.setDeviceMetricsOverride', { width: 1920, height: 1080, deviceScaleFactor: scale, mobile: false });
      if (html instanceof URL) {
        const r = await s('Page.navigate', { url: html.href }); if (r.errorText) throw new Error(`網頁無法開啟：${r.errorText}`);
        for (let i = 0; i < 100 && (await s('Runtime.evaluate', { expression: 'document.readyState' })).result.value !== 'complete'; i++) await wait(50);
      } else await s('Page.setDocumentContent', { frameId: (await s('Page.getFrameTree')).frameTree.frame.id, html });
      return {
        send: s, close: () => send('Target.closeTarget', { targetId }),
        async eval(expression, timeout, slow = '動畫程式執行太久，已停止') {
          let t: NodeJS.Timeout | undefined; const late = new Promise<never>((_, no) => { t = setTimeout(() => no(new Error(slow)), timeout); });
          try {
            const r = await Promise.race([s('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true }), late]);
            if (r.exceptionDetails) throw new Error((r.exceptionDetails.exception?.description ?? r.exceptionDetails.text).split('\n    at ')[0].replace(/^Error: /, ''));
            return r.result.value;
          } finally { clearTimeout(t); }
        },
      };
    },
    async close() { await Promise.race([send('Browser.close').catch(() => {}), wait(2000)]); if (proc.exitCode === null) await Promise.race([new Promise((r) => proc.once('exit', r)), wait(3000)]); await clean(); },
  };
}
