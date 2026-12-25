// 雲端 TTS：Azure Speech。訊息格式依照微軟公開的 Speech SDK（MIT），用 WebSocket 才能在免費層拿到逐字時間
import { randomUUID } from 'node:crypto';
import { applyReadings, pinyinOf } from '../shared/readings.ts';
import type { Anchor, CloudState, Reading } from '../shared/types.ts';
import type { Credentials } from './credentials.ts';
import { AppError, now } from './files.ts';

const KEY = 'azure-speech', RATE = 48000, HEADER = 'Ocp-Apim-Subscription-Key';
/** 還沒連線時先列出的標準音色；連線後改用這個區域實際提供的清單 */
const STANDARD: CloudState['voices'] = [
  { id: 'zh-TW-HsiaoChenNeural', name: '曉臻', note: '女聲', gender: 'female', accent: 'tw' },
  { id: 'zh-TW-HsiaoYuNeural', name: '曉雨', note: '女聲', gender: 'female', accent: 'tw' },
  { id: 'zh-TW-YunJheNeural', name: '雲哲', note: '男聲', gender: 'male', accent: 'tw' },
  { id: 'zh-CN-XiaoxiaoNeural', name: '曉曉', note: '普通話女聲，溫暖', gender: 'female', accent: 'cn' },
  { id: 'zh-CN-XiaoyiNeural', name: '曉伊', note: '普通話女聲，活潑', gender: 'female', accent: 'cn' },
  { id: 'zh-CN-YunxiNeural', name: '雲希', note: '普通話男聲，年輕', gender: 'male', accent: 'cn' },
  { id: 'zh-CN-YunyangNeural', name: '雲揚', note: '普通話男聲，專業播報', gender: 'male', accent: 'cn' },
  { id: 'zh-CN-YunjianNeural', name: '雲健', note: '普通話男聲，熱情', gender: 'male', accent: 'cn' },
];
/** 台灣國語與普通話 */
export const isVoice = (id: string) => /^zh-(?:TW|CN)-[\w:-]{1,60}$/.test(id);
const localeOf = (id: string) => (id.startsWith('zh-CN-') ? 'zh-CN' : 'zh-TW');
/** Azure 用簡體標示普通話音色，只轉換名稱會用到的字 */
const TRAD: Record<string, string> = Object.fromEntries([...'晓曉云雲梦夢双雙颜顏枫楓杰傑扬揚泽澤语語'].reduce<[string, string][]>((L, c, i, a) => (i % 2 ? L : [...L, [c, a[i + 1]]]), []));
/** Azure 提供的音色特色；沒有對應中文的不顯示 */
const TRAITS: Record<string, string> = { warm: '溫暖', cheerful: '開朗', friendly: '親切', confident: '自信', gentle: '溫和', professional: '專業', casual: '輕鬆', lively: '活潑', calm: '沉穩', bright: '明亮', clear: '清晰', deep: '低沉', positive: '正向', animated: '生動', passion: '熱情', passionate: '熱情', reliable: '可靠', sunshine: '陽光', upbeat: '有活力', crisp: '清脆', pleasant: '悅耳', caring: '關懷', mature: '成熟', young: '年輕', formal: '正式', soft: '柔和', cute: '可愛', authentic: '真誠' };
function voiceOf(v: any): CloudState['voices'][number] {
  const id = String(v.ShortName), cn = localeOf(id) === 'zh-CN', male = v.Gender === 'Male', tags = v.VoiceTag?.VoicePersonalities, traits = Array.isArray(tags) ? [...new Set(tags.map((x) => TRAITS[String(x).toLowerCase()]).filter(Boolean))].slice(0, 2) : [];
  const known = STANDARD.find((x) => x.id === id)?.note, note = known ?? `${cn ? '普通話' : ''}${male ? '男聲' : '女聲'}${traits.length ? `，${traits.join('、')}` : ''}`;
  return { id, name: String(v.LocalName || v.DisplayName).slice(0, 40).replace(/\p{Script=Han}/gu, (c) => (cn && TRAD[c]) || c), gender: male ? 'male' : 'female', accent: cn ? 'cn' : 'tw', note: `${note}${id.includes(':') ? '・HD，單價較高' : ''}` };
}
const PREVIEW = '你好，這是導演台的旁白試聽。我們會用 AI 把複雜的觀念，變成容易看懂的影片。';

