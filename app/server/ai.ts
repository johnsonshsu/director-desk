// AI 轉接層：不同連線方式都提供同一個 ask()，回傳符合 schema 的資料
import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { delimiter, join } from 'node:path';
import type { AiChoice, Effort, Model, Provider, ProviderId, ProviderState } from '../shared/types.ts';
import type { Credentials } from './credentials.ts';
import { type Edition, EDITION } from './edition.ts';
import { AppError, now } from './files.ts';

export interface Picture { type: string; /** base64 */ data: string }
export interface Ask { system: string; prompt: string; schema: object; web?: boolean; images?: Picture[]; signal: AbortSignal }
export interface Answer { data: unknown; outputTokens: number }
export class AiError extends Error { state?: ProviderState; constructor(message: string, state?: ProviderState) { super(message); this.state = state; } }

const ALL: Effort[] = ['low', 'medium', 'high', 'xhigh', 'max'];
const CLAUDE: Model[] = [['claude-opus-5-6', 'Claude Opus 5.6'], ['claude-sonnet-5-6', 'Claude Sonnet 5.6'], ['claude-haiku-5-5', 'Claude Haiku 5.5'], ['claude-fable-5-2', 'Claude Fable 5.2']].map(([id, name]) => ({ id, name, efforts: ALL }));
const API_VERSION = '2026-10-21';

const find = (env: string, exe: string[]) => process.env[env] || (process.env.PATH ?? '').split(delimiter).filter(Boolean).flatMap((d) => exe.map((e) => join(d, e))).find(existsSync);
/** 只使用使用者自己登入的 CLI，不沿用上層程式的 Claude 環境變數 */
const cleanEnv = () => Object.fromEntries(Object.entries(process.env).filter(([k]) => !/^(CLAUDE|ANTHROPIC)/i.test(k)));

function run(exe: string, args: string[], o: { input?: string; cwd?: string; signal: AbortSignal }) {
  return new Promise<{ code: number | null; out: string; err: string }>((ok, no) => {
    // npm 安裝的 CLI 是 .cmd，需要經由 cmd 執行；這裡的參數都是固定字串，不含使用者輸入
    const cmd = /\.cmd$/i.test(exe);
    const p = spawn(cmd ? process.env.ComSpec ?? 'cmd.exe' : exe, cmd ? ['/d', '/s', '/c', `""${exe}" ${args.join(' ')}"`] : args, { windowsHide: true, windowsVerbatimArguments: cmd, env: cleanEnv(), cwd: o.cwd, signal: o.signal });
    let out = '', err = '';
    p.stdout.setEncoding('utf8').on('data', (d) => { out += d; });
    p.stderr.setEncoding('utf8').on('data', (d) => { err += d; });
    p.on('error', no); p.on('close', (code) => ok({ code, out, err }));
    p.stdin.on('error', () => {}); p.stdin.end(o.input ?? '');
  });
}

type Status = Pick<Provider, 'state' | 'detail'> & { models?: Model[] };
/** effort 為 undefined 表示模型不支援思考程度 */
type Target = { model: string; effort?: Effort };
interface Adapter { check(signal: AbortSignal): Promise<Status>; ask?(c: Target, a: Ask): Promise<Answer> }

