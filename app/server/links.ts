// 檢查出處連結是否有效，以及原文摘句是否真的在網頁上
import { lookup } from 'node:dns/promises';
import { isIP } from 'node:net';
import type { LinkCheck } from '../shared/types.ts';

const isPrivate = (ip: string) => /^(0\.|10\.|127\.|169\.254\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.|100\.(6[4-9]|[7-9]\d|1[01]\d|12[0-7])\.|::1$|::$|f[cd]|fe80|::ffff:)/i.test(ip);
/** 只連公開網站，避免連結指向本機或內部網路的服務 */
async function assertPublic(url: URL) {
  if (!/^https?:$/.test(url.protocol)) throw new Error('只支援 http 與 https');
  const host = url.hostname.replace(/^\[|\]$/g, ''), ips = isIP(host) ? [host] : (await lookup(host, { all: true })).map((x) => x.address);
  if (ips.some(isPrivate)) throw new Error('不檢查本機或內部網路的網址');
}
const squash = (s: string) => s.normalize('NFKC').toLowerCase().replace(/[\s"'“”‘’「」『』*_[\]()（）]/g, '').replace(/[–—−]/g, '-');
const ENT: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', ndash: '-', mdash: '-', times: '×' };
export const pageText = (html: string) => html.replace(/<(script|style|noscript)[\s\S]*?<\/\1>/gi, ' ').replace(/<[^>]+>/g, '')
  .replace(/&(#x?[\da-f]+|\w+);/gi, (m, e: string) => (e[0] === '#' ? String.fromCodePoint(Math.min(0x10ffff, /^#x/i.test(e) ? parseInt(e.slice(2), 16) : Number(e.slice(1))) || 32) : ENT[e.toLowerCase()] ?? m));
export const quoteIn = (page: string, quote: string) => quote.split(/\s*(?:…|\.\.\.)\s*/).map(squash).filter(Boolean).every((q) => squash(page).includes(q));

export async function checkLink(address: string, quote = ''): Promise<LinkCheck> {
  try {
    let url = new URL(address), res: Response;
    for (let n = 0; ; n++) {
      await assertPublic(url);
      res = await fetch(url, { redirect: 'manual', signal: AbortSignal.timeout(12000), headers: { 'user-agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) DirectorDesk link check', accept: 'text/html,*/*' } });
      const to = res.status >= 300 && res.status < 400 && res.headers.get('location');
      if (!to) break;
      await res.body?.cancel();
      if (n >= 5) throw new Error('轉址次數太多');
      url = new URL(to, url);
    }
    if (!res.ok) { await res.body?.cancel(); return { ok: false, status: res.status === 404 ? '找不到網頁（404）' : res.status === 403 || res.status === 429 ? `網站拒絕自動檢查（${res.status}），請自行開啟確認` : `網站回應 ${res.status}`, quoteFound: null }; }
    if (!quote.trim() || !/html|text|json/.test(res.headers.get('content-type') ?? '')) { await res.body?.cancel(); return { ok: true, status: '連結有效', quoteFound: null }; }
    const chunks: Uint8Array[] = []; let size = 0;
    for await (const c of res.body as unknown as AsyncIterable<Uint8Array>) { chunks.push(c); size += c.length; if (size > 6e6) break; }
    const found = quoteIn(pageText(Buffer.concat(chunks).toString('utf8')), quote);
    return { ok: true, status: found ? '連結有效，網頁上有這段原文' : '連結有效，但網頁上找不到這段原文', quoteFound: found };
  } catch (e) {
    const m = (e as Error).message;
    return { ok: false, status: /[\u4e00-\u9fff]/.test(m) ? m : (e as Error).name === 'TimeoutError' ? '網站沒有回應' : '無法連線到這個網址', quoteFound: null };
  }
}
