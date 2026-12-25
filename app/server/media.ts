// 人聲與動畫的製作：排隊執行、可取消，每個分鏡完成後立刻存檔
import { randomInt, randomUUID } from 'node:crypto';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { claudeFor, pickAi } from '../shared/choice.ts';
import { approveBlockers, needsPicture, needsSfx, needsVoice } from '../shared/rules.ts';
import { readingsIn } from '../shared/readings.ts';
import { alignState, checkMarks, cuesOf } from '../shared/timing.ts';
import { DESIGNED, voiceFor, voiceProblem, voicesOf } from '../shared/voices.ts';
import type { ChangeOrder, MediaTask, Project, Settings, Shot, TaskItem, TaskKind, VoiceTake } from '../shared/types.ts';
import { type Ai, AiError } from './ai.ts';
import { inspect } from './proof.ts';
import { type Azure, isVoice } from './azure.ts';
import { openBreezy } from './breezy.ts';
import { type Browser, launch } from './browser.ts';
import { AppError } from './files.ts';
import { Designs } from './designs.ts';
import { type Models, runPython } from './models.ts';
import { isDrawn, layoutName } from '../shared/page.ts';
import { drawShot, stillGood } from './pictures.ts';
import { wavMs } from './wav.ts';
import { orderLeft, pictureHash, type ProjectStore, renderHash } from './projects.ts';

/** 聽寫結果和旁白相符的程度低於這個比例，就當成唸得不清楚，要重做 */
const UNCLEAR = 0.9;
/** 設計聲音時唸的樣本；之後唸旁白時會照這段的音色 */
const SAMPLE = '你好，很高興認識你。今天我們要一起認識一個新的觀念，我會一步一步說明，讓你很快就能聽懂。';
const SCRIPT = join(import.meta.dirname, '../python/speech.py');

/** 語音程式失敗時，換成看得懂的說明 */
function explain(r: { code: number | null; err: string }) {
  if (r.code) { console.error(r.err); throw new AppError(/out of memory/i.test(r.err) ? '顯示卡記憶體不足，請關閉其他使用顯示卡的程式後再試' : `語音程式沒有完成：${r.err.trim().split('\n').at(-1)?.slice(0, 300) || '原因不明'}`); }
}
type Run = { task: MediaTask; stop: AbortController; done: Promise<void> };
const STAGES = ['voice', 'align', 'picture', 'sfx', 'check'] as const;

export class Media {
  store: ProjectStore; ai: Ai; models: Models; azure: Azure; designs: Designs; settings: () => Settings;
  #runs = new Map<string, Run>();
  /** 語音模型一次只跑一個工作，避免佔滿顯示卡記憶體 */
  #speech: Promise<unknown> = Promise.resolve();
  /** 請 AI 設計這些分鏡的音效，完成時已經寫入專案 */
  addSfx: (folder: string, ids: string[], signal: AbortSignal, onStep: (s: string) => void) => Promise<void>;
  constructor(store: ProjectStore, ai: Ai, models: Models, azure: Azure, designs: Designs, settings: () => Settings, addSfx: Media['addSfx']) { this.addSfx = addSfx; this.store = store; this.ai = ai; this.models = models; this.azure = azure; this.designs = designs; this.settings = settings; }

