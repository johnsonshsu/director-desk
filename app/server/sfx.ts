// 音效設計：AI 依旁白與畫面，決定哪些時刻要放音效、放哪一個。結果直接寫入專案，人可以再調整
import { beatTimes, isPage, layoutName, pageOf } from '../shared/page.ts';
import { durationOf, timeline } from '../shared/rules.ts';
import { cueTimes, pinAt } from '../shared/sound.ts';
import { cuesOf, LEAD, saidOf } from '../shared/timing.ts';
import type { AudioItem, JobInput, Project, SfxCue, Shot } from '../shared/types.ts';
import { AppError } from './files.ts';
import { context, DATA_NOTE, type Plan, Rejected, scriptOf } from './jobs.ts';

const str = { type: 'string' }, arr = (items: object) => ({ type: 'array', items }), one = (L: string[]) => ({ type: 'string', enum: L });
const obj = (properties: Record<string, object>) => ({ type: 'object', properties, required: Object.keys(properties), additionalProperties: false });
/** AI 用說的，不直接給分貝，每次設計的大小聲才會一致 */
const LOUD: Record<string, number> = { 輕: -6, 一般: -3, 明顯: 0 };
/** 一次請 AI 處理幾個分鏡、一個分鏡最多幾個音效、同一個分鏡裡至少間隔多久 */
const BATCH = 30, MOST = 3, GAP = 1500;

/** 畫面在旁白的哪些字發生變化：動畫對時用的詞，或逐項出現的內容 */
function moments(s: Shot): string[] {
  if (!s.narration.trim()) return [];
  if (!isPage(s)) return cuesOf(s);
  const page = pageOf(s); if (!page) return [];
  const dur = durationOf(s), { times } = saidOf(s, dur);
  return [...new Set(beatTimes(page, s.narration, times, LEAD, dur).flatMap((t) => { const w = pinAt(s, t, dur).word; return w ? [s.narration.slice(w.pos, w.pos + 6)] : []; }))];
}