const content = (a: Ask) => (a.images?.length ? [...a.images.map((i) => ({ type: 'image', source: { type: 'base64', media_type: i.type, data: i.data } })), { type: 'text', text: a.prompt }] : a.prompt);
const claudeCli: Adapter = {
  async check(signal) {
    const exe = find('DIRECTOR_CLAUDE', ['claude.exe']);
    if (!exe) return { state: 'none', detail: '找不到 claude.exe，請安裝官方 Windows 版 Claude Code' };
    const r = await run(exe, ['auth', 'status'], { signal });
    try { if (JSON.parse(r.out).loggedIn) return { state: 'ok', detail: '已登入' }; } catch { /* 視為未登入 */ }
    return { state: 'login', detail: '請在終端機執行 claude auth login' };
  },
  async ask(c, a) {
    const exe = find('DIRECTOR_CLAUDE', ['claude.exe']);
    if (!exe) throw new AiError('這台電腦沒有安裝 Claude Code', 'none');
    // 在空資料夾執行；除了找出處時可以上網查詢，其他工具一律關閉
    const cwd = await mkdtemp(join(tmpdir(), 'director-ai-')), tools = a.web ? 'WebSearch,WebFetch' : '', pics = !!a.images?.length;
    try {
      const r = await run(exe, ['-p', '--model', c.model, ...(c.effort ? ['--effort', c.effort] : []), `--tools=${tools}`, ...(a.web ? ['--allowedTools', tools] : []), '--strict-mcp-config', '--setting-sources=', '--no-session-persistence', ...(pics ? ['--input-format', 'stream-json', '--output-format', 'stream-json', '--verbose'] : ['--output-format', 'json']), '--json-schema', JSON.stringify(a.schema), '--system-prompt', a.system], { input: pics ? `${JSON.stringify({ type: 'user', message: { role: 'user', content: content(a) } })}\n` : a.prompt, cwd, signal: a.signal });
      let j;
      try { j = pics ? r.out.split('\n').filter((l) => l.trim()).map((l) => JSON.parse(l)) : JSON.parse(r.out); if (pics && !j.some((x: any) => x.type === 'result')) throw 0; } catch { throw cliError(r.err || r.out); }
      if (Array.isArray(j)) j = j.find((x) => x.type === 'result');
      if (!j || j.is_error || !j.structured_output) throw cliError(String(j?.result ?? j?.subtype ?? r.err));
      return { data: j.structured_output, outputTokens: j.usage?.output_tokens ?? 0 };
    } finally { await rm(cwd, { recursive: true, force: true }).catch(() => {}); }
  },
};
function cliError(m: string) {
  if (/authenticat|log ?in|oauth|401/i.test(m)) return new AiError('Claude Code 尚未登入或登入已過期，請在終端機執行 claude auth login', 'login');
  if (/usage limit|limit reached|rate.?limit|hit your limit|429/i.test(m)) return new AiError('月租額度已用完或暫時達到上限，請稍後再試，或改用其他 AI', 'quota');
  return new AiError(`Claude Code 沒有完成：${m.trim().slice(0, 300) || '沒有回傳內容'}`);
}

const codexCli: Adapter = {
  async check(signal) {
    const exe = find('DIRECTOR_CODEX', ['codex.exe', 'codex.cmd']);
    if (!exe) return { state: 'none', detail: '這台電腦沒有安裝 Codex CLI' };
    const r = await run(exe, ['login', 'status'], { signal });
    return /^logged in/im.test(r.out + r.err) ? { state: 'ok', detail: '已登入；使用條款尚未查證，先不開放指派工作' } : { state: 'login', detail: '尚未登入' };
  },
};

const WEB = [{ type: 'web_search_20260318', name: 'web_search', max_uses: 6, allowed_callers: ['direct'] }, { type: 'web_fetch_20260318', name: 'web_fetch', max_uses: 6, max_content_tokens: 30000, allowed_callers: ['direct'] }];
const claudeApi = (keys: Credentials, base: string): Adapter => {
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
  const call = async (path: string, signal: AbortSignal, body?: object) => {
    let res: Response;
    try { res = await fetch(new URL(path, url()), { method: body ? 'POST' : 'GET', signal, body: body && JSON.stringify(body) }); } catch (e) { if (signal.aborted && (signal.reason as Error)?.name !== 'TimeoutError') throw e; throw new AiError('Ollama 沒有回應，請先啟動 Ollama', 'down'); }
    const j = await res.json().catch(() => null);
    if (!res.ok || !j) throw new AiError(`Ollama 回應錯誤：${j?.error ?? res.status}`);
    return j;
  };
  return {
    async check(signal) {
      const j = await call('/api/tags', signal), models: Model[] = (j.models ?? []).map((m: any) => ({ id: m.name, name: m.name, efforts: [] }));
      return models.length ? { state: 'ok', detail: `${models.length} 個模型`, models } : { state: 'none', detail: 'Ollama 已啟動，但還沒有下載模型', models };
    },
    async ask(c, a) {
      if (a.web) throw new AiError('「AI 找出處」需要上網搜尋，本機模型無法使用。請到「設定 → AI 連線」，把「檢查與查證」改用 Claude');
      const send = (images?: string[]) => call('/api/chat', a.signal, { model: c.model, stream: false, format: a.schema, messages: [{ role: 'system', content: a.system }, { role: 'user', content: a.prompt, ...(images && { images }) }] });
      const j = await send(a.images?.length ? a.images.map((i) => i.data) : undefined).catch((e) => { if (a.images?.length && /image|vision|multimodal/i.test(e.message)) throw new AiError('這個模型看不懂圖片，請換成支援圖片的模型，或不要附上畫面'); throw e; });
      return { data: JSON.parse(j.message?.content || 'null'), outputTokens: j.eval_count ?? 0 };
    },
  };
};