  list = (folder: string) => [...this.#runs.values()].filter((r) => r.task.folder === folder).map(({ task: t }) => ({ ...t, ms: t.state === 'running' ? Date.now() - t.startedAt : t.ms }));
  busy = (folder?: string) => [...this.#runs.values()].some((r) => (!folder || r.task.folder === folder) && r.task.state === 'running');
  cancel(id: string) { const r = this.#runs.get(id); if (!r) throw new AppError('找不到這個工作', 404); r.stop.abort(); }
  dismiss(id: string) { const r = this.#runs.get(id); if (r && r.task.state !== 'running') this.#runs.delete(id); }
  stopAll() { for (const r of this.#runs.values()) r.stop.abort(); this.#designing?.abort(); }
  /** 專案刪除後清掉紀錄，避免同名的新專案看到舊工作，或因此跳過自動對齊 */
  forget(folder: string) { for (const [id, r] of this.#runs) if (r.task.folder === folder) this.#runs.delete(id); for (const k of this.#tried) if (k.startsWith(`${folder}/`)) this.#tried.delete(k); }

  /** orderId 表示由修改單開始；look 表示自動檢查時請 AI 看畫面 */
  async start(folder: string, kind: TaskKind, ids: string[], { note = '', orderId, look = false }: { note?: string; orderId?: string; look?: boolean } = {}): Promise<MediaTask> {
    const p = await this.store.get(folder), shots = [...new Set(ids)].map((id) => p.shots.find((s) => s.id === id) ?? fail(`找不到分鏡 ${id}`));
    if (!shots.length) throw new AppError('沒有需要製作的分鏡');
    if (shots.length > 60) throw new AppError('一次最多製作 60 個分鏡');
    const lane = (k: TaskKind) => (k === 'align' ? 'voice' : k), busy = this.list(folder).filter((t) => t.state === 'running' && lane(t.kind) === lane(kind)).flatMap((t) => t.items.map((i) => i.id)), dup = shots.filter((s) => busy.includes(s.id));
    if (dup.length) throw new AppError(`${dup.map((s) => s.id).join('、')} 正在製作中`, 409);
    if (typeof note !== 'string' || (!orderId && note.length > 1000)) throw new AppError('修改要求太長，上限 1000 字');
    if (kind === 'picture') { this.#canDraw(p, shots); this.#pay('animation'); }
    else if (kind === 'check') { if (look) this.#pay('review'); }
    else {
      const silent = shots.filter((s) => !s.narration.trim()); if (silent.length) throw new AppError(`${silent.map((s) => s.id).join('、')} 沒有旁白`);
      if (kind === 'voice') await this.#canSpeak(p, shots); else await this.#canAlign(shots);
    }
    const task: MediaTask = { id: randomUUID(), folder, kind, ...(orderId && { orderId }), items: shots.map((s) => ({ id: s.id, state: 'waiting', step: '等待中', error: '' })), state: 'running', startedAt: Date.now(), ms: 0 }, run: Run = { task, stop: new AbortController(), done: Promise.resolve() };
    this.#runs.set(task.id, run);
    for (const [id, r] of this.#runs) if (this.#runs.size > 40 && r.task.state !== 'running') this.#runs.delete(id);
    const work = kind === 'picture' ? this.#pictures(run, p, shots, note.trim()) : kind === 'check' ? this.#check(run, p, shots, look) : (this.#speech = this.#speech.catch(() => {}).then(() => (kind === 'voice' ? this.#voices(run, p, shots) : this.#align(run, shots.map((s) => ({ s, v: s.media.voice! }))))));
    run.done = work.catch((e) => { for (const i of task.items) if (i.state === 'waiting' || i.state === 'running') Object.assign(i, { state: 'error', step: '', error: message(e) }); }).then(async () => {
      const off = run.stop.signal.aborted;
      if (off) for (const i of task.items) if (i.state !== 'done') Object.assign(i, { state: 'cancelled', step: '', error: '' });
      // 先接著開始修改單的下一步，再標示這一步結束，畫面才不會以為已經全部完成
      if (orderId) await this.#after(task, orderId).catch((e) => console.error(e));
      task.ms = Date.now() - task.startedAt; task.state = off ? 'cancelled' : 'done';
    });
    return task;
  }

  /** 會計費的 AI 要先同意過一次 */
  #pay(task: 'animation' | 'review') { this.ai.allow(pickAi(this.settings(), this.ai.providers, task).choice); }
  /* ---------- 一鍵製作 ---------- */
  #tried = new Set<string>();
  /** 補做還沒對齊的人聲；每一版只自動試一次，做不到時由畫面說明原因 */
  async tidy(folder: string) {
    if (this.busy(folder) || !(await this.models.ready('asr'))) return;
    const L = (await this.store.get(folder)).shots.filter((s) => alignState(s) === 'estimate' && !this.#tried.has(`${folder}/${s.id}/${s.media.voice!.version}`)).slice(0, 60);
    if (!L.length) return;
    for (const s of L) this.#tried.add(`${folder}/${s.id}/${s.media.voice!.version}`);
    await this.start(folder, 'align', L.map((s) => s.id));
  }
  /** 人聲、對齊、動畫、檢查一路做完；某個分鏡失敗不影響其他分鏡。redo 表示連同本機模型做的動畫一起重做 */
  async auto(folder: string, ids: string[], redo: boolean): Promise<MediaTask> {
    const p = await this.store.get(folder);
    if (!ids.length || ids.some((id) => !p.shots.some((s) => s.id === id))) throw new AppError('沒有需要製作的分鏡');
    if (!p.finalized) throw new AppError('講稿還沒定稿', 409);
    if (!p.snapshot.style || !p.snapshot.fonts) throw new AppError('請先選取風格與字體', 409);
    const wait = p.shots.filter((s) => ids.includes(s.id) && s.storyboardStatus !== 'approved'); if (wait.length === new Set(ids).size) throw new AppError(`${wait.slice(0, 6).map((s) => s.id).join('、')}${wait.length > 6 ? ` 等 ${wait.length} 個分鏡` : ''} 還沒審核通過`, 409);
    if ([...this.#runs.values()].some((r) => r.task.folder === folder && r.task.kind === 'auto' && r.task.state === 'running')) throw new AppError('正在製作中', 409);
    if (p.shots.some((s) => ids.includes(s.id) && isDrawn(s))) this.#pay('animation');
    const task: MediaTask = { id: randomUUID(), folder, kind: 'auto', items: STAGES.map((id) => ({ id, state: 'waiting', step: '等待中', error: '' })), state: 'running', startedAt: Date.now(), ms: 0 }, run: Run = { task, stop: new AbortController(), done: Promise.resolve() };
    this.#runs.set(task.id, run);
    run.done = this.#auto(run, new Set(ids), redo).catch((e) => { if (!run.stop.signal.aborted) for (const i of task.items) if (i.state !== 'done') Object.assign(i, { state: 'error', step: '', error: i.state === 'running' ? message(e) : '前面的步驟沒有完成' }); }).then(() => {
      const off = run.stop.signal.aborted; if (off) for (const i of task.items) if (i.state === 'waiting' || i.state === 'running') Object.assign(i, { state: 'cancelled', step: '', error: '' });
      task.ms = Date.now() - task.startedAt; task.state = off ? 'cancelled' : 'done';
    });
    return task;
  }
  async #auto(run: Run, ids: Set<string>, redo: boolean) {
    const folder = run.task.folder, signal = run.stop.signal, made = new Set<string>(), heard = new Set<string>(), shots = async () => { const p = await this.store.get(folder); return { p, L: p.shots.filter((s) => ids.has(s.id) && s.storyboardStatus === 'approved') }; };
    // 先讓已經開始的工作做完，避免同一個分鏡重複製作
    await Promise.all([...this.#runs.values()].filter((r) => r !== run && r.task.folder === folder && r.task.state === 'running').map((r) => r.done)); signal.throwIfAborted();
    /** 執行一種工作並等它完成，回傳沒做成的原因 */
    const step = async (t: TaskItem, kind: TaskKind, L: Shot[], bad: string[]) => {
      for (let i = 0; i < L.length; i += 60) {
        const part = L.slice(i, i + 60), task = await this.start(folder, kind, part.map((s) => s.id)), child = this.#runs.get(task.id)!, stop = () => child.stop.abort();
        signal.addEventListener('abort', stop, { once: true }); if (signal.aborted) stop();
        const show = () => { const now = task.items.filter((x) => x.state === 'running'); t.step = `${i + task.items.filter((x) => x.state === 'done' || x.state === 'error').length}/${L.length}${now.length ? `　${now.map((x) => `${x.id} ${x.step}`).join('、')}` : ''}`; };
        const timer = setInterval(show, 400); show();
        try { await child.done; } finally { clearInterval(timer); signal.removeEventListener('abort', stop); }
        signal.throwIfAborted();
        for (const x of task.items) if (x.state === 'error') bad.push(`${x.id} ${x.error}`);
        this.#runs.delete(task.id); // 結果已經整理到一鍵製作，不再另外列出
      }
    };
    const skip = (await shots()).p.shots.filter((s) => ids.has(s.id) && s.storyboardStatus !== 'approved');
    for (const kind of STAGES) {
      const t = run.task.items.find((i) => i.id === kind)!, bad: string[] = []; Object.assign(t, { state: 'running', step: '準備中' });
      let { p, L } = await shots(), n = 0;
      if (kind === 'voice') {
        const can: Shot[] = [];
        for (const s of L.filter(needsVoice)) await this.#canSpeak(p, [s]).then(() => can.push(s), (e) => bad.push(message(e)));
        n = can.length; await step(t, kind, can, bad);
      } else if (kind === 'align') {
        const loose = L.filter((s) => alignState(s) === 'estimate'), ready = await this.models.ready('asr');
        for (const s of [...loose, ...L.filter((s) => s.media.voice?.auto.length === 0)]) heard.add(s.id);
        for (const s of loose) this.#tried.add(`${folder}/${s.id}/${s.media.voice!.version}`);
        if (ready) { n = loose.length; await step(t, kind, loose, bad); } else if (loose.length) bad.push('還沒安裝語音辨識，字幕與動作的時間是推算的');
      } else if (kind === 'picture') {
        const can = L.filter((s) => isDrawn(s) && (needsPicture(s) || !!s.media.picture?.issues?.length || (redo && !/^Claude/.test(s.media.picture!.model))));
        for (const s of skip) bad.push(`${s.id} 還沒審核通過，先略過`);
        for (const s of L) if (!isDrawn(s) && needsPicture(s)) bad.push(`${s.id} 的圖片、錄影或版面還沒準備好`);
        n = can.length; for (const s of can) made.add(s.id); await step(t, kind, can, bad);
        // 新動畫可能用到先前沒對上的詞，再補一次對齊
        const loose = (await shots()).L.filter((s) => alignState(s) === 'estimate' && !heard.has(s.id)); if (loose.length && (await this.models.ready('asr'))) await step(t, 'align', loose, bad);
      } else if (kind === 'sfx') {
        // 素材庫沒有音效時不必設計；設計失敗不影響其他步驟
        const todo = this.store.lib.library.audio.some((a) => a.kind === 'sfx') ? L.filter(needsSfx) : []; n = todo.length;
        if (n) await this.addSfx(folder, todo.map((s) => s.id), signal, (x) => { t.step = `AI 正在設計${x && `　${x}`}`; }).catch((e) => { signal.throwIfAborted(); n = 0; bad.push(message(e)); });
      } else {
        await step(t, kind, L, bad); n = L.length;
        // 檢查出文字重疊或被遮住的舊動畫，重做一次再檢查
        ({ L } = await shots()); const { p: q } = await shots(), again = L.filter((s) => isDrawn(s) && s.media.picture && !made.has(s.id) && q.checks[s.id]?.findings.some((f) => f.kind === 'picture' && f.track === 'picture' && f.sure === '高' && !f.done));
        if (again.length) { await step(t, 'picture', again, bad); await step(t, 'check', again, bad); }
      }
      Object.assign(t, { state: bad.length ? 'error' : 'done', step: n ? `完成 ${n} 個` : '不需要', error: bad.slice(0, 8).join('；') + (bad.length > 8 ? `；另外還有 ${bad.length - 8} 項` : '') });
    }
  }

  /* ---------- 修改單 ---------- */
  /** 確認修改單：寫入設定，再依序重做人聲與動畫。先確認做得到才寫入，避免只套用一半 */
  async accept(folder: string, id: string, fit?: 'hold' | 'speed') {
    const p = await this.store.get(folder), o = p.orders.find((x) => x.id === id) ?? fail('找不到這張修改單'), s = p.shots.find((x) => x.id === o.shotId)!, left = orderLeft(o);
    if (this.list(folder).some((t) => t.state === 'running' && t.kind !== 'check' && t.items.some((i) => i.id === s.id && i.state !== 'done'))) throw new AppError(`${s.id} 正在製作中，請等它完成`, 409);
    if (left.includes('voice')) await this.#canSpeak(p, [s]);
    if (left.includes('picture')) this.#canDraw(p, [s]);
    const { order } = await this.store.acceptOrder(folder, id, fit);
    await this.#continue(folder, order);
    return this.store.get(folder);
  }
  async #continue(folder: string, o: ChangeOrder) {
    const [k] = orderLeft(o); if (!k || k === 'set') return;
    try { await this.start(folder, k, [o.shotId], { orderId: o.id, ...(k === 'picture' && { note: o.set.picture!.instruction }) }); } catch (e) { await this.store.orderFailed(folder, o.id, message(e)); }
  }
  async #after(t: MediaTask, id: string) {
    const o = (await this.store.get(t.folder)).orders.find((x) => x.id === id); if (!o) return;
    if (orderLeft(o).includes(t.kind as 'voice')) await this.store.orderFailed(t.folder, id, t.items[0].error || '已取消'); else if (!t.items.some((i) => i.state === 'cancelled')) await this.#continue(t.folder, o); else await this.store.orderFailed(t.folder, id, '已取消');
  }

  #canDraw(p: Project, shots: Shot[]) {
    if (!p.finalized) throw new AppError('講稿還沒定稿', 409);
    if (!p.snapshot.style || !p.snapshot.fonts) throw new AppError('請先選取風格與字體', 409);
    for (const s of shots) {
      if (!isDrawn(s)) throw new AppError(`${s.id} 的版面是「${layoutName(s.layout)}」，不需要製作動畫`, 409);
      if (s.storyboardStatus !== 'approved') throw new AppError(`${s.id} 還沒審核通過${approveBlockers(s).length ? `：${approveBlockers(s).join('；')}` : ''}`, 409);
    }
  }
  async #canSpeak(p: Project, shots: Shot[]) {
    if (!p.finalized) throw new AppError('講稿還沒定稿', 409);
    let cloud = false; const local = new Map<string, string>();
    for (const s of shots) {
      const v = voiceFor(p, s, this.settings()), bad = voiceProblem(p, s, this.settings(), voicesOf(this.models.speakers, this.azure.state.voices));
      if (bad) throw new AppError(`${s.id} 不能產生人聲：${bad}。請到「設定 → 角色」修改，再回到專案按「套用最新設定」`, 409);
      if (v.source === 'record') throw new AppError(`${s.id} 的人聲來源是「自己錄音」，請使用錄音按鈕`, 409);
      if (v.source === 'cloud') { if (!isVoice(v.speaker)) throw new AppError(`${s.id} 還沒選擇 Azure 的音色`, 409); cloud = true; continue; }
      const x = this.models.speakers.find((y) => y.id === v.speaker); if (!x) throw new AppError(v.speaker.startsWith(DESIGNED) ? `${s.id} 使用的自己設計的聲音不在這台電腦，請改選其他聲音` : `${s.id} 還沒選擇本機 TTS 的聲音`, 409);
      local.set(x.engine, x.engine === 'chrome' ? 'BreezyVoice' : x.engine === 'design' ? 'Qwen3-TTS 聲音設計' : `Qwen3-TTS（${x.id}）`);
    }
    if (cloud && !((await this.azure.hasKey()) && this.settings().azureRegion)) throw new AppError('Azure Speech 還沒設定金鑰，請到「設定 → 人聲來源」設定', 409);
    for (const [engine, name] of local) if (!(await this.models.ready('tts', engine as 'python'))) throw new AppError(`${name} 還沒安裝，請到「設定 → 模型管理」下載；也可以到「設定 → 角色」或「設定 → 人聲來源」改用其他聲音`, 409);
  }
  async #canAlign(shots: Shot[]) {
    for (const s of shots) if (!s.media.voice || s.media.voice.stale) throw new AppError(`${s.id} 還沒有符合目前旁白的人聲`, 409);
    if (!(await this.models.ready('asr'))) throw new AppError('語音辨識模型還沒安裝。可以手動對齊，或到「設定 → 模型管理」下載', 409);
  }

  /** 匯入或錄好的聲音。有安裝語音辨識時接著自動對齊 */
  async addRecording(folder: string, id: string, source: 'record' | 'import', wav: Buffer) {
    const ms = wavMs(wav), s = (await this.store.get(folder)).shots.find((x) => x.id === id) ?? fail(`找不到分鏡 ${id}`);
    if (!s.narration.trim()) throw new AppError('這個分鏡沒有旁白');
    if (ms < 300) throw new AppError('聲音太短，請重新錄製');
    if (ms > 118000) throw new AppError('聲音超過 118 秒，請把這個分鏡拆短');
    await this.store.addVoice(folder, id, wav, { source, speaker: '', narration: s.narration, ms });
    if (await this.models.ready('asr')) await this.start(folder, 'align', [id]).catch(() => {});
  }

  #designing?: AbortController;
  /** 依描述產生一段試聽。和製作人聲共用顯示卡，所以一次只做一件 */
  async design(gender: unknown, text: unknown, signal: AbortSignal): Promise<{ id: string; wav: string }> {
    const d = Designs.check(gender, text);
    if (this.#designing) throw new AppError('正在產生另一段試聽，請等它完成', 409);
    if ([...this.#runs.values()].some((r) => r.task.state === 'running' && (r.task.kind === 'voice' || r.task.kind === 'align'))) throw new AppError('正在製作人聲，請等它完成再設計聲音', 409);
    if (!(await this.models.ready('tts', 'design'))) throw new AppError('Qwen3-TTS 聲音設計還沒安裝，請到「設定 → 模型管理」下載', 409);
    const stop = this.#designing = new AbortController(), off = AbortSignal.any([signal, stop.signal]);
    const work = async () => {
      off.throwIfAborted();
      const m = await this.models.use('tts', 'design') ?? fail('模型已經無法使用，請到「模型管理」確認'), dir = await mkdtemp(join(tmpdir(), 'director-design-')), out = join(dir, 'out.wav'), job = join(dir, 'job.json');
      try {
        // 性別另外寫進描述，試聽結果才會和選擇的一致
        await writeFile(job, JSON.stringify({ mode: 'design', model: join(m.model, 'design'), items: [{ id: 'x', text: SAMPLE, instruct: `${d.gender === 'male' ? '男性' : '女性'}的聲音。${d.desc}`, seed: randomInt(1, 2 ** 31), wav: out }] }));
        explain(await runPython(m.python, ['-I', '-X', 'utf8', SCRIPT, job], { signal: off }));
        const wav = await readFile(out); if (wavMs(wav) < 1500) throw new AppError('產生的聲音太短，請再試一次或修改描述', 502);
        return { id: this.designs.draft({ ...d, text: SAMPLE, wav }), wav: wav.toString('base64') };
      } finally { m.release(); await rm(dir, { recursive: true, force: true }).catch(() => {}); }
    };
    try { return await (this.#speech = this.#speech.catch(() => {}).then(work)) as { id: string; wav: string }; } catch (e) { if (off.aborted) throw new AppError('已取消', 409); throw e; } finally { this.#designing = undefined; }
  }

  async #speechRun(mode: 'speak' | 'align', run: Run, items: { id: string; text: string; wav: string; seed?: number }[], extra: { speaker?: string; ref?: { wav: string; text: string } }, onDone: (id: string, m: any) => Promise<void>) {
    const m = await this.models.use(mode === 'speak' ? 'tts' : 'asr', extra.ref ? 'design' : 'python') ?? fail('模型已經無法使用，請到「模型管理」確認'), dir = await mkdtemp(join(tmpdir(), 'director-speech-'));
    const item = (id: string) => run.task.items.find((i) => i.id === id)!, saving: Promise<void>[] = [];
    try {
      const job = join(dir, 'job.json');
      await writeFile(job, JSON.stringify({ mode, model: extra.ref ? join(m.model, 'base') : m.model, items, ...extra }));
      for (const i of items) item(i.id).step = '載入語音模型';
      const r = await runPython(m.python, ['-I', '-X', 'utf8', SCRIPT, job], { signal: run.stop.signal, onLine: (l) => {
        if (!l.startsWith('@@')) return;
        const e = JSON.parse(l.slice(2)), t = item(e.id);
        if (e.event === 'start') Object.assign(t, { state: 'running', step: mode === 'speak' ? '產生人聲' : '找出每個字的時間' });
        if (e.event === 'fail') Object.assign(t, { state: 'error', step: '', error: e.error });
        if (e.event === 'done') saving.push(onDone(e.id, e).catch((x) => { Object.assign(t, { state: 'error', step: '', error: message(x) }); }));
      } });
      await Promise.all(saving);
      run.stop.signal.throwIfAborted();
      explain(r);
    } finally { m.release(); await rm(dir, { recursive: true, force: true }).catch(() => {}); }
  }

  async #voices(run: Run, p: Project, shots: Shot[]) {
    run.stop.signal.throwIfAborted();
    const out = await mkdtemp(join(tmpdir(), 'director-voice-')), align = await this.models.ready('asr'), folder = run.task.folder, made: { s: Shot; v: VoiceTake }[] = [];
    try {
      const kinds = Map.groupBy(shots, (s) => voiceFor(p, s, this.settings()).source), speaker = (s: Shot) => voiceFor(p, s, this.settings()).speaker, chrome = (s: Shot) => this.models.speakers.find((x) => x.id === speaker(s))?.engine === 'chrome', local = kinds.get('local') ?? [], by = Map.groupBy(local.filter((s) => !chrome(s)), speaker);
      await this.#cloud(run, p, kinds.get('cloud') ?? [], align, made);
      await this.#taiwan(run, p, local.filter(chrome), align, made);
      for (const [speaker, L] of by) {
        // 重新產生時換一個亂數種子，才會得到不同的唸法
        const items = L.map((s) => ({ id: s.id, text: s.narration, wav: join(out, `${s.id}.wav`), seed: (s.media.voice?.version ?? 0) + 1 }));
        const mine = speaker.startsWith(DESIGNED) ? this.designs.get(speaker) : null; if (mine) await this.designs.sample(mine.id);
        await this.#speechRun('speak', run, items, mine ? { ref: { wav: this.designs.wav(mine.id), text: mine.text } } : { speaker }, async (id) => {
          const s = L.find((x) => x.id === id)!, wav = await readFile(join(out, `${id}.wav`)), ms = wavMs(wav), version = await this.store.addVoice(folder, id, wav, { source: 'local', speaker, narration: s.narration, ms, ...from(run) });
          made.push({ s, v: { version } as VoiceTake });
          Object.assign(run.task.items.find((i) => i.id === id)!, align ? { step: '等待對齊' } : { state: 'done', step: '' });
        });
      }
      const check = (L: typeof made) => this.#align(run, L).catch((e) => { throw new AppError(`人聲已產生，但自動對齊沒有完成（可以手動對齊）：${message(e)}`); });
      if (align && made.length) await check(made);
      // BreezyVoice 每次唸的清楚程度不同；聽寫結果和旁白差太多時，自動換一種唸法重做，留下最清楚的一次
      const best = new Map(made.filter((x) => chrome(x.s)).map((x) => [x.s.id, { version: x.v.version, match: -1 }]));
      for (let k = 0; align && best.size; k++) {
        const q = await this.store.get(folder);
        for (const s of q.shots) {
          const b = best.get(s.id), v = s.media.voice; if (!b || !v || v.version === b.version && b.match >= 0) continue;
          const match = v.check?.match ?? 0; if (match >= b.match) best.set(s.id, { version: v.version, match }); else await this.store.update(folder, { op: 'take', id: s.id, track: 'voice', version: b.version });
        }
        const again = q.shots.filter((s) => (best.get(s.id)?.match ?? 1) < UNCLEAR), next: typeof made = []; if (k === 2 || !again.length) break;
        const items = run.task.items.filter((i) => again.some((s) => s.id === i.id)); for (const i of items) Object.assign(i, { state: 'running', step: '唸得不清楚，重做中', error: '' });
        await this.#taiwan(run, q, again, align, next); if (next.length) await check(next);
        // 重做失敗時，前一次的聲音仍然可以用
        for (const i of items) if (i.state === 'error') Object.assign(i, { state: 'done', step: '', error: '' });
      }
    } finally { await rm(out, { recursive: true, force: true }).catch(() => {}); }
  }
  /** BreezyVoice 一次只能做一段；某一段做不出來時，其他分鏡照常完成 */
  async #taiwan(run: Run, p: Project, shots: Shot[], align: boolean, made: { s: Shot; v: VoiceTake }[]) {
    if (!shots.length) return;
    const signal = run.stop.signal, m = await this.models.use('tts', 'chrome') ?? fail('模型已經無法使用，請到「模型管理」確認'), item = (id: string) => run.task.items.find((i) => i.id === id)!;
    try {
      for (const s of shots) item(s.id).step = '載入語音模型';
      const tts = await openBreezy(m.model, m.files, signal);
      try {
        for (const s of shots) {
          signal.throwIfAborted();
          const t = item(s.id), { speaker } = voiceFor(p, s, this.settings()), readings = readingsIn(s.narration, p.readings); Object.assign(t, { state: 'running', step: '產生人聲' });
          try {
            // 重新產生時換一個亂數種子，才會得到不同的唸法
            const wav = await tts.speak(s.narration, readings, speaker, Math.max(0, s.media.voice?.version ?? 0, ...s.media.tracks.voice.list.map((v) => v.version)) + 1, (done, total) => { t.step = `產生人聲 ${done}/${total}`; }), ms = wavMs(wav);
            const version = await this.store.addVoice(run.task.folder, s.id, wav, { source: 'local', speaker, narration: s.narration, readings, ms, ...from(run) });
            made.push({ s, v: { version } as VoiceTake }); Object.assign(t, align ? { step: '等待對齊' } : { state: 'done', step: '' });
          } catch (e) { signal.throwIfAborted(); Object.assign(t, { state: 'error', step: '', error: message(e) }); }
        }
      } finally { await tts.close(); }
    } finally { m.release(); }
  }
  /** Azure 會一併回傳逐字時間；少數對不上的詞才需要再用語音辨識對齊 */
  async #cloud(run: Run, p: Project, shots: Shot[], align: boolean, made: { s: Shot; v: VoiceTake }[]) {
    let stopped = '';
    for (const s of shots) {
      run.stop.signal.throwIfAborted();
      const t = run.task.items.find((i) => i.id === s.id)!, { speaker } = voiceFor(p, s, this.settings()), readings = readingsIn(s.narration, p.readings);
      if (stopped) { Object.assign(t, { state: 'error', step: '', error: stopped }); continue; }
      Object.assign(t, { state: 'running', step: 'Azure 產生人聲' });
      try {
        const { wav, auto } = await this.azure.speak(s.narration, speaker, run.stop.signal, readings), ms = wavMs(wav);
        const version = await this.store.addVoice(run.task.folder, s.id, wav, { source: 'cloud', speaker, narration: s.narration, readings, ms, auto, ...from(run) });
        if (align && checkMarks(s.narration, cuesOf(s), [], auto, ms)) { made.push({ s, v: { version } as VoiceTake }); t.step = '等待對齊'; } else Object.assign(t, { state: 'done', step: '' });
      } catch (e) {
        run.stop.signal.throwIfAborted();
        // 金鑰、額度或網路有問題時，後面的雲端分鏡也不會成功，不再送出
        if (this.azure.state.state !== 'ok') stopped = message(e);
        Object.assign(t, { state: 'error', step: '', error: message(e) });
      }
    }
  }
  async #align(run: Run, L: { s: Shot; v: VoiceTake }[]) {
    run.stop.signal.throwIfAborted();
    const folder = run.task.folder;
    await this.#speechRun('align', run, L.map(({ s, v }) => ({ id: s.id, text: s.narration, wav: join(this.store.shotDir(folder, s.id), v.file ?? `voice.v${v.version}.wav`) })), {}, async (id, e) => {
      await this.store.saveAuto(folder, id, L.find((x) => x.s.id === id)!.v.version, e.auto, e.check);
      Object.assign(run.task.items.find((i) => i.id === id)!, { state: 'done', step: '' });
    });
  }

  /** 自動檢查：先一次聽完還沒比對過的人聲，再逐一檢查分鏡 */
  async #check(run: Run, p: Project, shots: Shot[], look: boolean) {
    const signal = run.stop.signal, folder = run.task.folder, item = (id: string) => run.task.items.find((i) => i.id === id)!, s = this.settings(), { choice } = pickAi(s, this.ai.providers, 'review');
    const quiet = shots.filter((x) => x.media.voice && !x.media.voice.stale && !x.media.voice.check), deaf = new Map<string, string>();
    if (quiet.length) {
      const why = !(await this.models.ready('asr')) ? '還沒安裝語音辨識模型' : '';
      if (why) for (const x of quiet) deaf.set(x.id, why);
      else {
        for (const x of quiet) deaf.set(x.id, '語音辨識沒有完成');
        const work = this.#speech.catch(() => {}).then(() => { signal.throwIfAborted(); return this.#speechRun('align', run, quiet.map((x) => ({ id: x.id, text: x.narration, wav: join(this.store.shotDir(folder, x.id), x.media.voice!.file) })), {}, async (id, e) => { const x = quiet.find((y) => y.id === id)!; x.media.voice!.check = e.check; deaf.delete(id); await this.store.saveHeard(folder, id, x.media.voice!.version, e.check); Object.assign(item(id), { state: 'waiting', step: '等待檢查' }); }); });
        this.#speech = work;
        await work.catch((e) => { signal.throwIfAborted(); for (const id of deaf.keys()) deaf.set(id, message(e)); });
        // 聽不出內容時，把原因當成問題列出，不中斷檢查
        for (const x of quiet) { const i = item(x.id); if (i.state === 'error') { x.media.voice!.check = { match: 0, wrong: '', heard: i.error.split('聽到的是：')[1] ?? '' }; deaf.delete(x.id); Object.assign(i, { state: 'waiting', step: '等待檢查', error: '' }); } }
      }
    }
    const local = this.ai.provider(choice.provider).method === '本機', eye = !look ? '這次沒有勾選' : p.keepAssets && !local ? '專案設定為素材不得上傳雲端' : { ai: this.ai, choice }, queue = [...shots], browser = await launch();
    try {
      await Promise.all(Array.from({ length: Math.min(3, shots.length) }, async () => {
        for (let x = queue.shift(); x && !signal.aborted; x = queue.shift()) {
          const t = item(x.id); t.state = 'running';
          try { const r = await inspect({ p, s: x, browser, libDir: this.store.lib.filesDir, signal: AbortSignal.any([signal, AbortSignal.timeout(600000)]), deaf: deaf.get(x.id) ?? '', look: eye, onStep: (m) => { t.step = m; } }); await this.store.saveProof(folder, x.id, renderHash([x], p.snapshot), r); Object.assign(t, { state: 'done', step: '' }); } catch (e) { Object.assign(t, { state: 'error', step: '', error: message(e) }); }
        }
      }));
    } finally { await browser.close(); }
  }

  async #pictures(run: Run, p: Project, shots: Shot[], note: string) {
    const s = this.settings(), { choice } = pickAi(s, this.ai.providers, 'animation'), named = (c: typeof choice) => this.ai.provider(c.provider).models.find((m) => m.id === c.model)?.name ?? c.model, queue = [...shots], signal = run.stop.signal, folder = run.task.folder, lanes = this.ai.provider(choice.provider).method === '本機' ? 1 : 3; // 本機模型一次只能處理一個，同時送出只會互相等待
    let browser: Browser | undefined;
    try {
      browser = await launch();
      const worker = async () => {
        for (let shot = queue.shift(); shot && !signal.aborted; shot = queue.shift()) {
          const t: TaskItem = run.task.items.find((i) => i.id === shot!.id)!, cur = shot.media.picture;
          t.state = 'running'; const began = Date.now();
          try {
            const old = note && cur ? await readFile(join(this.store.shotDir(folder, shot.id), cur.file), 'utf8').catch(() => '') : '', ref = !old && p.components.some((c) => c.id === shot!.component) ? await readFile(join(p.path, 'components', `${shot.component}.js`), 'utf8').catch(() => '') : '';
            const draw = (c: typeof choice, backup: boolean) => drawShot({ ai: this.ai, choice: c, backup, browser: browser!, p, shot: shot!, note, old, ref, libDir: this.store.lib.filesDir, signal: AbortSignal.any([signal, AbortSignal.timeout(1200000)]), onStep: (x) => { t.step = x; } });
            // 本機模型做不好時，自動改由 Claude 接手
            const next = choice.provider === 'ollama' ? claudeFor(s, this.ai.providers) : null; let used = choice, r = await draw(choice, !!next).catch((e) => { signal.throwIfAborted(); if (!next || !(e instanceof AiError)) throw e; return null; });
            if (next && (!r || r.issues.length)) { t.step = '改由 Claude 製作'; used = next; r = await draw(next, false); }
            // 重做後仍有問題，就不取代原本沒有問題的畫面
            if (r!.issues.length && cur && !cur.stale && !cur.issues?.length && (await stillGood(browser!, p, shot, join(this.store.shotDir(folder, shot.id), cur.file), this.store.lib.filesDir))) throw new AppError(`自動重做 ${r!.tries} 次，排版仍有問題，已保留原本的畫面：${r!.issues.join('；')}`);
            await this.store.addPicture(folder, shot.id, r!.code, { inputHash: pictureHash(shot), model: named(used), note, cues: r!.cues, ...(r!.issues.length && { issues: r!.issues }), took: Date.now() - began, orderId: run.task.orderId });
            Object.assign(t, { state: 'done', step: '' });
          } catch (e) { Object.assign(t, { state: 'error', step: '', error: message(e) }); }
        }
      };
      await Promise.all(Array.from({ length: Math.min(lanes, shots.length) }, worker));
    } finally { await browser?.close(); }
  }
}
/** 製作時間只在單獨製作一個分鏡時記錄，多個一起做時不準確 */
const from = (r: Run) => ({ orderId: r.task.orderId, ...(r.task.items.length === 1 && { took: Date.now() - r.task.startedAt }) });
function fail(m: string): never { throw new AppError(m, 404); }
const message = (e: unknown) => ((e as Error)?.name === 'TimeoutError' ? '超過 20 分鐘沒有完成，已停止' : e instanceof AiError || e instanceof AppError ? e.message : `發生未預期的錯誤：${(e as Error).message}`);