export function designSfx(p: Project, input: Extract<JobInput, { kind: 'sfx' }>, audio: AudioItem[], done: { id: string; cues: SfxCue[] }[] = []): Plan {
  const ids = [...new Set(Array.isArray(input.ids) ? input.ids.map(String) : [])], all = ids.map((id) => p.shots.find((s) => s.id === id) ?? (() => { throw new AppError(`找不到分鏡 ${id}`, 404); })()), sounds = audio.filter((a) => a.kind === 'sfx'), note = String(input.note ?? '').trim();
  if (!all.length) throw new AppError('沒有需要設計音效的分鏡');
  if (!sounds.length) throw new AppError('素材庫還沒有音效，請先到「設定 → 音效與音樂」匯入', 409);
  if (note.length > 1000) throw new AppError('要求太長，上限 1000 字');
  const L = all.slice(done.length, done.length + BATCH), got: typeof done = [...done], last = done.length + L.length >= all.length, sec = L.reduce((n, s) => n + durationOf(s), 0) / 1000, most = Math.max(1, Math.ceil(sec / 9)), starts = new Map(timeline(p.shots).map((x) => [x.shot.id, x.start])), plan: Plan = {
    ...(all.length > BATCH && { step: `第 ${done.length + 1}～${done.length + L.length} 個，共 ${all.length} 個分鏡` }),
    system: `你是教學影片的音效設計師，決定影片中哪些時刻要放音效、放哪一個。整部片另外有背景音樂，不必考慮音樂。
原則：
- 音效是點綴，用來提示重點與畫面的變化。沒有明顯變化的分鏡不要放；通常一半以上的分鏡不需要音效。
- 適合放的時刻：關鍵物件或數字出現、步驟完成、換到新的段落、提出警告、公布答案、旁白提到實際會發出聲音的動作。
- 一個分鏡最多 ${MOST} 個，多半 1 個就夠；同一個分鏡裡至少間隔 2 秒。
- 相同意義用同一個音效，例如每次換段落都用同一個；不要整部片都在重複同一個聲音，也不要一次用太多種。
- 音效的語氣要符合旁白的內容；講嚴肅的事時不要用搞笑的音效。
- 旁白講話時會同時播放，超過 2 秒的音效只用在開場、換段落或結尾。
欄位：
- 每個分鏡都要列出一次；不需要音效時 cues 給空陣列。
- sound：只能用「音效清單」中的名稱。
- word：音效從旁白的哪個字開始播放。逐字抄旁白中 2～8 個字的一段，音效會在第一個字開始唸的時候播出；同樣的文字出現不只一次時，抄長一點，讓它只出現一次。要在分鏡一開始就播放，或這個分鏡沒有旁白時，給空字串。
- loud：輕、一般、明顯。蓋在旁白上用「輕」或「一般」；只有開場、結論等真正的重點才用「明顯」。
- why：一句話說明為什麼在這裡放，20 字內。
使用繁體中文（台灣用語）。
${DATA_NOTE}`,
    prompt: `${context(p)}

請為下面 ${L.length} 個分鏡設計音效：${L.map((s) => s.id).join('、')}。這些分鏡共約 ${Math.round(sec)} 秒，合計放 ${Math.max(1, Math.round(sec / 14))}～${most} 個就夠，挑最值得的時刻；使用者另有要求時照使用者的。${note ? `\n使用者的要求：${note}` : ''}

音效清單：
${sounds.map((a) => `- ${a.name}（${[a.mood, a.seconds > 0 && `${Math.round(a.seconds * 10) / 10} 秒`].filter(Boolean).join('；')}）`).join('\n')}

資料：
完整講稿：
${scriptOf(p)}
要設計的分鏡：
${JSON.stringify(L.map((s) => ({ id: s.id, 主題: s.summary, 版面: layoutName(s.layout), 旁白: s.narration, 呈現方式: s.advice?.idea ?? '', 畫面文字: s.overlayText, 畫面變化的時刻: moments(s), 長度秒: Math.round(durationOf(s) / 100) / 10 })), null, 1)}
其他分鏡已經有的音效：
${JSON.stringify([...p.shots.filter((s) => !ids.includes(s.id) && s.sfx?.length).map((s) => ({ id: s.id, 音效: s.sfx!.map((c) => c.name) })), ...done.filter((x) => x.cues.length).map((x) => ({ id: x.id, 音效: x.cues.map((c) => c.name) }))])}`,
    schema: obj({ shots: arr(obj({ id: one(L.map((s) => s.id)), cues: arr(obj({ sound: one([...new Set(sounds.map((a) => a.name))]), word: str, loud: one(Object.keys(LOUD)), why: str })) })) }),
    read(d) {
      const wrong: string[] = [], byId = new Map<string, any[]>(d.shots.map((x: any) => [x.id, x.cues])), other = [...byId.keys()].filter((id) => !L.some((s) => s.id === id));
      if (other.length) throw new Rejected(`不能設計其他分鏡：${other.join('、')}`);
      const made = L.map((s) => {
        const cues = (byId.get(s.id) ?? []).flatMap((c): SfxCue[] => {
          const a = sounds.find((y) => y.name === c.sound), word = String(c.word ?? '').trim(), pos = word ? s.narration.indexOf(word) : -1;
          if (!a) { wrong.push(`${s.id} 的音效「${c.sound}」不在清單中`); return []; }
          if (word && pos < 0) { wrong.push(`${s.id} 的旁白裡沒有「${word}」，word 要逐字抄旁白`); return []; }
          return [{ id: a.id, name: a.name, db: LOUD[c.loud] ?? LOUD['一般'], at: 0, ...(word && { word: { pos, text: word.slice(0, 40), shift: 0 } }), ...(String(c.why ?? '').trim() && { why: String(c.why).trim().slice(0, 200) }) }];
        }), t = cueTimes(s, durationOf(s), cues), kept: SfxCue[] = [];
        // 太密集的只留前面的，避免聲音疊在一起
        for (const i of cues.map((_, k) => k).sort((x, y) => t[x] - t[y])) if (kept.length < MOST && (!kept.length || t[i] - kept.at(-1)!.at >= GAP)) kept.push({ ...cues[i], at: t[i] });
        return { id: s.id, cues: kept };
      });
      if (wrong.length) throw new Rejected(wrong.slice(0, 8).join('；'));
      // 放太多時，從靠得最近的兩個拿掉比較小聲的那一個，直到數量合理；使用者有寫要求時不限制
      if (!note) for (;;) {
        const all = made.flatMap((x) => x.cues.map((c) => ({ x, c, at: starts.get(x.id)! + c.at }))); if (all.length <= most) break;
        let k = 1; for (let i = 2; i < all.length; i++) if (all[i].at - all[i - 1].at < all[k].at - all[k - 1].at) k = i;
        const out = all[k - 1].c.db < all[k].c.db ? all[k - 1] : all[k]; out.x.cues.splice(out.x.cues.indexOf(out.c), 1);
      }
      got.push(...made);
      return { kind: 'sfx', shots: got };
    },
  };
  if (!last) plan.next = () => designSfx(p, input, audio, got);
  return plan;
}
