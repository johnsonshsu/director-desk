// 模型管理：只有使用者按下「下載」才會連網；可暫停、取消、續傳，完成後逐檔核對雜湊
import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { createReadStream, createWriteStream } from 'node:fs';
import { cp, mkdir, readdir, rename, rm, rmdir, stat, statfs, writeFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import { dirname, isAbsolute, join, resolve } from 'node:path';
import { Transform } from 'node:stream';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import type { ModelInfo, ModelsState } from '../shared/types.ts';
import { AppError, inside, readJson, writeJson } from './files.ts';

type Kind = 'tts' | 'asr';
/** hash：大檔是 sha256；小檔是 git 物件雜湊（官方清單只提供這種） */
interface FileSpec { path: string; size: number; hash: string; /** 不在模型來源的檔案，另外指定網址 */ url?: string }
type Engine = ModelInfo['engine'];
export interface ModelSpec { id: string; kind: Kind; /** 沒有指定時用 Python 執行 */ engine?: Engine; name: string; use: string; lang: string; gpu: string; license: string; url: string; version: string; base: string; files: FileSpec[] }
export interface RuntimeSpec { lock: string; python: string; check: string; download: number; installed: number }
export interface Catalog { models: ModelSpec[]; runtimes: Record<Kind, RuntimeSpec>; uv: { url: string; size: number; sha256: string } }

const PY = join(import.meta.dirname, '../python');
const hf = (repo: string, rev: string) => ({ url: `https://huggingface.co/${repo}`, version: rev.slice(0, 7), base: `https://huggingface.co/${repo}/resolve/${rev}/` });
const F = (list: string): FileSpec[] => list.trim().split('\n').map((l) => { const [size, path, hash] = l.trim().split(' '); return { size: Number(size), path, hash }; });
/** 聲音設計要用兩個官方模型：VoiceDesign 依描述產生樣本，Base 照著樣本唸旁白 */
const DESIGN = hf('Qwen/Qwen3-TTS-12Hz-1.7B-VoiceDesign', '5ecdb67327fd37bb2e042aab12ff7391903235d3'), BASE = hf('Qwen/Qwen3-TTS-12Hz-1.7B-Base', 'fd4b254389122332181a7c3db7f27e918eec64e3');
/** 在 Chrome 內執行模型的程式（Microsoft ONNX Runtime Web，MIT）；雜湊和 npm 官方套件核對過 */
const ORT = 'https://cdn.jsdelivr.net/npm/onnxruntime-web@1.31.1/dist/';
/** 版本固定，不會自動更新；檔案大小與雜湊取自官方來源（2026-12-25 查詢） */
export const CATALOG: Catalog = {
  models: [
    { id: 'qwen3-tts-1.7b-customvoice', kind: 'tts', name: 'Qwen3-TTS 1.7B CustomVoice', use: '把旁白變成人聲，內建多種聲音（例如 Serena）', lang: '中文（普通話）、英文等 10 種語言', gpu: '需要 NVIDIA 顯卡，建議顯示記憶體 6 GB 以上', license: 'Apache-2.0', ...hf('Qwen/Qwen3-TTS-12Hz-1.7B-CustomVoice', '0c0e3051f131929182e2c023b9537f8b1c68adfe'), files: F(`
      4908 config.json git:95d74b20b7485f5dfa09d05988d6c606ec226811
      245 generation_config.json git:1872b16d4535564abf2db5d6debe6cddd82b7f2e
      1671839 merges.txt git:20024bfe7c83998e9aeaf98a0cd6a2ce6306c2f0
      3833402552 model.safetensors sha256:38b1d5971bdbd982b561cccec982669a53b0537c3cf5e9bd4778ed07bb2f5137
      127 preprocessor_config.json git:0525dd953bb9241912f7147666f0d535165d5d4f
      2336 speech_tokenizer/config.json git:06cc8dc4c5ec8a1929086b71b98c313020d9268b
      76 speech_tokenizer/configuration.json git:ab58e2eaf53cd14a1a2a7527d9261ceea93a24cd
      682293092 speech_tokenizer/model.safetensors sha256:836b7b357f5ea43e889936a3709af68dfe3751881acefe4ecf0dbd30ba571258
      234 speech_tokenizer/preprocessor_config.json git:ba40914f4f49ab98a8ca545d4892ef7291a39592
      7344 tokenizer_config.json git:6ff9fd60cc623bb54bbd603cbd418c97a11528d7
      2776833 vocab.json git:4783fe10ac3adce15ac8f358ef5462739852c569`) },
    { id: 'qwen3-tts-1.7b-design', kind: 'tts', engine: 'design', name: 'Qwen3-TTS 聲音設計', use: '用文字描述設計自己的聲音，再用這個聲音唸旁白。包含 VoiceDesign 與 Base 兩個模型', lang: '中文（普通話）、英文等 10 種語言', gpu: '需要 NVIDIA 顯卡，建議顯示記憶體 8 GB 以上', license: 'Apache-2.0', ...DESIGN, files: F(`
      4421 design/config.json git:2c2c027c574a85c0d5a5d48e3cfed1a8a051ff9d
      3833402552 design/model.safetensors sha256:391e8db219f292c515297cdceeb43e4eae67cdde35fa57e79a6a8a532fca0522
      245 design/generation_config.json git:1872b16d4535564abf2db5d6debe6cddd82b7f2e
      1671839 design/merges.txt git:20024bfe7c83998e9aeaf98a0cd6a2ce6306c2f0
      127 design/preprocessor_config.json git:0525dd953bb9241912f7147666f0d535165d5d4f
      2336 design/speech_tokenizer/config.json git:06cc8dc4c5ec8a1929086b71b98c313020d9268b
      76 design/speech_tokenizer/configuration.json git:ab58e2eaf53cd14a1a2a7527d9261ceea93a24cd
      682293092 design/speech_tokenizer/model.safetensors sha256:836b7b357f5ea43e889936a3709af68dfe3751881acefe4ecf0dbd30ba571258
      234 design/speech_tokenizer/preprocessor_config.json git:ba40914f4f49ab98a8ca545d4892ef7291a39592
      7344 design/tokenizer_config.json git:6ff9fd60cc623bb54bbd603cbd418c97a11528d7
      2776833 design/vocab.json git:4783fe10ac3adce15ac8f358ef5462739852c569
      4494 base/config.json git:81b57e8e790c07e8fa7f82d8bdfd7574d485c396
      3857413744 base/model.safetensors sha256:38fc7fc51c5e776e840414b6fd443962e9411b9654888fd7913e4da643cb857c
      245 base/generation_config.json git:1872b16d4535564abf2db5d6debe6cddd82b7f2e
      1671839 base/merges.txt git:20024bfe7c83998e9aeaf98a0cd6a2ce6306c2f0
      127 base/preprocessor_config.json git:0525dd953bb9241912f7147666f0d535165d5d4f
      2336 base/speech_tokenizer/config.json git:06cc8dc4c5ec8a1929086b71b98c313020d9268b
      76 base/speech_tokenizer/configuration.json git:ab58e2eaf53cd14a1a2a7527d9261ceea93a24cd
      682293092 base/speech_tokenizer/model.safetensors sha256:836b7b357f5ea43e889936a3709af68dfe3751881acefe4ecf0dbd30ba571258
      234 base/speech_tokenizer/preprocessor_config.json git:ba40914f4f49ab98a8ca545d4892ef7291a39592
      7344 base/tokenizer_config.json git:6ff9fd60cc623bb54bbd603cbd418c97a11528d7
      2776833 base/vocab.json git:4783fe10ac3adce15ac8f358ef5462739852c569`).map((f) => { const i = f.path.indexOf('/'); return { ...f, url: (f.path.startsWith('design/') ? DESIGN : BASE).base + f.path.slice(i + 1) }; }) },
    { id: 'breezyvoice-onnx', kind: 'tts', engine: 'chrome', name: 'BreezyVoice', use: '把旁白變成台灣口音的人聲，可以用注音指定破音字', lang: '中文（台灣口音），可夾雜英文', gpu: '需要支援 WebGPU 的顯示卡，建議顯示記憶體 4 GB 以上；目前只實測過 NVIDIA', license: 'Apache-2.0', ...hf('gnehs/BreezyVoice-ONNX', 'ad76c6f99b9fe151545c37305082aa8aa1e40dea'), files: [...F(`
      56417148 flow_encoder.onnx sha256:3dfe7b51272e257a6c2bd88c9c6320f0163e8713197d9a636e10bbe7bc2acb53
      165054327 flow_estimator.onnx sha256:b877b8e69376b6fc1b1522c839bb1482d184a14c0db54a586d6fdd7d6fa6bc4b
      81911717 hift.onnx sha256:590b16b02c91ac4b1d598af136fb2c542ce313acbca2d2fb92524f118107ce42
      147773898 llm_step.onnx sha256:e961ff966e8c1e9ef59e283fac9ed0814d18cca99a475564e30a106d1e9e9fc7
      8192 sos_task.f32 git:e8719ccc7b9bda4e95afddaf89389c77984bb799
      8388608 speech_embedding.f16 sha256:144a0e103f9bed3c516777bd9e440342b31f20e74c22a054a6cea4038e72a348
      62117414 text_encoder.onnx sha256:bd80ef2a03df578642652030218193eb77a5fc020675a29e25cb499cb85dab69
      816730 tokenizer/multilingual.tiktoken git:a4edf0b719c10d28cd83f8c294449f99ff5d5dc0
      20164 tokenizer/special_tokens.json git:76652209189f9c28607207a7cba5f09b8a9e34b5
      57280 voices/female_zh.feat.f16 git:cd2b1811a37828da3dd08da3bcdbe2ad7c29245e
      27628 voices/female_zh.json git:cff1289151e5eafca842943ef3920b275f9eb932
      63520 voices/male_zh.feat.f16 git:e50be5127b8fac4df91919b579806859ef9ce0fe
      27768 voices/male_zh.json git:ac168f2ae0dfea380349eac8b6d4bbedf4190a49`), ...F(`
      122491 ort/ort.webgpu.bundle.min.mjs sha256:c90275ffcd0e74e8929f527840ce9339399bfd45f11a74887e4b81a893907b70
      28747738 ort/ort-wasm-simd-threaded.asyncify.wasm sha256:ca319e9539cd0f1e291cf56074760121eaf39650f5dbf84b6e52c07f4b2944ec`).map((f) => ({ ...f, url: ORT + f.path.slice(4) }))] },
    { id: 'faster-whisper-large-v3-turbo', kind: 'asr', name: 'faster-whisper large-v3-turbo', use: '找出每個字的時間，讓動畫自動對齊旁白，並提醒可能唸錯的地方', lang: '多國語言，含中文', gpu: '不需要顯卡，用處理器執行', license: 'MIT', ...hf('dropbox-dash/faster-whisper-large-v3-turbo', '0a363e9161cbc7ed1431c9597a8ceaf0c4f78fcf'), files: F(`
      2263 config.json git:0351d1d6870005e865747b781b5d7c23ea0459cd
      1617884929 model.bin sha256:e76620f83d5f5b69efd3d87e3dc180c1bd21df9fbebacfd4335e5e1efcc018da
      340 preprocessor_config.json git:931c77a740890c46365c7ae0c9d350ba3cca908f
      2710337 tokenizer.json git:17456db595adc78a973f97d69d8cb50bc87c0b1c
      1068114 vocabulary.json git:0adcd01e7c237205d593b707e66dd5d7bc785d2d`) },
  ],
  runtimes: {
    tts: { lock: join(PY, 'tts.lock.txt'), python: '3.12', check: 'import torch, soundfile, qwen_tts', download: 3.0e9, installed: 5.3e9 },
    asr: { lock: join(PY, 'asr.lock.txt'), python: '3.12', check: 'import faster_whisper', download: 0.13e9, installed: 0.45e9 },
  },
  uv: { url: 'https://github.com/astral-sh/uv/releases/download/0.13.16/uv-x86_64-pc-windows-msvc.zip', size: 16127513, sha256: '340717c4fb84fe07e4ffe8fa44c2108626992f7a0c8607dfe780ff7cb915c351' },
};
export const SPEAKERS: ModelsState['speakers'] = [
  { id: 'Breezy_female', name: 'BreezyVoice 女聲', gender: 'female', note: '台灣口音', accent: 'tw', engine: 'chrome' }, { id: 'Breezy_male', name: 'BreezyVoice 男聲', gender: 'male', note: '台灣口音', accent: 'tw', engine: 'chrome' },
  { id: 'Serena', gender: 'female', note: '普通話女聲，溫和', accent: 'cn', engine: 'python' }, { id: 'Vivian', gender: 'female', note: '普通話女聲，明亮', accent: 'cn', engine: 'python' }, { id: 'Uncle_Fu', gender: 'male', note: '普通話男聲，低沉', accent: 'cn', engine: 'python' }, { id: 'Dylan', gender: 'male', note: '男聲，北京口音', accent: 'dialect', engine: 'python' }, { id: 'Eric', gender: 'male', note: '男聲，四川口音', accent: 'dialect', engine: 'python' },
];

interface Saved { models: Record<string, { path: string; linked: boolean; verified: string[]; paused?: boolean }>; runtimes: Partial<Record<Kind, { python: string; linked: boolean; dir: string }>> }
interface Live { stop: AbortController; cancel: boolean; step: string; done: number; total: number; finished: Promise<void> }
const exists = (f: string) => stat(f).then(() => true, () => false);
const MARK = 'director-desk.json';
/** Hugging Face 工具共用的下載位置；其他程式下載過的模型會放在這裡 */
export const HUBS = () => [...new Set([process.env.HF_HUB_CACHE, process.env.HF_HOME && join(process.env.HF_HOME, 'hub'), join(homedir(), '.cache/huggingface/hub')].filter((x): x is string => !!x))];

async function hashFile(file: string, spec: { size: number; hash: string }, signal: AbortSignal) {
  const [kind, want] = spec.hash.split(':'), h = createHash(kind === 'git' ? 'sha1' : 'sha256');
  if (kind === 'git') h.update(`blob ${spec.size}\0`);
  await pipeline(createReadStream(file), h, { signal });
  return h.digest('hex') === want;
}
async function folderSize(dir: string): Promise<number> {
  let n = 0;
  for (const e of await readdir(dir, { withFileTypes: true }).catch(() => [])) n += e.isDirectory() ? await folderSize(join(dir, e.name)) : (await stat(join(dir, e.name)).catch(() => ({ size: 0 }))).size;
  return n;
}
/** 不沿用使用者的 Python 與 uv 設定，也不讀寫使用者原有的 Python */
const cleanEnv = (extra: Record<string, string> = {}) => ({ ...Object.fromEntries(Object.entries(process.env).filter(([k]) => !/^(UV_|PIP_|PYTHON|VIRTUAL_ENV|CONDA|HF_)/i.test(k))), ...extra });
export function runPython(python: string, args: string[], o: { signal?: AbortSignal; onLine?(line: string): void; env?: Record<string, string> } = {}) {
  return new Promise<{ code: number | null; err: string }>((ok, no) => {
    const p = spawn(python, args, { windowsHide: true, env: cleanEnv(o.env), signal: o.signal, stdio: ['ignore', 'pipe', 'pipe'] });
    let err = '', rest = '';
    p.stdout.setEncoding('utf8').on('data', (d) => { rest += d; const L = rest.split(/\r?\n/); rest = L.pop()!; for (const l of L) o.onLine?.(l); });
    p.stderr.setEncoding('utf8').on('data', (d) => { err = (err + d).slice(-6000); });
    p.on('error', no); p.on('close', (code) => { if (rest) o.onLine?.(rest); ok({ code, err }); });
  });
}

export class Models {
  #dir: string; #root: () => string; #cat: Catalog;
  #saved: Saved = { models: {}, runtimes: {} };
  #live = new Map<string, Live>(); #errors = new Map<string, string>(); #busy = new Set<string>();
  /** 內建的聲音，加上自己設計的聲音 */
  #designed: () => ModelsState['speakers']; #setup?: Promise<void>;
  constructor(dataDir: string, root: () => string, catalog: Catalog = CATALOG, designed: () => ModelsState['speakers'] = () => []) { this.#dir = dataDir; this.#root = root; this.#cat = catalog; this.#designed = designed; }
  get speakers() { return [...SPEAKERS, ...this.#designed()]; }
  get root() { return this.#root() || join(this.#dir, 'models'); }
  #file = () => join(this.#dir, 'models.json');
  #save = () => writeJson(this.#file(), this.#saved);
  async load() { this.#saved = { models: {}, runtimes: {}, ...(await readJson<Saved>(this.#file()).catch(() => null)) }; }
  #spec(id: string) { const m = this.#cat.models.find((x) => x.id === id); if (!m) throw new AppError('找不到這個模型', 404); return m; }

  /** 還有其他模型用同一套執行套件 */
  #shared = (m: ModelSpec) => this.#cat.models.some((x) => x.id !== m.id && x.kind === m.kind && x.engine !== 'chrome' && this.#saved.models[x.id]);

  /** 檔案是否齊全：只比對檔名與大小，雜湊在下載完成時核對過 */
  async #complete(m: ModelSpec, path: string) { return (await Promise.all(m.files.map((f) => stat(join(path, f.path)).then((s) => s.size === f.size, () => false)))).every(Boolean); }

  async #info(m: ModelSpec): Promise<ModelInfo> {
    const s = this.#saved.models[m.id], live = this.#live.get(m.id), own = m.engine === 'chrome', rt = own ? { download: 0, installed: 0 } : this.#cat.runtimes[m.kind], r = own ? undefined : this.#saved.runtimes[m.kind], bytes = m.files.reduce((a, f) => a + f.size, 0);
    const files = !!s && (await this.#complete(m, s.path)) && (s.linked || m.files.every((f) => s.verified.includes(f.path))), run = own ? 'ok' : r ? ((await exists(r.python)) ? 'ok' : 'broken') : 'none', ready = files && run === 'ok';
    const have = s && !s.linked && !files ? (await Promise.all(m.files.map(async (f) => (await stat(join(s.path, f.path)).catch(() => stat(join(s.path, `${f.path}.part`))).catch(() => ({ size: 0 }))).size))).reduce((a, b) => a + b, 0) : 0;
    return {
      id: m.id, kind: m.kind, engine: m.engine ?? 'python', name: m.name, use: m.use, lang: m.lang, gpu: m.gpu, license: m.license, url: m.url, version: m.version, modelBytes: bytes, runtimeDownload: rt.download, runtimeBytes: rt.installed,
      state: live ? 'down' : ready ? 'ok' : s?.paused ? 'paused' : s || run === 'broken' ? 'broken' : 'none', linked: !!s?.linked, path: s?.path ?? '', runtime: { state: run, linked: !!r?.linked, path: r?.dir ?? '' }, ready,
      progress: live ? { step: live.step, done: live.done, total: live.total } : s?.paused ? { step: '已暫停', done: have, total: bytes } : null, error: this.#errors.get(m.id) ?? '',
      need: (files ? 0 : bytes - have) + (run === 'ok' ? 0 : Math.round(rt.installed * 1.1)), frees: (s && !s.linked ? bytes : 0) + (r && !r.linked && !this.#shared(m) ? rt.installed : 0),
    };
  }
  async free(dir = this.root): Promise<number> {
    for (let d = dir; ; d = dirname(d)) { const s = await statfs(d).catch(() => null); if (s) return s.bavail * s.bsize; if (dirname(d) === d) return 0; }
  }
  view = async (): Promise<ModelsState> => ({ root: this.root, free: await this.free(), models: await Promise.all(this.#cat.models.map((m) => this.#info(m))), speakers: this.speakers });

  /** 可以使用的模型；沒有就回傳 null */
  async use(kind: Kind, engine: Engine = 'python'): Promise<{ python: string; model: string; files: string[]; release(): void } | null> {
    for (const m of this.#cat.models) if (m.kind === kind && (m.engine ?? 'python') === engine && (await this.#info(m)).ready) { this.#busy.add(m.id); return { python: engine === 'chrome' ? '' : this.#saved.runtimes[kind]!.python, model: this.#saved.models[m.id].path, files: m.files.map((f) => f.path), release: () => this.#busy.delete(m.id) }; }
    return null;
  }
  ready = async (kind: Kind, engine: Engine = 'python') => (await Promise.all(this.#cat.models.filter((m) => m.kind === kind && (m.engine ?? 'python') === engine).map((m) => this.#info(m)))).some((m) => m.ready);

  /** 電腦上已經有的模型直接拿來用，不必再下載，也不必填路徑。只讀取，內容逐檔核對過才使用 */
  async discover(hubs: string[]): Promise<boolean> {
    let found = false;
    const dirs = async (d: string) => (await readdir(d, { withFileTypes: true }).catch(() => [])).filter((e) => e.isDirectory()).map((e) => join(d, e.name));
    const places = (await Promise.all((await Promise.all(hubs.map(dirs))).flat().filter((d) => /models--/.test(d)).map((d) => dirs(join(d, 'snapshots'))))).flat();
    for (const m of this.#cat.models) {
      if (!this.#saved.models[m.id]) for (const dir of places) {
        if (!(await this.#complete(m, dir))) continue;
        let same = true; for (const f of m.files) if (!(await hashFile(join(dir, f.path), f, AbortSignal.timeout(300000)).catch(() => false))) { same = false; break; }
        if (!same || this.#saved.models[m.id] || this.#live.has(m.id)) continue;
        this.#saved.models[m.id] = { path: dir, linked: true, verified: [] }; found = true; break;
      }
      // 使用者為另一種模型指定的 Python 環境，如果也有需要的套件就共用
      const r = this.#saved.runtimes[m.kind]; if (m.engine === 'chrome' || !this.#saved.models[m.id] || (r && (await exists(r.python)))) continue;
      for (const x of Object.values(this.#saved.runtimes)) {
        if (!x.linked || x === r || !(await exists(x.python))) continue;
        const t = await runPython(x.python, ['-I', '-c', this.#cat.runtimes[m.kind].check], { signal: AbortSignal.timeout(120000) }).catch(() => null);
        if (t?.code === 0 && !this.#live.has(m.id)) { this.#saved.runtimes[m.kind] = { ...x }; found = true; break; }
      }
    }
    if (found) await this.#save();
    return found;
  }

  /** 開始或繼續下載。只會由使用者按下按鈕後呼叫 */
  async download(id: string) {
    const m = this.#spec(id), v = await this.#info(m), root = resolve(this.root);
    if (this.#live.has(id)) throw new AppError('正在下載中', 409);
    if (v.ready) throw new AppError('這個模型已經可以使用', 409);
    if (root.length > 90) throw new AppError('存放位置的路徑太長，執行套件會無法安裝，請改選較短的位置', 409);
    if ((await this.free()) < v.need + 1e9) throw new AppError(`空間不足：還需要 ${gb(v.need + 1e9)}（含 1 GB 預留），${root} 只剩 ${gb(await this.free())}`, 409);
    const cur = this.#saved.models[id];
    if (!cur || (!cur.linked && v.state === 'broken' && !(await exists(cur.path)))) this.#saved.models[id] = { path: join(root, id), linked: false, verified: [] };
    this.#saved.models[id].paused = true; // 程式中途關閉時，下次會顯示為已暫停
    this.#errors.delete(id);
    const live: Live = { stop: new AbortController(), cancel: false, step: '準備中', done: 0, total: 1, finished: Promise.resolve() };
    this.#live.set(id, live);
    await this.#save();
    live.finished = this.#download(m, live).catch((e) => { if (!live.stop.signal.aborted) this.#errors.set(id, e instanceof AppError ? e.message : `下載沒有完成：${(e as Error).message}`); }).finally(async () => { this.#live.delete(id); if (live.cancel) await this.#undo(m); await this.#save(); });
  }
  async pause(id: string) { const l = this.#live.get(id); l?.stop.abort(); await l?.finished; }
  async cancel(id: string) { const m = this.#spec(id), l = this.#live.get(id); this.#errors.delete(id); if (l) { l.cancel = true; l.stop.abort(); await l.finished; } else { await this.#undo(m); await this.#save(); } }
  busy = () => this.#live.size > 0;
  stopAll = () => Promise.all([...this.#live.keys()].map((id) => this.pause(id)));

  async #download(m: ModelSpec, live: Live) {
    const s = this.#saved.models[m.id], signal = live.stop.signal;
    if (!s.linked) {
      live.total = m.files.reduce((a, f) => a + f.size, 0);
      let before = 0;
      for (const f of m.files) {
        const file = inside(s.path, ...f.path.split('/'));
        if (!s.verified.includes(f.path) || (await stat(file).catch(() => null))?.size !== f.size) {
          s.verified = s.verified.filter((x) => x !== f.path);
          await fetchFile(f.url ?? m.base + f.path, file, f, signal, (n, step) => { live.done = before + n; live.step = step === 'hash' ? `核對 ${f.path}` : '下載模型'; });
          s.verified.push(f.path); await this.#save();
        }
        before += f.size; live.done = before;
      }
    }
    // 兩個模型共用執行套件；同時下載時只安裝一次，後面的等前面裝完
    while (m.engine !== 'chrome') {
      const r = this.#saved.runtimes[m.kind]; if (r && (await exists(r.python))) break;
      signal.throwIfAborted();
      if (!this.#setup) { this.#setup = this.#install(m.kind, live).finally(() => { this.#setup = undefined; }); await this.#setup; break; }
      live.step = '等待執行套件安裝完成'; await Promise.race([this.#setup.catch(() => {}), new Promise((ok) => signal.addEventListener('abort', ok, { once: true }))]);
    }
    delete s.paused;
  }

  /** 在導演台專用的資料夾安裝 Python 與套件；不寫入登錄檔、不改 PATH、不需要管理員權限 */
  async #install(kind: Kind, live: Live) {
    const spec = this.#cat.runtimes[kind], { uv } = this.#cat, base = join(resolve(this.root), 'runtime'), dir = join(base, kind), tools = join(base, 'uv'), cache = join(dir, 'cache'), venv = join(dir, 'venv'), python = join(venv, 'Scripts/python.exe'), signal = live.stop.signal, exe = join(tools, 'uv.exe');
    await mkdir(dir, { recursive: true });
    await writeFile(join(dir, MARK), JSON.stringify({ app: 'director-desk', runtime: kind }));
    if (!(await exists(exe))) {
      const zip = join(tools, 'uv.zip');
      live.step = '下載安裝工具'; live.done = 0; live.total = uv.size;
      await fetchFile(uv.url, zip, { size: uv.size, hash: `sha256:${uv.sha256}` }, signal, (n) => { live.done = n; });
      const r = await runPython(join(process.env.SystemRoot ?? 'C:\\Windows', 'System32/tar.exe'), ['-xf', zip, '-C', tools], { signal });
      if (r.code || !(await exists(exe))) throw new AppError('無法解開安裝工具');
      await rm(zip, { force: true });
    }
    live.step = '下載並安裝執行套件'; live.done = 0; live.total = spec.installed;
    const env = { UV_CACHE_DIR: cache, UV_PYTHON_INSTALL_DIR: join(base, 'python'), UV_PYTHON_PREFERENCE: 'only-managed', UV_PYTHON_INSTALL_BIN: '0', UV_PYTHON_INSTALL_REGISTRY: '0', UV_NO_CONFIG: '1', UV_NO_PROGRESS: '1' };
    // 安裝工具沒有提供進度，改以資料夾大小估算
    let measuring = false;
    const timer = setInterval(async () => { if (measuring) return; measuring = true; try { live.done = Math.min(spec.installed * 0.98, await folderSize(cache)); } finally { measuring = false; } }, 3000);
    try {
      const uvRun = async (args: string[]) => { const r = await runPython(exe, args, { signal, env: isAbsolute(spec.python) ? { ...env, UV_PYTHON_PREFERENCE: 'system' } : env }); if (r.code) throw new AppError(/hash mismatch/i.test(r.err) ? '執行套件和 APP 核對過的內容不同，已停止安裝。請稍後再試一次。' : `執行套件安裝失敗：${r.err.trim().split('\n').map((l) => l.trim()).filter(Boolean).slice(-3).join(' ').slice(0, 400)}`); };
      if (!(await exists(python))) await uvRun(['venv', '--python', spec.python, '--clear', venv]);
      await uvRun(['pip', 'install', '--python', python, '--require-hashes', '-r', spec.lock]);
      live.step = '確認執行套件可以使用';
      const r = await runPython(python, ['-I', '-c', spec.check], { signal });
      if (r.code) throw new AppError(`執行套件安裝後無法使用：${r.err.trim().split('\n').at(-1)}`);
    } finally { clearInterval(timer); }
    await rm(cache, { recursive: true, force: true }).catch(() => {});
    this.#saved.runtimes[kind] = { python, linked: false, dir };
  }

  /** 指定電腦中已有的檔案；只讀取，不會修改或刪除 */
  async link(id: string, path: string, python: string) {
    const m = this.#spec(id);
    if (this.#live.has(id)) throw new AppError('正在下載中，請先取消', 409);
    if (path.trim()) {
      if (!isAbsolute(path.trim())) throw new AppError('請輸入完整的資料夾路徑');
      const dir = resolve(path.trim()), bad: string[] = [];
      for (const f of m.files) { const s = await stat(join(dir, f.path)).catch(() => null); if (s?.size !== f.size) bad.push(`${f.path}（${s ? '大小不符' : '找不到'}）`); }
      if (bad.length) throw new AppError(`這個資料夾不是 ${m.name} ${m.version} 版，或檔案不完整：${bad.slice(0, 4).join('、')}`);
      const cur = this.#saved.models[id];
      if (cur && !cur.linked && resolve(cur.path) !== dir) await this.#discard(m, true);
      if (!cur || cur.linked || resolve(cur.path) !== dir) this.#saved.models[id] = { path: dir, linked: true, verified: [] };
    }
    if (python.trim() && m.engine !== 'chrome') {
      const p = resolve(python.trim()), exe = (await Promise.all([p, join(p, 'python.exe'), join(p, 'Scripts/python.exe')].map(async (x) => /python\.exe$/i.test(x) && (await exists(x)) && x))).find(Boolean);
      if (!isAbsolute(python.trim()) || !exe) throw new AppError('找不到 python.exe，請指定 Python 環境的資料夾');
      const r = await runPython(exe, ['-I', '-c', this.#cat.runtimes[m.kind].check], { signal: AbortSignal.timeout(120000) });
      if (r.code) throw new AppError(`這個 Python 環境缺少需要的套件：${r.err.trim().split('\n').at(-1)}`);
      this.#saved.runtimes[m.kind] = { python: exe, linked: true, dir: p };
    }
    this.#errors.delete(id);
    await this.#save();
  }

  async remove(id: string) {
    const m = this.#spec(id);
    if (this.#live.has(id)) throw new AppError('正在下載中，請先取消', 409);
    if (this.#busy.has(id)) throw new AppError('這個模型正在使用中，請等目前的工作完成', 409);
    await this.#discard(m); await this.#save();
  }
  /** 取消下載：清掉未完成的檔案，但保留使用者指定的模型資料夾 */
  async #undo(m: ModelSpec) { const s = this.#saved.models[m.id]; await this.#discard(m); if (s?.linked) this.#saved.models[m.id] = { path: s.path, linked: true, verified: [] }; }
  /** 只刪除導演台下載的檔案；使用者指定的資料夾只取消登記 */
  async #discard(m: ModelSpec, keepRuntime = false) {
    const s = this.#saved.models[m.id], r = this.#saved.runtimes[m.kind];
    if (s && !s.linked) {
      for (const f of m.files) for (const x of [f.path, `${f.path}.part`]) await rm(inside(s.path, ...x.split('/')), { force: true });
      for (const d of new Set([...m.files.map((f) => dirname(f.path)).filter((d) => d !== '.'), ''])) await rmdir(join(s.path, d)).catch(() => {}); // 還有別的檔案就保留資料夾
    }
    delete this.#saved.models[m.id];
    if (keepRuntime || m.engine === 'chrome' || this.#shared(m)) return; // 別的模型還要用的執行套件要留著
    if (!r?.linked) for (const dir of new Set([r?.dir, join(resolve(this.root), 'runtime', m.kind)])) if (dir && (await exists(join(dir, MARK)))) await rm(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 300 });
    delete this.#saved.runtimes[m.kind];
    // 最後一個執行環境移除後，共用的安裝工具與 Python 也一併移除
    const base = join(resolve(this.root), 'runtime');
    if (!(await exists(join(base, 'tts'))) && !(await exists(join(base, 'asr')))) for (const d of ['uv', 'python']) await rm(join(base, d), { recursive: true, force: true }).catch(() => {});
    await rmdir(base).catch(() => {});
  }
}

export const gb = (n: number) => `${(n / 1e9).toFixed(n < 1e9 ? 2 : 1)} GB`;

/** 下載單一檔案：先寫 .part，中斷後從斷點接續；大小與雜湊都相符才改成正式檔名 */
async function fetchFile(url: string, file: string, spec: { size: number; hash: string }, signal: AbortSignal, onProgress: (done: number, step: 'down' | 'hash') => void) {
  await mkdir(dirname(file), { recursive: true });
  const part = `${file}.part`, old = await stat(file).catch(() => null);
  if (old?.size === spec.size) { onProgress(spec.size, 'hash'); if (await hashFile(file, spec, signal)) return; }
  for (let tries = 1; ; tries++) {
    let have = (await stat(part).catch(() => null))?.size ?? 0;
    if (have > spec.size) { await rm(part, { force: true }); have = 0; }
    try {
      if (have < spec.size) {
        const r = await fetch(url, { signal, headers: have ? { range: `bytes=${have}-` } : {} });
        if (!r.ok || !r.body) { await r.body?.cancel(); throw new AppError(r.status === 404 ? '官方來源已找不到這個檔案' : `官方來源回應錯誤（${r.status}）`); }
        if (r.status !== 206) have = 0; // 對方不支援續傳就從頭開始
        await pipeline(Readable.fromWeb(r.body as never), new Transform({ transform(c, _e, cb) { have += c.length; onProgress(Math.min(have, spec.size), 'down'); cb(have > spec.size ? new AppError('檔案比官方清單大，已停止') : null, c); } }), createWriteStream(part, { flags: have ? 'a' : 'w' }), { signal });
      }
      if (have !== spec.size) throw new Error('連線中斷');
      onProgress(spec.size, 'hash');
      if (!(await hashFile(part, spec, signal))) { await rm(part, { force: true }); throw new AppError(`${url.split('/').at(-1)} 核對不符，已刪除，請重新下載`); }
      await rename(part, file).catch(async () => { await cp(part, file); await rm(part, { force: true }); });
      return;
    } catch (e) {
      if (signal.aborted || e instanceof AppError || tries >= 5) throw e;
      await new Promise((ok) => setTimeout(ok, 500 * tries)); // 網路短暫中斷時自動接續
    }
  }
}