export class Ai {
  providers: Provider[];
  #adapters: Record<ProviderId, Adapter>;
  #keys: Credentials;
  constructor(keys: Credentials, ollamaUrl: () => string, apiBase = 'https://api.anthropic.com', edition: Edition = EDITION) {
    this.#keys = keys;
    this.#adapters = { 'claude-cli': claudeCli, 'codex-cli': codexCli, 'claude-api': claudeApi(keys, apiBase), ollama: ollama(ollamaUrl) };
    const p = (id: ProviderId, name: string, method: Provider['method'], note: string, models: Model[]): Provider => ({ id, name, method, note, models, state: 'checking', detail: '檢查中', checkedAt: null, usable: !!this.#adapters[id].ask });
    this.providers = [
      p('claude-cli', 'Claude Code', '月租', '使用你自己登入的官方程式，導演台不保存帳號密碼', CLAUDE),
      p('codex-cli', 'Codex CLI', '月租', '使用條款尚未查證，目前只顯示登入狀態', []),
      p('claude-api', 'Claude API', 'API KEY', '金鑰存入 Windows 認證管理員，依用量計費', CLAUDE),
      p('ollama', 'Ollama', '本機', '在自己的電腦執行，內容不會傳到網路', []),
    ].filter((x) => edition !== 'student' || x.method !== '月租'); // 月租只供本人使用，學員版不提供
  }
  provider(id: ProviderId) { const p = this.providers.find((x) => x.id === id); if (!p) throw new AppError('不支援的 AI', 404); return p; }
  async check(id: ProviderId) {
    const p = this.provider(id);
    try {
      if (id === 'claude-api') p.keyTail = (await this.#keys.get(id)).slice(-4) || undefined;
      const { models, ...s } = await this.#adapters[id].check(AbortSignal.timeout(20000));
      Object.assign(p, s, models && { models });
    } catch (e) { p.state = (e instanceof AiError && e.state) || 'down'; p.detail = e instanceof AiError || e instanceof AppError ? e.message : '檢查時沒有回應'; }
    p.checkedAt = now();
    return p;
  }
  checkAll = () => Promise.all(this.providers.map((p) => this.check(p.id)));
  async ask(c: AiChoice, a: Ask): Promise<Answer> {
    const p = this.provider(c.provider), ad = this.#adapters[c.provider];
    if (!ad.ask) throw new AiError(`${p.name} 目前不能指派工作，請到「設定 → AI 連線」更換`);
    const effort = p.models.find((m) => m.id === c.model)?.efforts.includes(c.effort) ? c.effort : undefined;
    try { const r = await ad.ask({ model: c.model, effort }, a); p.state = 'ok'; p.checkedAt = now(); return r; } catch (e) {
      if (e instanceof AiError && e.state) Object.assign(p, { state: e.state, detail: e.message, checkedAt: now() });
      if (e instanceof SyntaxError) throw new AiError('AI 的回覆格式不完整，請再試一次');
      throw e;
    }
  }
}
