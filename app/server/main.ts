// 本機後端入口：只監聽 127.0.0.1，自動找可用的連接埠
import { spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { createReadStream, readFileSync } from 'node:fs';
import { readFile, rm, stat } from 'node:fs/promises';
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import { dirname, extname, isAbsolute, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { IMAGE_EXT, VIDEO_EXT } from '../shared/clip.ts';
import { needsPicture } from '../shared/rules.ts';
import { bodyProblem, isGender, voiceClash, voicesOf } from '../shared/voices.ts';
import type { AiChoice, AppState, Character, ExportRequest, Fit, Job, JobInput, LibraryKind, Op, Project, ProviderId, Settings, TaskKind, TemplatePart } from '../shared/types.ts';
import { Ai, type Picture } from './ai.ts';
import { Azure, isVoice } from './azure.ts';
import { Designs } from './designs.ts';
import { findBrowser, launch } from './browser.ts';
import { Credentials } from './credentials.ts';
import { EXPLORER, NAMES, overlap, PROGRAM, ROOT } from './place.ts';
import { AppError, inside, readJson, safeName, stamp, writeJson } from './files.ts';
import { grab } from './frames.ts';
import { missingChars } from './glyphs.ts';
import { handoffMarkdown } from './handoff.ts';
import { Jobs, type Look } from './jobs.ts';
import { LibraryStore } from './library.ts';
import { Media } from './media.ts';
import { type Catalog, HUBS, Models } from './models.ts';
import { STAGE_CSP, STAGE_HTML } from './stage.ts';
import { checkLink } from './links.ts';
import { probe } from './ffmpeg.ts';
import { ProjectStore } from './projects.ts';
import { recycle } from './recycle.ts';
import { MAX_BYTES, Templates } from './templates.ts';
import { Renderer } from './render.ts';
import { receive } from './upload.ts';

const VERSION: string = JSON.parse(readFileSync(join(ROOT, 'package.json'), 'utf8')).version;
const MIME: Record<string, string> = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.svg': 'image/svg+xml', '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.webp': 'image/webp', '.ttf': 'font/ttf', '.otf': 'font/otf', '.mp3': 'audio/mpeg', '.wav': 'audio/wav', '.m4a': 'audio/mp4', '.ogg': 'audio/ogg', '.flac': 'audio/flac', '.txt': 'text/plain; charset=utf-8', '.mp4': 'video/mp4', '.m4v': 'video/mp4', '.mov': 'video/mp4', '.webm': 'video/webm', '.mkv': 'video/webm', '.srt': 'text/plain; charset=utf-8' };
const PAGE_CSP = "default-src 'none'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; font-src 'self'; media-src 'self' blob:; connect-src 'self'; frame-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'";
/** 使用者匯入的檔案單獨開啟時也不能執行程式 */
const FILE_CSP = "default-src 'none'; style-src 'unsafe-inline'; sandbox";
const KINDS: LibraryKind[] = ['characters', 'styles', 'fonts', 'audio'];

export interface Options { dataDir: string; apiBase?: string; speechBase?: string; credentialPrefix?: string; port?: number; catalog?: Catalog; /** 到哪些資料夾尋找已經下載過的模型 */ hubs?: string[]; /** 測試時不使用真正的資源回收筒 */ recycle?: typeof recycle }

export async function start(o: Options) {
  const lib = new LibraryStore(o.dataDir);
  await lib.load();
  const store = new ProjectStore(lib), keys = new Credentials(o.credentialPrefix), ai = new Ai(keys, () => lib.settings.ollamaUrl, o.apiBase, () => !!lib.settings.agreed?.paid), jobs = new Jobs(store, ai, () => lib.settings, look), designs = new Designs(o.dataDir), models = new Models(o.dataDir, () => lib.settings.modelsRoot, o.catalog, designs.speakers), azure = new Azure(keys, () => lib.settings.azureRegion, o.speechBase), media = new Media(store, ai, models, azure, designs, () => lib.settings, (folder, ids, signal, onStep) => jobs.finish(folder, { kind: 'sfx', ids, note: '' }, signal, onStep)), renders = new Renderer(store), templates = new Templates(o.dataDir, lib, store);
  await models.load(); await designs.load();
  const found = models.discover(o.hubs ?? []).catch((e) => { console.error(e); return false; });
  /** 修改單要給 AI 看的畫面。畫面抓不到時只送文字，不擋下修改 */
  async function look(p: Project, l: Look, signal: AbortSignal) {
    const out: Picture[] = [], s = p.shots.find((x) => x.id === l.shotId)!;
    if (p.snapshot.style && !needsPicture(s)) {
      const b = await launch();
      try { for (const x of await grab(b, p, s, [l.at], { libDir: lib.filesDir, region: l.region, signal })) out.push({ type: 'image/jpeg', data: x.toString('base64') }); } catch (e) { signal.throwIfAborted(); console.error(e); } finally { await b.close(); }
    }
    if (l.screenshot) out.push({ type: MIME[extname(l.screenshot).toLowerCase()], data: await readFile(inside(p.path, 'proof', l.screenshot), 'base64').catch(() => { throw new AppError('找不到附上的截圖，請重新貼上'); }) });
    return out;
  }
  let origin = '';

  const state = async (): Promise<AppState> => ({ version: VERSION, browser: !!findBrowser(), settings: lib.settings, providers: ai.providers, library: lib.library, dataDir: o.dataDir, rootWarning: /onedrive|dropbox|google ?drive/i.test(lib.settings.projectsRoot) ? '這個位置會同步到雲端。影片檔很大，建議改放在不會同步的資料夾。' : '', models: await models.view(), cloud: { ...azure.state, region: lib.settings.azureRegion } });
  const json = async <T>(req: IncomingMessage): Promise<T> => {
    if (!/^application\/json/.test(req.headers['content-type'] ?? '')) throw new AppError('資料格式不正確', 415);
    const parts: Buffer[] = []; let size = 0;
    for await (const c of req) { size += c.length; if (size > 4e6) throw new AppError('資料太大', 413); parts.push(c); }
    try { return JSON.parse(Buffer.concat(parts).toString('utf8')); } catch { throw new AppError('資料格式不正確'); }
  };
  const checkChoice = (c: AiChoice): AiChoice => {
    ai.provider(c.provider);
    if (typeof c.model !== 'string' || !/^[\w.:/@-]{1,120}$/.test(c.model)) throw new AppError('請選擇模型');
    if (!['low', 'medium', 'high', 'xhigh', 'max'].includes(c.effort)) throw new AppError('思考程度不正確');
    return { provider: c.provider, model: c.model, effort: c.effort };
  };

  const checkVoice = (v: Settings['voice']): Settings['voice'] => {
    if (!['record', 'local', 'cloud'].includes(v.source) || (v.source === 'cloud' ? !isVoice(v.speaker) : !/^\w{0,40}$/.test(v.speaker))) throw new AppError('人聲來源不正確');
    return { source: v.source, speaker: v.source === 'record' ? '' : v.speaker };
  };

  /** 性別和聲音不符時不能儲存 */
  const checkCharacter = (c: Character): Character => {
    if (c.gender !== undefined && !isGender(c.gender)) throw new AppError('請選擇角色的性別');
    const x = { ...c, voice: c.voice && checkVoice(c.voice) }, bad = voiceClash(x, x.voice, voicesOf(models.speakers, azure.state.voices)); if (bad) throw new AppError(`${bad}，請改用相符的聲音`);
    const P = Array.isArray(c.poses) ? c.poses : [], fit = (f: unknown) => (Array.isArray(f) && f.length === 7 && f.every(Number.isFinite) ? { fit: f as Fit } : {});
    const full = c.body === 'full', y: Character = { ...x, expressions: c.expressions.map(({ fit: f, ...e }) => ({ ...e, ...(e.image && fit(f)) })), body: full ? 'full' : undefined, art: c.art && { kind: c.art.kind === '2d' ? '2d' : '3d', build: c.art.build === 'normal' ? 'normal' : 'q' }, poses: P.length ? P.map((e) => ({ name: String(e.name ?? '').trim().slice(0, 40), use: String(e.use ?? '').trim().slice(0, 200), image: String(e.image ?? ''), ...(e.moves && { moves: e.moves }), ...fit(e.fit) })) : undefined };
    if (P.length > 30) throw new AppError('一個角色最多 30 個姿勢'); const wrong = bodyProblem(y); if (wrong) throw new AppError(wrong);
    return y;
  };

  const inProgram = (dir: string) => `${resolve(dir)}\\`.toLowerCase().startsWith(`${PROGRAM}\\`.toLowerCase());
  async function saveSettings(patch: Partial<Settings>) {
    const s = structuredClone(lib.settings);
    if (patch.projectsRoot !== undefined) {
      const dir = patch.projectsRoot.trim();
      if (!isAbsolute(dir)) throw new AppError('請輸入完整路徑，例如 D:\\影片專案');
      if (inProgram(dir)) throw new AppError('專案不能放在程式資料夾內');
      // 專案與模型分開存放：刪除或搬移專案時不會影響共用的模型
      if (overlap(dir, patch.modelsRoot?.trim() || models.root)) throw new AppError('專案與模型要放在不同的資料夾，其中一個也不能放在另一個裡面');
      s.projectsRoot = resolve(dir);
      const at = await stat(s.projectsRoot).catch(() => null);
      if (at && !at.isDirectory()) throw new AppError('這個路徑是檔案，不是資料夾');
      if (!at && !(await stat(dirname(s.projectsRoot)).catch(() => null))) throw new AppError('找不到上一層資料夾，請確認路徑');
    }
    if (patch.reviewer !== undefined) s.reviewer = String(patch.reviewer).trim().slice(0, 40);
    if (patch.ollamaUrl !== undefined) {
      let u: URL; try { u = new URL(patch.ollamaUrl); } catch { throw new AppError('Ollama 網址不正確'); }
      if (!['127.0.0.1', 'localhost', '[::1]'].includes(u.hostname) || u.protocol !== 'http:') throw new AppError('Ollama 只支援這台電腦上的網址，例如 http://127.0.0.1:11434');
      s.ollamaUrl = u.origin;
    }
    if (patch.ai) s.ai = checkChoice(patch.ai);
    if (patch.tasks) s.tasks = Object.fromEntries((['script', 'storyboard', 'review', 'animation'] as const).flatMap((k) => (patch.tasks![k] ? [[k, checkChoice(patch.tasks![k]!)]] : [])));
    if (patch.agreed) s.agreed = { ...s.agreed, ...Object.fromEntries((['paid', 'asr'] as const).flatMap((k) => (typeof patch.agreed![k] === 'boolean' ? [[k, patch.agreed![k]]] : []))) };
    if (patch.voice) s.voice = checkVoice(patch.voice);
    if (patch.modelsRoot !== undefined) {
      const dir = patch.modelsRoot.trim();
      if (dir && !isAbsolute(dir)) throw new AppError('請輸入完整路徑，例如 D:\\模型');
      if (dir && inProgram(dir)) throw new AppError('模型不能放在程式資料夾內');
      if (overlap(dir || join(o.dataDir, 'models'), s.projectsRoot)) throw new AppError('模型由所有專案共用，不能和專案放在一起。請選擇專案資料夾以外的位置');
      if (dir && !(await stat(dir).catch(() => null)) && !(await stat(dirname(resolve(dir))).catch(() => null))) throw new AppError('找不到上一層資料夾，請確認路徑');
      if ((await models.view()).models.some((m) => m.state === 'down' || m.state === 'paused')) throw new AppError('有模型還沒下載完，請先完成或取消，再更換位置', 409);
      s.modelsRoot = dir && resolve(dir);
    }
    lib.settings = s; await lib.saveSettings();
  }

  /** 還原版本與套用範本會改動整個專案，製作中的工作會寫入舊內容，因此要先等它完成 */
  const idle = (folder: string) => { if (jobs.busy(folder) || media.busy(folder) || renders.busy(folder)) throw new AppError('這個專案有工作正在進行（AI、人聲、動畫或輸出），請等它完成或先取消', 409); };

  async function sendFile(req: IncomingMessage, res: ServerResponse, file: string, csp: string, cache: string) {
    const s = await stat(file).catch(() => null);
    if (!s?.isFile()) throw new AppError('找不到檔案', 404);
    const h = { 'content-type': file.endsWith('.js') && csp === FILE_CSP ? 'text/plain; charset=utf-8' : MIME[extname(file).toLowerCase()] ?? 'application/octet-stream', 'content-security-policy': csp, 'cache-control': cache, 'accept-ranges': 'bytes' };
    const m = /^bytes=(\d*)-(\d*)$/.exec(req.headers.range ?? '');
    if (m && (m[1] || m[2])) { // 播放音檔時跳到指定位置
      const a = m[1] ? Number(m[1]) : Math.max(0, s.size - Number(m[2])), b = m[1] && m[2] ? Math.min(Number(m[2]), s.size - 1) : s.size - 1;
      if (a > b) { res.writeHead(416, { 'content-range': `bytes */${s.size}` }).end(); return; }
      res.writeHead(206, { ...h, 'content-range': `bytes ${a}-${b}/${s.size}`, 'content-length': b - a + 1 });
      createReadStream(file, { start: a, end: b }).on('error', () => res.destroy()).pipe(res); return;
    }
    res.writeHead(200, { ...h, 'content-length': s.size });
    createReadStream(file).on('error', () => res.destroy()).pipe(res);
  }

  async function api(req: IncomingMessage, url: URL, path: string[]): Promise<unknown> {
    const route = `${req.method} ${path[0]}`, [, a, b, c] = path;
    switch (route) {
      case 'GET ping': return { app: 'director-desk', version: VERSION, busy: jobs.busy() || media.busy() || renders.busy() || models.busy() };
      case 'GET state': return state();
      case 'GET licenses': return readJson(join(ROOT, 'licenses/index.json'));
      case 'PATCH settings': await saveSettings(await json(req)); return state();
      case 'POST check': await (a ? ai.check(a as ProviderId) : ai.checkAll()); return state();
      case 'PUT key': {
        const { key } = await json<{ key: string }>(req);
        if (typeof key !== 'string' || !/^[\x21-\x7e]{20,400}$/.test(key.trim())) throw new AppError('金鑰格式不正確');
        await keys.set('claude-api', key.trim()); await ai.check('claude-api'); return state();
      }
      case 'DELETE key': await keys.delete('claude-api'); await ai.check('claude-api'); return state();
      case 'PUT cloud': {
        const { key: raw, region: r } = await json<{ key: string; region: string }>(req), key = String(raw ?? '').trim(), region = String(r ?? '').toLowerCase().replace(/[\s-]/g, '');
        // 區域會成為網址的一部分，只接受英數字，避免金鑰送到其他網站
        if (!/^[a-z]{3,30}\d{0,2}$/.test(region)) throw new AppError('區域不正確，例如 eastasia');
        if (key ? !/^[A-Za-z0-9]{20,200}$/.test(key) : !(await azure.hasKey())) throw new AppError('金鑰格式不正確');
        if (key) await azure.setKey(key);
        lib.settings = { ...lib.settings, azureRegion: region }; await lib.saveSettings(); await azure.check(); return state();
      }
      case 'DELETE cloud': await azure.deleteKey(); await azure.check(); return state();
      case 'POST cloud': {
        if (a === 'check') { await azure.check(); return state(); }
        if (a !== 'preview') break;
        const { voice } = await json<{ voice: string }>(req);
        if (!isVoice(String(voice))) throw new AppError('人聲來源不正確');
        return { wav: (await azure.preview(voice)).toString('base64') };
      }
      // 自己設計的聲音：產生試聽、儲存、再聽一次、刪除
      case 'POST voices': {
        if (a === 'design') {
          const { gender, desc } = await json<{ gender: string; desc: string }>(req), stop = new AbortController(), off = () => stop.abort(), { socket } = req;
          socket.once('close', off); try { return await media.design(gender, desc, stop.signal); } finally { socket.off('close', off); }
        }
        if (a !== 'save') break;
        const { id, name } = await json<{ id: string; name: string }>(req); await designs.save(String(id), String(name ?? '')); return state();
      }
      case 'GET voices': return { wav: (await designs.sample(a ?? '')).toString('base64') };
      case 'DELETE voices': {
        const x = designs.get(a ?? ''), who = lib.library.characters.filter((c) => c.voice?.speaker === x.id).map((c) => `角色「${c.name}」`); if (lib.settings.voice.speaker === x.id) who.push('預設人聲');
        if (who.length) throw new AppError(`${who.join('、')}正在使用「${x.name}」，請先改用其他聲音`, 409);
        await designs.remove(x.id); return state();
      }
      case 'PUT library': if (!KINDS.includes(a as LibraryKind)) break; { const item = await json<Character>(req); await lib.put(a as LibraryKind, a === 'characters' ? checkCharacter(item) : item); } return state();
      case 'DELETE library': if (!KINDS.includes(a as LibraryKind)) break; await lib.remove(a as LibraryKind, b); return state();
      case 'POST upload': {
        if (a !== 'image' && a !== 'font' && a !== 'audio') break;
        const name = url.searchParams.get('name') ?? '', file = `${stamp()}${extname(name).toLowerCase()}`, full = inside(lib.filesDir, file);
        await receive(req, full, a);
        if (a !== 'font') return { file };
        try { return { file, missing: (await missingChars(full, '的一是不了人我在有他這為之大來以個中上們到說國和地也子時道出而要於就下得可你年生自會那後能對著事其裡所去行過家十用發天如然作方成者多日都三小軍二無同麼經法當起與好看學進種將還分此心前面又定見只主沒公從灣臺，。、？！：；「」（）0123456789%ABCabc')).join('') }; } catch { await rm(full, { force: true }); throw new AppError('無法讀取這個字體檔，請換一個 .ttf 或 .otf 檔'); }
      }
      case 'GET models': return models.view();
      case 'POST models': {
        if (b === 'download') await models.download(a); else if (b === 'pause') await models.pause(a); else if (b === 'cancel') await models.cancel(a); else if (b === 'remove') await models.remove(a);
        else if (b === 'link') { const { path: dir, python } = await json<{ path: string; python: string }>(req); await models.link(a, String(dir ?? ''), String(python ?? '')); } else break;
        return models.view();
      }
      case 'DELETE media': if (b === 'dismiss') media.dismiss(a); else media.cancel(a); return {};
      case 'DELETE render': if (b === 'dismiss') renders.dismiss(a); else renders.cancel(a); return {};
      case 'POST render': if (b === 'pause') renders.pause(a); else if (b === 'resume') renders.resume(a); else break; return {};
      case 'POST link': { const { url: u, quote } = await json<{ url: string; quote: string }>(req); return checkLink(String(u), String(quote ?? '')); }
      case 'GET jobs': return jobs.get(a);
      case 'DELETE jobs': jobs.cancel(a); return {};
      case 'GET templates': return templates.list();
      case 'DELETE templates': await templates.remove(a); return templates.list();
      case 'POST templates': {
        if (a === 'import') {
          const parts: Buffer[] = []; let size = 0;
          for await (const c of req) { size += c.length; if (size > MAX_BYTES) throw new AppError('範本檔太大，上限 300 MB', 413); parts.push(c); }
          return templates.import(Buffer.concat(parts));
        }
        if (a === 'export') return templates.export(await json<ExportRequest>(req));
        if (b === 'new') { const { name, parts, code } = await json<{ name: string; parts: TemplatePart[]; code?: string }>(req); return templates.create(a, name, parts, code); }
        if (b === 'apply') { const { folder, parts } = await json<{ folder: string; parts: TemplatePart[] }>(req); idle(String(folder)); return templates.apply(a, String(folder), parts); }
        break;
      }
      case 'GET projects':
        if (!a) return store.list();
        if (!b) return store.get(a);
        if (b === 'media') return media.list(a);
        if (b === 'render') return renders.info(a);
        if (b === 'probe') return probe(inside(store.dir(a), 'assets', c ?? ''));
        if (b === 'versions') return store.versions(a);
        if (b === 'compare' && c && path[4]) return store.compare(a, c, path[4]);
        if (b === 'handoff') return { markdown: handoffMarkdown(await store.get(a)) };
        break;
      case 'DELETE projects': if (!a || b) break; idle(a); await store.remove(a, o.recycle ?? recycle); jobs.forget(a); media.forget(a); renders.forget(a); return store.list();
      case 'POST projects': {
        if (!a) { const { name, type, code } = await json<{ name: string; type: never; code?: string }>(req); return store.create(name, type, code); }
        if (b === 'op') {
          const op = await json<Op>(req); if (op.op === 'clearScript') idle(a);
          const job: Job | undefined = op.op === 'applyJob' ? jobs.get(op.jobId) : undefined, p = await store.update(a, op, job);
          if (job) jobs.markApplied(job.id);
          return p;
        }
        if (b === 'media') { const { kind, ids, note, look } = await json<{ kind: TaskKind; ids: string[]; note?: string; look?: boolean }>(req); if (!['voice', 'align', 'picture', 'check'].includes(kind) || !Array.isArray(ids)) break; return media.start(a, kind, ids.map(String), { note, look: look === true }); }
        if (b === 'auto') { const { ids, redo } = await json<{ ids: string[]; redo?: boolean }>(req); if (!Array.isArray(ids)) break; return media.auto(a, ids.map(String), redo === true); }
        // 開啟專案時呼叫：等找完電腦上的模型，再補做還沒對齊的人聲
        if (b === 'tidy') { await found; await media.tidy(a); return state(); }
        // 校對台：確認修改單、上傳要給 AI 看的截圖
        if (b === 'order') { const { id, fit } = await json<{ id: string; fit?: 'hold' | 'speed' }>(req); return media.accept(a, String(id), fit === 'hold' || fit === 'speed' ? fit : undefined); }
        if (b === 'screenshot') {
          const ext = extname(url.searchParams.get('name') ?? '').toLowerCase(), file = `${randomUUID()}${ext}`; if (!IMAGE_EXT.test(file)) throw new AppError('截圖請用 png、jpg 或 webp', 415);
          const full = inside((await store.get(a)).path, 'proof', file);
          if ((await receive(req, full, 'image')) > 4e6) { await rm(full, { force: true }); throw new AppError('截圖太大，請縮小到 4 MB 以內', 413); }
          return { file };
        }
        if (b === 'voice') {
          const parts: Buffer[] = []; let size = 0;
          for await (const c of req) { size += c.length; if (size > 40e6) throw new AppError('聲音檔太大', 413); parts.push(c); }
          await media.addRecording(a, url.searchParams.get('shot') ?? '', url.searchParams.get('source') === 'import' ? 'import' : 'record', Buffer.concat(parts)); return store.get(a);
        }
        if (b === 'job') return jobs.start(a, await json<JobInput>(req));
        if (b === 'render') return renders.start(a, await json(req));
        if (b === 'version') { const { name, note } = await json<{ name: string; note?: string }>(req); await store.saveVersion(a, name, note ?? ''); return store.versions(a); }
        if (b === 'restore') { const { id } = await json<{ id: string }>(req); idle(a); return store.restore(a, String(id)); }
        if (b === 'open') { const p = await store.get(a); spawn(EXPLORER, [c === 'renders' ? join(p.path, 'renders') : p.path], { detached: true, stdio: 'ignore' }).unref(); return {}; }
        if (b === 'asset') {
          const p = await store.get(a), name = safeName(url.searchParams.get('name') ?? '', 120);
          if (p.assets.some((x) => x.name.toLowerCase() === name.toLowerCase())) throw new AppError(`已經有「${name}」，請先改檔名再匯入`, 409);
          await receive(req, inside(p.path, 'assets', name), 'asset'); return store.get(a);
        }
      }
    }
    throw new AppError('找不到這個功能', 404);
  }

  const server = createServer(async (req, res) => {
    res.setHeader('x-content-type-options', 'nosniff'); res.setHeader('referrer-policy', 'no-referrer'); res.setHeader('cross-origin-resource-policy', 'same-origin');
    try {
      // 只接受導演台自己的頁面：擋下其他網頁與改寫網域名稱的請求
      if (`http://${req.headers.host}` !== origin) throw new AppError('不接受的來源', 403);
      const site = req.headers['sec-fetch-site'];
      if ((req.headers.origin && req.headers.origin !== origin) || (site && site !== 'same-origin' && site !== 'none')) throw new AppError('不接受的來源', 403);
      const url = new URL(req.url ?? '/', origin);
      let path: string[]; try { path = url.pathname.split('/').filter(Boolean).map(decodeURIComponent); } catch { throw new AppError('網址不正確'); }
      if (path[0] === 'api') {
        if (req.headers['x-director'] !== '1') throw new AppError('不接受的來源', 403);
        const data = await api(req, url, path.slice(1));
        res.writeHead(200, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' }).end(JSON.stringify(data)); return;
      }
      if (req.method !== 'GET') throw new AppError('不支援的方法', 405);
      if (path[0] === 'files' && path[1] === 'lib' && path[2]) return await sendFile(req, res, inside(lib.filesDir, path[2]), FILE_CSP, 'private, max-age=31536000, immutable');
      if (path[0] === 'files' && path[1] === 'license' && /^[\w.-]+\.txt$/.test(path[2] ?? '')) return await sendFile(req, res, inside(join(ROOT, 'licenses'), path[2]), FILE_CSP, 'private, no-cache');
      if (path[0] === 'files' && path[1] === 'template' && path[2]) return await sendFile(req, res, templates.file(path[2]), FILE_CSP, 'private, no-cache');
      if (path[0] === 'files' && path[1] === 'project' && path[3]) return await sendFile(req, res, inside(store.dir(path[2]), 'snapshot', path[3]), FILE_CSP, 'private, no-cache');
      // 人聲與動畫程式；動畫程式以純文字送出，只會在沙箱中執行
      if (path[0] === 'files' && path[1] === 'shot' && path[4]) {
        if (!/^(voice\.v\d+\.wav|picture\.v\d+\.js)$/.test(path[4])) throw new AppError('找不到檔案', 404);
        return await sendFile(req, res, inside(store.shotDir(path[2], path[3]), path[4]), FILE_CSP, 'private, no-cache');
      }
      // 匯入的錄影與圖片、輸出的影片與字幕
      if (path[0] === 'files' && path[1] === 'asset' && path[3] && (VIDEO_EXT.test(path[3]) || IMAGE_EXT.test(path[3]))) return await sendFile(req, res, inside(store.dir(path[2]), 'assets', path[3]), FILE_CSP, 'private, no-cache');
      if (path[0] === 'files' && path[1] === 'proof' && path[3] && IMAGE_EXT.test(path[3])) return await sendFile(req, res, inside(store.dir(path[2]), 'proof', path[3]), FILE_CSP, 'private, no-cache');
      if (path[0] === 'files' && path[1] === 'render' && path[3] && /\.(mp4|srt)$/.test(path[3])) return await sendFile(req, res, inside(store.dir(path[2]), 'renders', path[3]), FILE_CSP, 'private, no-cache');
      if (path[0] === 'stage' && path.length === 1) { res.writeHead(200, { 'content-type': MIME['.html'], 'content-security-policy': STAGE_CSP, 'cache-control': 'no-cache' }).end(STAGE_HTML); return; }
      const dist = join(ROOT, 'dist');
      if (path[0] === 'assets' && path[1]) return await sendFile(req, res, inside(dist, 'assets', path[1]), PAGE_CSP, 'public, max-age=31536000, immutable');
      if (path.length) throw new AppError('找不到這個頁面', 404);
      const html = await readFile(join(dist, 'index.html')).catch(() => { throw new AppError('介面還沒建置，請在 app 資料夾執行 npm run build', 500); });
      res.writeHead(200, { 'content-type': MIME['.html'], 'content-security-policy': PAGE_CSP, 'cache-control': 'no-cache' }).end(html);
    } catch (e) {
      const known = e instanceof AppError;
      if (!known) console.error(e);
      if (res.headersSent) { res.destroy(); return; }
      req.resume();
      res.writeHead(known ? e.status : 500, { 'content-type': 'application/json; charset=utf-8' }).end(JSON.stringify({ error: known ? e.message : `發生未預期的錯誤：${(e as Error).message}` }));
    }
  });
  const listen = (port: number) => new Promise<void>((ok, no) => { server.once('error', no); server.listen(port, '127.0.0.1', () => { server.off('error', no); ok(); }); });
  await listen(o.port ?? 0).catch((e) => { if (e.code !== 'EADDRINUSE' && e.code !== 'EACCES') throw e; return listen(0); });
  origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  void ai.checkAll(); void azure.check();
  return { origin, close: () => new Promise<void>((ok) => { jobs.stopAll(); media.stopAll(); renders.stopAll(); void models.stopAll(); server.close(() => ok()); server.closeAllConnections(); }) };
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const dataDir = process.env.DIRECTOR_DATA || join(process.env.LOCALAPPDATA ?? join(process.env.USERPROFILE ?? '.', 'AppData/Local'), NAMES.data);
  // --child：由「導演台.exe」啟動，用標準輸出回報網址；對方結束時，標準輸入會關閉，跟著結束
  const child = process.argv.includes('--child'), open = (u: string) => { if (child) console.log(`READY ${u}`); if (process.argv.includes('--open') && !process.env.DIRECTOR_NO_OPEN) spawn(EXPLORER, [u], { detached: true, stdio: 'ignore' }).unref(); };
  const lock = join(dataDir, 'running.json'), old = await readJson<{ origin: string }>(lock).catch(() => null);
  const alive = old && (await fetch(`${old.origin}/api/ping`, { headers: { 'x-director': '1' }, signal: AbortSignal.timeout(1500) }).then((r) => r.json()).then((j) => j.app === 'director-desk').catch(() => false));
  if (alive) { console.log(`導演台已在執行：${old.origin}`); open(old.origin); } else {
    const app = await start({ dataDir, port: Number(process.env.PORT) || 47800, hubs: HUBS() });
    await writeJson(lock, { origin: app.origin });
    console.log(`導演台已啟動：${app.origin}\n關閉這個視窗就會結束導演台。`);
    open(app.origin);
    let ending = false; const end = () => { if (ending) return; ending = true; void app.close().then(() => rm(lock, { force: true })).then(() => process.exit(0)); };
    for (const s of ['SIGINT', 'SIGTERM', 'SIGHUP'] as const) process.on(s, end);
    if (child) process.stdin.on('data', () => {}).on('end', end).on('error', end);
  }
}
