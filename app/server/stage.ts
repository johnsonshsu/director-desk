// 組出動畫沙箱頁面。所有程式都內嵌，頁面本身不需要、也不能連線
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

/** 讀取程式檔並統一換行。瀏覽器解析網頁時會把 CRLF 換成 LF，雜湊必須用同樣的內容計算，否則動畫程式會被擋下 */
export const source = (path: string) => readFileSync(join(import.meta.dirname, '..', path), 'utf8').replace(/\r\n?/g, '\n');
const read = (f: string) => source(`stage/${f}`);
const worker = read('worker.js').replace('/*__PAGE__*/', () => `${['page.js', 'figure.js'].map((f) => read(f).replace(/^export /gm, '')).join('\n')}\n`);
const script = `const WORKER = ${JSON.stringify(worker).replace(/</g, '\\u003c')};\n${read('host.js').replace(/<\/script/gi, '<\\/script')}`;
const rules = `default-src 'none'; script-src 'sha256-${createHash('sha256').update(script).digest('base64')}' blob:; worker-src blob:; style-src 'unsafe-inline'; img-src blob:; connect-src 'none'; form-action 'none'; base-uri 'none'`;
export const STAGE_HTML = `<!DOCTYPE html><html lang="zh-Hant-TW"><head><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="${rules}"><title>動畫</title><style>html,body{margin:0;background:#000;overflow:hidden}svg{position:absolute;inset:0;width:100vw;height:100vh}</style></head><body><div id="stage"></div><script>${script}</script></body></html>`;
/** sandbox 讓這個頁面沒有導演台的身分：不能讀取導演台的資料，也不能呼叫後端 */
export const STAGE_CSP = `${rules}; frame-ancestors 'self'; sandbox allow-scripts`;
