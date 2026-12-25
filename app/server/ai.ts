// AI 轉接層：不同連線方式都提供同一個 ask()，回傳符合 schema 的資料
import type { AiChoice, Effort, Model, Provider, ProviderId, ProviderState } from '../shared/types.ts';
import type { Credentials } from './credentials.ts';
import { AppError, now } from './files.ts';

export interface Picture { type: string; /** base64 */ data: string }
export interface Ask { system: string; prompt: string; schema: object; web?: boolean; images?: Picture[]; /** 要的是一段程式碼：本機模型直接回傳程式碼，不包進 JSON，才不會因為跳脫字元寫壞 */ code?: boolean; signal: AbortSignal }
export interface Answer { data: unknown; outputTokens: number; /** 程式碼還沒寫完就到了長度上限 */ cut?: boolean }
export class AiError extends Error { state?: ProviderState; constructor(message: string, state?: ProviderState) { super(message); this.state = state; } }

const ALL: Effort[] = ['low', 'medium', 'high', 'xhigh', 'max'], LOCAL_EFFORTS: Effort[] = ['low', 'max'];
const CLAUDE: Model[] = [['claude-opus-5-6', 'Claude Opus 5.6'], ['claude-sonnet-5-6', 'Claude Sonnet 5.6'], ['claude-haiku-5-5', 'Claude Haiku 5.5'], ['claude-fable-5-2', 'Claude Fable 5.2']].map(([id, name]) => ({ id, name, efforts: ALL }));
const UNPAID = 'Claude API 會依用量計費，請先看過預估費用並同意，才會開始使用';
const API_VERSION = '2026-10-21';
/** 本機模型一次最多寫這麼多字詞。小模型偶爾會不斷重複、停不下來；一般的動畫約 1,000～2,000，回覆很少超過 6,000 */
const localLimit = (code: boolean, think: boolean) => (code ? 4000 : 12000) + (think ? 12000 : 0);
/** 從回覆中取出程式碼區塊；沒有區塊時視為整段都是程式 */
const codeIn = (s: string) => (/```[\w-]*[ \t]*\r?\n([\s\S]*?)(?:\r?\n[ \t]*```|$)/.exec(s)?.[1] ?? s).trim();

/** 結尾是不是一直在重複同一段：同樣的內容至少連續 6 次，而且超過 120 字 */
export function looping(s: string) {
  for (let n = 1; n <= 160; n++) {
    const need = Math.max(120, n * 6); if (s.length <= need + n) break;
    let k = 0; while (k < need && s[s.length - 1 - k] === s[s.length - 1 - k - n]) k++;
    if (k >= need) return true;
  }
  return false;
}
/** 筆數上限只有本機模型支援；雲端的格式不接受 */
const cloudSchema = (s: object) => JSON.parse(JSON.stringify(s, (k, v) => (k === 'maxItems' ? undefined : v)));

type Status = Pick<Provider, 'state' | 'detail'> & { models?: Model[] };
/** effort 為 undefined 表示模型不支援思考程度 */
type Target = { model: string; effort?: Effort };
interface Adapter { check(signal: AbortSignal): Promise<Status>; ask(c: Target, a: Ask): Promise<Answer> }