const LETTER = /[\p{L}\p{N}]/u;
const escapeXml = (s: string) => s.replace(/[^\t\n\r\u0020-\uD7FF\uE000-\uFFFD\u{10000}-\u{10FFFF}]/gu, '').replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
const unescapeXml = (s: string) => s.replace(/&(?:#(\d+)|#x([\da-f]+)|(amp|lt|gt|quot|apos));/gi, (_, d, h, n) => (n ? ({ amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" } as Record<string, string>)[n.toLowerCase()] : String.fromCodePoint(d ? Number(d) : parseInt(h, 16))));

/** 微軟自訂的 sapi 格式，每個字以空格分開：台灣國語用注音，普通話用拼音加聲調數字 */
const markup = (text: string, readings: Reading[], voice: string) => applyReadings(text, readings).map((x) => (x.zhuyin ? `<phoneme alphabet="sapi" ph="${localeOf(voice) === 'zh-CN' ? pinyinOf(x.zhuyin) : x.zhuyin}">${escapeXml(x.text)}</phoneme>` : escapeXml(x.text))).join('');

export interface Boundary { text: string; at: number; ms: number }
/** 把服務回報的詞對回旁白，換算成每個字的時間；詞內依字數平均分配 */
export function toAnchors(narration: string, L: Boundary[]): Anchor[] {
  const out: Anchor[] = []; let from = 0;
  for (const b of L) {
    const i = b.text ? narration.indexOf(b.text, from) : -1;
    if (i < 0) continue; // 服務改寫過的詞找不到位置，留給後續推算
    const at = [...b.text.matchAll(new RegExp(LETTER, 'gu'))].map((m) => m.index);
    at.forEach((p, k) => { const t = Math.round(b.at + (b.ms * k) / at.length); if (t >= (out.at(-1)?.at ?? 0)) out.push({ pos: i + p, at: t }); });
    from = i + b.text.length;
  }
  return out;
}

/** 剪掉頭尾的安靜（分鏡本來就會留白），並加上 WAV 檔頭 */
export function toWav(pcm: Buffer, rate = RATE): { wav: Buffer; cut: number } {
  const n = pcm.length >> 1, loud = (i: number) => Math.abs(pcm.readInt16LE(i * 2)) > 160, pad = Math.round(rate * 0.04);
  let a = 0, b = n; while (a < n && !loud(a)) a++; while (b > a && !loud(b - 1)) b--;
  a = Math.max(0, a - pad); b = Math.min(n, b + pad * 3);
  const h = Buffer.alloc(44), size = (b - a) * 2;
  h.write('RIFF', 0); h.writeUInt32LE(36 + size, 4); h.write('WAVEfmt ', 8); h.writeUInt32LE(16, 16); h.writeUInt16LE(1, 20); h.writeUInt16LE(1, 22); h.writeUInt32LE(rate, 24); h.writeUInt32LE(rate * 2, 28); h.writeUInt16LE(2, 32); h.writeUInt16LE(16, 34); h.write('data', 36); h.writeUInt32LE(size, 40);
  return { wav: Buffer.concat([h, pcm.subarray(a * 2, b * 2)]), cut: (a / rate) * 1000 };
}

const headersOf = (s: string) => Object.fromEntries(s.split('\r\n').filter(Boolean).map((l) => { const i = l.indexOf(':'); return [l.slice(0, i).trim().toLowerCase(), l.slice(i + 1).trim()]; })) as Record<string, string>;
/** 還沒收到任何聲音就斷線；可以安全重試，不會重複計費 */
class Dropped extends Error {}

export class Azure {
  state: CloudState = { state: 'checking', detail: '檢查中', checkedAt: null, region: '', voices: STANDARD };
  #keys: Credentials; #region: () => string; #base?: string; #previews = new Map<string, Buffer>();
  constructor(keys: Credentials, region: () => string, base?: string) { this.#keys = keys; this.#region = region; this.#base = base; }
  #url = (path: string) => `${this.#base ?? `https://${this.#region()}.tts.speech.microsoft.com`}${path}`;

  async setKey(key: string) { await this.#keys.set(KEY, key); this.#previews.clear(); }
  async deleteKey() { await this.#keys.delete(KEY); this.#previews.clear(); }
  hasKey = async () => !!(await this.#keys.get(KEY));

  #turn = 0;
  async check() {
    const turn = ++this.#turn, late = () => this.#turn !== turn; // 只採用最後開始的那次檢查
    const set = (state: CloudState['state'], detail: string, voices?: CloudState['voices']) => { if (!late()) Object.assign(this.state, { state, detail, checkedAt: now() }, voices && { voices }); };
    try {
      const key = await this.#keys.get(KEY), region = this.#region(); if (late()) return this.state;
      this.state.keyTail = key.slice(-4) || undefined; this.state.region = region;
      if (!key || !region) { set('none', '還沒設定金鑰'); return this.state; }
      const r = await fetch(this.#url('/cognitiveservices/voices/list'), { headers: { [HEADER]: key }, redirect: 'error', signal: AbortSignal.timeout(15000) });
      if (r.status === 401 || r.status === 403) set('login', '金鑰無效，或金鑰和區域不相符');
      else if (r.status === 429) set('quota', '已達用量上限，請稍後再試');
      else if (!r.ok) set('down', `Azure 回應錯誤（${r.status}），請稍後再試`);
      else {
        // 普通話只列一般話，不列東北、河南等方言版本
        const L = ((await r.json()) as any[]).filter((v) => (v.Locale === 'zh-TW' || v.Locale === 'zh-CN') && isVoice(v.ShortName)).map(voiceOf), n = (a: string) => L.filter((v) => v.accent === a).length;
        set('ok', L.length ? `${n('tw')} 個台灣國語、${n('cn')} 個普通話音色` : '這個區域沒有中文音色，請改用其他區域', L.length ? L : STANDARD);
      }
    } catch { set('down', '無法連線到 Azure，請檢查網路與區域名稱'); }
    return this.state;
  }

  /** 產生人聲；回傳聲音檔與逐字時間 */
  async speak(text: string, voice: string, signal: AbortSignal, readings: Reading[] = []): Promise<{ wav: Buffer; auto: Anchor[] }> {
    const key = await this.#keys.get(KEY);
    if (!key || !this.#region()) throw new AppError('Azure Speech 還沒設定金鑰，請到「設定 → 人聲來源」設定', 409);
    for (let n = 0; ; n++) {
      try {
        const { pcm, words } = await this.#once(key, markup(text, readings, voice), voice, signal), { wav, cut } = toWav(pcm), end = ((wav.length - 44) / 2 / RATE) * 1000;
        return { wav, auto: toAnchors(text, words.map((w) => ({ ...w, at: Math.max(0, w.at - cut) }))).filter((a) => a.at <= end) };
      } catch (e) {
        signal.throwIfAborted();
        if (!(e instanceof Dropped)) throw e;
        // 連線被拒時拿不到原因，改用一般查詢判斷是金鑰、額度還是網路問題
        const s = await this.check(); signal.throwIfAborted();
        if (s.state !== 'ok' && s.state !== 'quota') throw new AppError(s.detail, 502);
        if (n >= 2) throw new AppError(`Azure 沒有完成：${e.message || '連線中斷，可能是暫時忙碌或達到每分鐘次數上限，請稍後再試'}`, 502);
        await new Promise<void>((ok) => { const t = setTimeout(done, this.#base ? 20 : [3000, 20000][n]); function done() { clearTimeout(t); signal.removeEventListener('abort', done); ok(); } signal.addEventListener('abort', done); });
        signal.throwIfAborted();
      }
    }
  }

  async preview(voice: string) {
    if (!this.#previews.has(voice)) this.#previews.set(voice, (await this.speak(PREVIEW, voice, AbortSignal.timeout(60000))).wav);
    return this.#previews.get(voice)!;
  }

  #once(key: string, body: string, voice: string, signal: AbortSignal) {
    return new Promise<{ pcm: Buffer; words: Boundary[] }>((ok, no) => {
      signal.throwIfAborted();
      const id = randomUUID().replaceAll('-', ''), audio: Buffer[] = [], words: Boundary[] = [];
      const ws = new WebSocket(this.#url('/tts/cognitiveservices/websocket/v1').replace(/^http/, 'ws'), { headers: { [HEADER]: key, 'X-ConnectionId': id } } as unknown as string[]); // Node 支援自訂標頭，但瀏覽器的型別沒有
      ws.binaryType = 'arraybuffer';
      // 連線還在但一直沒有回應時，不要讓使用者無止盡地等
      const quiet = () => setTimeout(() => end(() => no(new AppError('Azure 太久沒有回應，請稍後再試', 504))), this.#base ? 1500 : 45000);
      let timer = quiet();
      const end = (f: () => void) => { clearTimeout(timer); signal.removeEventListener('abort', abort); ws.onclose = ws.onerror = ws.onmessage = null; ws.close(); f(); };
      const abort = () => end(() => no(signal.reason));
      signal.addEventListener('abort', abort);
      const send = (path: string, type: string, body: string) => ws.send(`Path: ${path}\r\nX-RequestId: ${id}\r\nX-Timestamp: ${new Date().toISOString()}\r\nContent-Type: ${type}\r\n\r\n${body}`);
      ws.onopen = () => {
        send('speech.config', 'application/json', JSON.stringify({ context: { system: { name: 'DirectorDesk', version: '1' } } }));
        send('synthesis.context', 'application/json', JSON.stringify({ synthesis: { audio: { metadataOptions: { bookmarkEnabled: false, punctuationBoundaryEnabled: false, sentenceBoundaryEnabled: false, sessionEndEnabled: true, visemeEnabled: false, wordBoundaryEnabled: true }, outputFormat: `raw-${RATE / 1000}khz-16bit-mono-pcm` }, language: { autoDetection: false } } }));
        send('ssml', 'application/ssml+xml', `<speak version="1.0" xmlns="http://www.w3.org/2001/10/synthesis" xml:lang="${localeOf(voice)}"><voice name="${escapeXml(voice)}">${body}</voice></speak>`);
      };
      ws.onmessage = ({ data }) => {
        clearTimeout(timer); timer = quiet();
        try {
          if (typeof data !== 'string') {
            const b = Buffer.from(data as ArrayBuffer), n = b.readUInt16BE(0);
            if (headersOf(b.toString('latin1', 2, 2 + n)).path?.toLowerCase() === 'audio') audio.push(b.subarray(2 + n));
            return;
          }
          const i = data.indexOf('\r\n\r\n'), path = headersOf(i < 0 ? data : data.slice(0, i)).path?.toLowerCase();
          // 服務的時間單位是 100 奈秒
          if (path === 'audio.metadata') for (const m of JSON.parse(data.slice(i + 4)).Metadata ?? []) if (m.Type === 'WordBoundary') words.push({ text: unescapeXml(String(m.Data.text.Text)), at: m.Data.Offset / 10000, ms: m.Data.Duration / 10000 });
          if (path === 'turn.end') { const pcm = Buffer.concat(audio); end(() => (pcm.length > RATE / 5 ? ok({ pcm, words }) : no(new AppError('Azure 沒有回傳聲音，請確認這個音色仍可使用', 502)))); }
        } catch { end(() => no(new AppError('Azure 回傳的格式不正確', 502))); }
      };
      ws.onerror = () => {}; // 接著一定會收到 close
      ws.onclose = (e) => end(() => {
        const why = e.reason.slice(0, 200);
        if (/quota|exceed/i.test(why)) { Object.assign(this.state, { state: 'quota', detail: 'Azure 額度已用完', checkedAt: now() }); return no(new AppError('Azure 額度已用完，請到 Azure 網站確認用量或方案', 429)); }
        no(audio.length || [1002, 1003, 1007].includes(e.code) ? new AppError(`Azure 沒有完成：${why || '產生途中斷線，請再試一次'}${e.code === 1007 && body.includes('<phoneme') ? '。這段旁白有指定讀音，請檢查「破音字」的注音' : ''}`, 502) : new Dropped(why));
      });
    });
  }
}