const content = (a: Ask) => (a.images?.length ? [...a.images.map((i) => ({ type: 'image', source: { type: 'base64', media_type: i.type, data: i.data } })), { type: 'text', text: a.prompt }] : a.prompt);
const WEB = [{ type: 'web_search_20260318', name: 'web_search', max_uses: 6, allowed_callers: ['direct'] }, { type: 'web_fetch_20260318', name: 'web_fetch', max_uses: 6, max_content_tokens: 30000, allowed_callers: ['direct'] }];
const claudeApi = (keys: Credentials, base: string, /** 使用者是否同意付費 */ paid: () => boolean): Adapter => {
  const call = async (path: string, signal: AbortSignal, body?: object) => {
    const key = await keys.get('claude-api');
    if (!key) throw new AiError('還沒設定 Claude API 金鑰', 'none');
    let res: Response;
    try { res = await fetch(base + path, { method: body ? 'POST' : 'GET', signal, headers: { 'x-api-key': key, 'anthropic-version': API_VERSION, 'content-type': 'application/json' }, body: body && JSON.stringify(body) }); } catch (e) { if (signal.aborted) throw e; throw new AiError('無法連線到 Claude API，請檢查網路', 'down'); }
    const j = await res.json().catch(() => null);
    if (res.ok && j) return j;
    const m = j?.error?.message ?? '';
    if (/web.?(search|fetch).*(not|n't) (be )?enabled/i.test(m)) throw new AiError('你的 API 帳戶沒有開啟網頁搜尋。請帳戶管理員到 Claude Console 的 Capabilities 頁面開啟');
    if (res.status === 401) throw new AiError('API 金鑰無效，請重新設定', 'login');
    if (res.status === 402 || /credit balance/i.test(m)) throw new AiError('API 帳戶餘額不足', 'quota');
    if (res.status === 403) throw new AiError('這組金鑰沒有使用權限');
    if (res.status === 404) throw new AiError('這組金鑰無法使用選擇的模型');
    if (res.status === 429) throw new AiError('已達 API 用量上限，請稍後再試', 'quota');
    if (res.status >= 500) throw new AiError('Claude API 暫時忙碌，請稍後再試');
    throw new AiError(`Claude API 回應錯誤（${res.status}）：${String(m).slice(0, 300)}`);
  };
  return {
    async check(signal) {
      const j = await call('/v1/models?limit=100', signal);
      const models: Model[] = j.data.filter((m: any) => m.capabilities?.structured_outputs?.supported).map((m: any) => ({ id: m.id, name: m.display_name, efforts: ALL.filter((e) => m.capabilities?.effort?.[e]?.supported) }));
      return { state: 'ok', detail: '金鑰有效', models: models.length ? models : undefined };
    },
    async ask(c, a) {
      if ((await keys.get('claude-api')) && !paid()) throw new AiError(UNPAID); // 最後一道把關：沒有同意就不送出會計費的請求
      const messages: object[] = [{ role: 'user', content: content(a) }]; let j, outputTokens = 0;
      // 上網查詢由供應商執行；限制次數與長度，避免用量超出預期。中途暫停時原樣送回，讓它接著查
      for (let n = 0; ; n++) {
        j = await call('/v1/messages', a.signal, { model: c.model, max_tokens: 32000, system: a.system, output_config: { ...(c.effort && { effort: c.effort }), format: { type: 'json_schema', schema: a.schema } }, ...(a.web && { tools: WEB }), messages });
        outputTokens += j.usage?.output_tokens ?? 0;
        if (j.stop_reason !== 'pause_turn' || n >= 4) break;
        messages.push({ role: 'assistant', content: j.content });
      }
      if (j.stop_reason === 'refusal') throw new AiError('AI 基於安全規範拒絕了這個請求，請調整內容後再試');
      if (j.stop_reason === 'max_tokens') throw new AiError('回覆太長被截斷，請減少一次處理的分鏡數量');
      if (j.stop_reason !== 'end_turn') throw new AiError('AI 的回覆格式不完整，請再試一次');
      return { data: JSON.parse(j.content.findLast((b: any) => b.type === 'text')?.text ?? 'null'), outputTokens };
    },
  };
};

const ollama = (url: () => string): Adapter => {
  /** 會深入思考的模型預設就會思考，連改一句話都要等上一分鐘。沒有指定時一律關閉；不接受這個設定的模型不送 */
  const noThink = new Set<string>();
  const call = async (path: string, signal: AbortSignal) => {
    let res: Response;
    try { res = await fetch(new URL(path, url()), { signal }); } catch (e) { if (signal.aborted && (signal.reason as Error)?.name !== 'TimeoutError') throw e; throw new AiError('Ollama 沒有回應，請先啟動 Ollama', 'down'); }
    const j = await res.json().catch(() => null);
    if (!res.ok || !j) throw new AiError(`Ollama 回應錯誤：${j?.error ?? res.status}`);
    return j;
  };
  /** 邊收邊看：模型開始重複就立刻停止，不必等它寫到長度上限 */
  const chat = async (signal: AbortSignal, body: object) => {
    const stop = new AbortController(), down = () => new AiError('Ollama 沒有回應，請先啟動 Ollama', 'down'); let text = '', idea = '', buf = '', n = 0, end: any = null, failed = '';
    const take = (l: string) => { if (!l.trim()) return; const j = JSON.parse(l); if (j.error) failed = String(j.error); text += j.message?.content ?? ''; idea += j.message?.thinking ?? ''; n++; if (j.done || j.done_reason) end = j; };
    try {
      const res = await fetch(new URL('/api/chat', url()), { method: 'POST', signal: AbortSignal.any([signal, stop.signal]), body: JSON.stringify({ ...body, stream: true }) });
      if (!res.ok || !res.body) { const j: any = await res.json().catch(() => null); throw new AiError(`Ollama 回應錯誤：${j?.error ?? res.status}`); }
      for await (const c of res.body.pipeThrough(new TextDecoderStream())) {
        buf += c; const L = buf.split('\n'); buf = L.pop()!; L.forEach(take);
        if (!end && looping(text || idea)) { stop.abort(); return { text, n, why: 'loop' }; }
      }
      take(buf);
    } catch (e) { if (e instanceof AiError || (signal.aborted && (signal.reason as Error)?.name !== 'TimeoutError')) throw e; throw down(); }
    if (failed) throw new AiError(`Ollama 回應錯誤：${failed}`); if (!end) throw down();
    return { text, n: (end.eval_count ?? n) as number, why: (end.done_reason ?? 'stop') as string };
  };
  return {
    async check(signal) {
      const j = await call('/api/tags', signal), models: Model[] = (j.models ?? []).map((m: any) => ({ id: m.name, name: m.name, efforts: m.capabilities?.includes('thinking') ? LOCAL_EFFORTS : [] }));
      return models.length ? { state: 'ok', detail: `${models.length} 個模型`, models } : { state: 'none', detail: 'Ollama 已啟動，但還沒有下載模型', models };
    },
    async ask(c, a) {
      if (a.web) throw new AiError('「AI 找出處」需要上網搜尋，本機模型無法使用。請到「設定 → AI 連線」，把「檢查與查證」改用 Claude');
      const send = async (images?: string[]) => {
        const body = { model: c.model, ...(!a.code && { format: a.schema }), options: { num_predict: localLimit(!!a.code, c.effort === 'max') }, messages: [{ role: 'system', content: a.system }, { role: 'user', content: a.prompt, ...(images && { images }) }] };
        if (noThink.has(c.model)) return chat(a.signal, body);
        try { return await chat(a.signal, { ...body, think: c.effort === 'max' }); } catch (e) { if (!(e instanceof AiError) || !/think/i.test(e.message)) throw e; noThink.add(c.model); return chat(a.signal, body); }
      };
      let used = 0;
      for (let left = 2; ; left--) {
        const r = await send(a.images?.length ? a.images.map((i) => i.data) : undefined).catch((e) => { if (a.images?.length && /image|vision|multimodal/i.test(e.message)) throw new AiError('這個模型看不懂圖片，請換成支援圖片的模型，或不要附上畫面'); throw e; });
        used += r.n;
        // 程式碼由呼叫的一方決定怎麼重寫；其他工作直接重來，多半一次就正常
        if (a.code) return { data: { code: codeIn(r.text) }, outputTokens: used, ...(r.why !== 'stop' && { cut: true }) };
        if (r.why === 'length') throw new AiError('回覆太長被截斷，請縮短內容，或換一個模型');
        if (r.why === 'loop') { if (left) continue; throw new AiError('這個模型一直重複同樣的內容，已經停止。請再試一次，或換一個模型'); }
        return { data: JSON.parse(r.text || 'null'), outputTokens: used };
      }
    },
  };
};

export class Ai {
  providers: Provider[];
  #adapters: Record<ProviderId, Adapter>;
  #keys: Credentials;
  #paid: () => boolean;
  constructor(keys: Credentials, ollamaUrl: () => string, apiBase = 'https://api.anthropic.com', paid = () => false) {
    this.#keys = keys; this.#paid = paid;
    this.#adapters = { 'claude-api': claudeApi(keys, apiBase, paid), ollama: ollama(ollamaUrl) };
    const p = (id: ProviderId, name: string, method: Provider['method'], note: string, models: Model[]): Provider => ({ id, name, method, note, models, state: 'checking', detail: '檢查中', checkedAt: null });
    this.providers = [
      p('claude-api', 'Claude API', 'API KEY', '金鑰存入 Windows 認證管理員，依用量計費', CLAUDE),
      p('ollama', 'Ollama', '本機', '在自己的電腦執行，內容不會傳到網路', []),
    ];
  }
  /** 開始工作前先確認：會計費的 AI 要使用者同意過一次 */
  allow(c: AiChoice) { const p = this.provider(c.provider); if (p.method === 'API KEY' && p.state !== 'none' && !this.#paid()) throw new AppError(UNPAID, 409); }
  provider(id: ProviderId) { const p = this.providers.find((x) => x.id === id); if (!p) throw new AppError('不支援的 AI', 404); return p; }
  #turn: Partial<Record<ProviderId, number>> = {};
  async check(id: ProviderId) {
    // 同時檢查多次時只採用最後開始的那次，避免啟動時的舊結果蓋掉剛設定的金鑰
    const p = this.provider(id), turn = this.#turn[id] = (this.#turn[id] ?? 0) + 1, late = () => this.#turn[id] !== turn;
    try {
      if (id === 'claude-api') { const tail = (await this.#keys.get(id)).slice(-4) || undefined; if (late()) return p; p.keyTail = tail; }
      const { models, ...s } = await this.#adapters[id].check(AbortSignal.timeout(20000)); if (late()) return p;
      Object.assign(p, s, models && { models });
    } catch (e) { if (late()) return p; p.state = (e instanceof AiError && e.state) || 'down'; p.detail = e instanceof AiError || e instanceof AppError ? e.message : '檢查時沒有回應'; }
    p.checkedAt = now();
    return p;
  }
  checkAll = () => Promise.all(this.providers.map((p) => this.check(p.id)));
  async ask(c: AiChoice, a: Ask): Promise<Answer> {
    const p = this.provider(c.provider), ad = this.#adapters[c.provider];
    const effort = p.models.find((m) => m.id === c.model)?.efforts.includes(c.effort) ? c.effort : undefined;
    try { const r = await ad.ask({ model: c.model, effort }, c.provider === 'ollama' ? a : { ...a, schema: cloudSchema(a.schema) }); p.state = 'ok'; p.checkedAt = now(); return r; } catch (e) {
      if (e instanceof AiError && e.state) Object.assign(p, { state: e.state, detail: e.message, checkedAt: now() });
      if (e instanceof SyntaxError) throw new AiError('AI 的回覆格式不完整，請再試一次');
      throw e;
    }
  }
}
