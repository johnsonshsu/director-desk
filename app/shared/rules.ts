// 講稿、數字、審核與關卡規則。前端用來顯示，後端用來強制執行，兩邊是同一份
import { clipProblem, enlarge } from './clip.ts';
import { convert, isDrawn, isPage, isWordy, LAYOUTS, oldOf, pageProblem, screenText, tooWordy } from './page.ts';
import { shotMs } from './timing.ts';
import type { AudioItem, Layout, OutputSpec, Project, ProjectType, Render, Shot, StepKey } from './types.ts';

export const CHARS_PER_SECOND = 4.5;
export const MAX_OVERLAY = 20;
const PUNCT = /[，。、？！；：「」『』（）()…—\-,.?!;:"'\s]/g;

export const charCount = (s: string) => [...s.replace(PUNCT, '')].length;
export const estimateMs = (text: string) => Math.max(2, Math.ceil(charCount(text) / CHARS_PER_SECOND)) * 1000;
/** 有人聲時以實際長度為準；自訂秒數較長時，多出來的時間用來停留 */
export function durationOf(s: Pick<Shot, 'durationMs' | 'narration' | 'media'>) {
  const v = s.media.voice;
  return v && !v.stale ? Math.max(s.durationMs ?? 0, shotMs(v.ms)) : s.durationMs ?? estimateMs(s.narration);
}
export const seconds = (ms: number) => `${Math.round(ms / 100) / 10} 秒`;

/** 時間範圍由順序與長度推算，不另外儲存 */
export function timeline(shots: Shot[]) {
  let t = 0;
  return shots.map((shot) => { const start = t; t += durationOf(shot); return { shot, start, end: t }; });
}
export const totalMs = (shots: Shot[]) => shots.reduce((a, s) => a + durationOf(s), 0);
export const clock = (ms: number) => {
  const s = Math.floor(ms / 1000);
  return `${String(Math.floor(s / 60)).padStart(2, '0')}:${String(s % 60).padStart(2, '0')}`;
};

/* ---------- 數字求證 ---------- */
const normalize = (s: string) => s.replace(/[０-９．，]/g, (c) => (c === '，' ? c : String.fromCharCode(c.charCodeAt(0) - 0xfee0))).replace(/(\d),(?=\d{3}(?!\d))/g, '$1');
/** 抓出數字；「第 3 步」這類順序編號與「3D、2D」不是事實數字，不需要出處 */
export function numbersIn(s: string): string[] {
  const found = normalize(s).replace(/第\s*\d+/g, ' ').replace(/(?<![\d.])[23]D(?![A-Za-z])/gi, ' ').match(/\d+(?:\.\d+)?/g) ?? [];
  return [...new Set(found.map((n) => String(Number(n))))];
}
/** 中文數字無法可靠判斷是不是事實（例：十分重要），只提醒、不擋 */
export const chineseNumbersIn = (s: string) => [...new Set(s.match(/百分之[零〇一二兩三四五六七八九十百點]+|[一二兩三四五六七八九][十百千萬億][零一二三四五六七八九十百千萬億]*(?:點[零一二三四五六七八九]+)?|[零一二三四五六七八九十]+點[零一二三四五六七八九]+/g) ?? [])];

export interface NumberIssue { n: string; kind: 'none' | 'mismatch' | 'unverified'; sourceId?: string; message: string }
export function numberIssues(s: Pick<Shot, 'narration' | 'overlayText' | 'sources' | 'layout' | 'summary'>): NumberIssue[] {
  const out: NumberIssue[] = [];
  for (const n of numbersIn([s.narration, ...screenText(s)].join('\n'))) {
    const related = s.sources.filter((x) => numbersIn(x.claim).includes(n));
    if (!related.length) { out.push({ n, kind: 'none', message: `「${n}」沒有出處` }); continue; }
    const match = related.filter((x) => numbersIn(`${x.quote}\n${x.calc}`).includes(n));
    if (!match.length) {
      const have = numbersIn(related[0].quote);
      const hint = !related[0].quote.trim() ? '還沒填原文摘句' : have.length === 1 ? `與出處不符，出處寫的是 ${have[0]}` : '沒有出現在原文摘句或算式中';
      out.push({ n, kind: 'mismatch', sourceId: related[0].id, message: `「${n}」${hint}` });
    } else if (!match.some((x) => x.verifiedByHuman)) out.push({ n, kind: 'unverified', sourceId: match[0].id, message: `「${n}」尚未由人確認求證` });
  }
  return out;
}

/* ---------- 分鏡審核 ---------- */
/** 只有「主題」必填；說明、出處、角色與聲音都是有需要才填 */
export const isBlank = (s: Pick<Shot, 'summary'>) => !s.summary.trim();
/** 還可以請 AI 設計的分鏡：沒有主題、還沒選版面、版面內容不完整，或從舊版帶過來、還沒製作的 */
export const needsPlan = (s: Shot) => isBlank(s) || s.layout === 'auto' || !!pageProblem(s, s.characters.length) || (!!oldOf(s) && s.layout === 'animation' && s.storyboardStatus !== 'approved' && !s.media.picture);
/** 不能按「已審核」的原因；空陣列表示可以審核 */
export const approveBlockers = (s: Shot): string[] => {
  const page = pageProblem(s, s.characters.length);
  return [...(isBlank(s) ? ['還沒填：主題'] : []), ...(s.layout === 'auto' ? ['還沒決定版面，請按「AI 建議」或自己選一個'] : []), ...(page ? [`版面內容還不完整：${page}`] : [])];
};
/** 換版面時要寫入的內容 */
export const switchLayout = (s: Shot, to: Layout) => { const n = convert(s, to); return { layout: n.layout, chart: n.chart, overlayText: n.lines }; };

/** 本機模型只能開關思考，直接說明差別 */
export const effortName = (method: string, e: string) => (method !== '本機' ? `思考：${e}` : e === 'max' ? '深入思考（慢很多）' : '快速回答');
/** 目前設定的程度不在這個模型的選項中時，實際使用的選項 */
export const effortOf = (method: string, efforts: string[], e: string) => (method === '本機' && !efforts.includes(e) ? 'low' : e);

/* ---------- 講稿規則 ---------- */
export interface RuleResult { rule: string; ok: boolean | null; text: string; ids: string[] }
export const AI_RULES = ['一個意思只講一遍', '聲音講重點，細節放畫面', '原因推得結論', '開場先點出成果'];
const pairs = (s: string) => { const c = s.replace(PUNCT, ''); return new Set(Array.from({ length: Math.max(0, c.length - 1) }, (_, i) => c.slice(i, i + 2))); };
const names = (x: Shot[]) => x.map((s) => s.id).join('、');

export function scriptRules(p: Pick<Project, 'shots' | 'aiCheck' | 'textHash'>): RuleResult[] {
  const L = p.shots.filter((s) => s.narration.trim()), out: RuleResult[] = [];
  const fresh = p.aiCheck?.textHash === p.textHash ? p.aiCheck : null;
  const byAi = (rule: string, ok: boolean, text: string, ids: string[]) => {
    const f = fresh?.findings.filter((x) => x.rule === rule) ?? [];
    if (f.length) return out.push({ rule, ok: false, text: (ok ? '' : `${text}\n`) + f.map((x) => `${x.ids.join('、')}：${x.problem}${x.suggestion ? `建議：${x.suggestion}` : ''}`).join('\n'), ids: [...(ok ? [] : ids), ...f.flatMap((x) => x.ids)] });
    out.push({ rule, ok, text, ids });
  };
  const same: string[] = [], sameIds: string[] = [], sets = L.map((s) => pairs(s.narration));
  for (let i = 0; i < L.length; i++) for (let j = i + 1; j < L.length; j++) {
    const small = Math.min(sets[i].size, sets[j].size);
    if (small > 3 && [...sets[i]].filter((x) => sets[j].has(x)).length / small > 0.5) { same.push(`${L[i].id} 與 ${L[j].id}`); sameIds.push(L[i].id, L[j].id); }
  }
  byAi('一個意思只講一遍', !same.length, same.length ? `${same.join('、')} 的說法很接近` : '沒有發現重複段落', sameIds);
  const tight = L.filter((s) => s.durationMs !== null && (s.media.voice && !s.media.voice.stale ? shotMs(s.media.voice.ms) : estimateMs(s.narration)) > s.durationMs), long = L.filter((s) => estimateMs(s.narration) > 15000);
  byAi('聲音講重點，細節放畫面', !tight.length && !long.length,
    [tight.length ? `${names(tight)} 旁白放不進設定的秒數` : '', long.length ? `${names(long)} 超過 15 秒，建議拆成兩段或把細節移到畫面` : ''].filter(Boolean).join('；') || '每段旁白長度適中', [...tight, ...long].map((s) => s.id));
  const bad = p.shots.filter((s) => numberIssues(s).length), cn = L.filter((s) => chineseNumbersIn(s.narration).length);
  out.push({ rule: '數字講真的', ok: !bad.length, ids: bad.map((s) => s.id),
    text: [...bad.map((s) => `${s.id} ${numberIssues(s).map((x) => x.message).join('、')}`), ...cn.map((s) => `${s.id} 的「${chineseNumbersIn(s.narration).join('、')}」若是事實數字，請改用阿拉伯數字才會列入求證`)].join('\n') || (p.shots.some((s) => numbersIn([s.narration, ...screenText(s)].join('\n')).length) ? '所有數字都已求證' : '沒有發現阿拉伯數字') });
  const nolink = p.shots.filter((s) => s.sources.some((x) => !/^https?:\/\//i.test(x.url)));
  out.push({ rule: '佐證放原始出處', ok: nolink.length ? false : p.shots.some((s) => s.sources.length) ? true : null, ids: nolink.map((s) => s.id), text: nolink.length ? `${names(nolink)} 的出處沒有連結` : p.shots.some((s) => s.sources.length) ? '已填的出處都有連結' : '還沒有填寫出處' });
  for (const [rule, ok] of [['原因推得結論', '因果沒有發現跳躍'], ['開場先點出成果', '開場已先點出成果']]) {
    const f = fresh?.findings.filter((x) => x.rule === rule) ?? [];
    out.push(f.length ? { rule, ok: false, ids: f.flatMap((x) => x.ids), text: f.map((x) => `${x.ids.join('、')}：${x.problem}${x.suggestion ? `建議：${x.suggestion}` : ''}`).join('\n') }
      : { rule, ok: fresh ? true : null, ids: [], text: fresh ? ok : p.aiCheck ? '講稿改過了，請重新用 AI 檢查' : '需要由 AI 檢查' });
  }
  const wordy = p.shots.filter((s) => s.layout !== 'table' && screenText(s).slice(s.overlayText.length ? 0 : 1).some((o) => charCount(o) > MAX_OVERLAY));
  const text = p.shots.filter(isWordy), over = tooWordy(p.shots).map((i) => p.shots[i]), drawn = p.shots.filter((s) => isDrawn(s) || s.layout === 'screen').length, known = p.shots.some((s) => s.layout !== 'auto');
  out.push({ rule: '使用動畫代替文字解說', ok: over.length || wordy.length ? false : known ? true : null, ids: [...new Set([...over, ...wordy].map((s) => s.id))],
    text: [over.length ? `${p.shots.length} 個分鏡中有 ${text.length} 個只用文字。${names(over)} 建議改用動畫，可以在「分鏡」按「AI 建議」` : '', wordy.length ? `${names(wordy)} 的畫面文字超過 ${MAX_OVERLAY} 字，建議縮短或改用動畫` : ''].filter(Boolean).join('\n') || (known ? `${drawn} 個分鏡用動畫或錄影解說，文字分鏡沒有過多` : '還沒有決定版面') });
  return L.length ? out : out.map((x) => ({ ...x, ok: null, text: '還沒有講稿' }));
}

/* ---------- 步驟與關卡 ---------- */
export const STEPS: { key: StepKey; name: string; group: string }[] = [
  { key: 'characters', name: '角色', group: '準備' }, { key: 'style', name: '風格', group: '準備' }, { key: 'fonts', name: '字體', group: '準備' },
  { key: 'script', name: '講稿', group: '企劃' }, { key: 'storyboard', name: '分鏡', group: '企劃' },
  { key: 'sample', name: '樣片', group: '製作' }, { key: 'sound', name: '配樂與音效', group: '製作' }, { key: 'export', name: '導出成片', group: '製作' },
  { key: 'chapters', name: '章節檢查', group: '檢查' }, { key: 'proof', name: '校對台', group: '檢查' },
];
export const stepName = (k: StepKey) => STEPS.find((s) => s.key === k)!.name;
export function stepDone(p: Pick<Project, 'snapshot' | 'noCharacters' | 'finalized' | 'shots' | 'sample' | 'soundPass' | 'chapters' | 'renders' | 'reviews'>, k: StepKey): boolean {
  switch (k) {
    case 'characters': return p.noCharacters || p.snapshot.characters.length > 0;
    case 'style': return !!p.snapshot.style;
    case 'fonts': return !!p.snapshot.fonts;
    case 'script': return p.finalized;
    case 'storyboard': return p.finalized && p.shots.length > 0 && p.shots.every((s) => s.storyboardStatus === 'approved');
    case 'sample': return !!p.sample.passed && !p.sample.stale;
    case 'sound': return !!p.soundPass.passed && !p.soundPass.stale;
    case 'export': return p.renders.some((r) => (r.target === 'film' || r.target === 'final') && !r.stale);
    // 全部校對通過後，還要再導出一次定版
    case 'proof': return p.shots.length > 0 && p.shots.every((s) => s.proofStatus === 'approved') && p.renders.some((r) => r.target === 'final' && !r.stale);
    case 'chapters': { const L = usedChapters(p); return L.length > 0 && L.every((c) => p.reviews[c.id]?.status === 'approved' && !p.reviews[c.id].stale); }
  }
}
/** 有分鏡的章節 */
export const usedChapters = (p: Pick<Project, 'chapters' | 'shots'>) => p.chapters.filter((c) => p.shots.some((s) => s.chapterId === c.id));
/** 檢查某一章要播放的影片：優先用內容最新的，其次用最近輸出的 */
export function renderOf(p: Pick<Project, 'renders'>, chapterId: string) {
  const L = p.renders.filter((r) => r.target !== 'sample').flatMap((r) => r.parts.filter((x) => x.chapterId === chapterId).map((part) => ({ r, part }))).sort((a, b) => Number(a.part.stale) - Number(b.part.stale) || b.r.at.localeCompare(a.r.at));
  return L[0] ?? null;
}
export const nextStep = (p: Parameters<typeof stepDone>[0]) => STEPS.find((s) => !stepDone(p, s.key))?.key ?? null;

/** 進入樣片前還缺什麼；只檢查前 60 秒 */
export const sampleShots = (shots: Shot[]) => timeline(shots).filter((x) => x.start < 60000);
export function sampleGate(p: Project): { text: string; step: StepKey }[] {
  const g: { text: string; step: StepKey }[] = [], L = sampleShots(p.shots).map((x) => x.shot);
  for (const s of STEPS.slice(0, 3)) if (!stepDone(p, s.key)) g.push({ text: `還沒選${s.name}`, step: s.key });
  if (!p.finalized) g.push({ text: '講稿還沒定稿', step: 'script' });
  if (!L.length) g.push({ text: '還沒有分鏡', step: 'storyboard' });
  const wait = L.filter((s) => s.storyboardStatus !== 'approved');
  if (wait.length) g.push({ text: `${names(wait)} 還沒審核通過`, step: 'storyboard' });
  return g;
}

/** 還缺哪些人聲與畫面 */
export const needsVoice = (s: Shot) => !!s.narration.trim() && (!s.media.voice || s.media.voice.stale);
/** 還沒設計過音效；已經通過校對的分鏡不會自動加上 */
export const needsSfx = (s: Shot) => !s.sfx && s.proofStatus !== 'approved';
export const needsPicture = (s: Shot) => (s.visualType !== 'animation' ? !!clipProblem(s) : isDrawn(s) ? !s.media.picture || s.media.picture.stale : s.layout === 'auto' || !!pageProblem(s, s.characters.length));
/** 可以播放與輸出的畫面，不論內容是否已改過 */
export const hasPicture = (s: Shot) => (s.visualType !== 'animation' ? !clipProblem(s) : isPage(s) ? !pageProblem(s, s.characters.length) : isDrawn(s) && !!s.media.picture);
export function sampleBlockers(p: Project): string[] {
  return [...sampleGate(p).map((x) => x.text), ...missingMedia(sampleShots(p.shots).map((x) => x.shot))];
}
function missingMedia(L: Shot[]): string[] {
  const v = L.filter(needsVoice), a = L.filter((s) => isDrawn(s) && needsPicture(s)), b = L.filter((s) => s.visualType === 'animation' && !isDrawn(s) && needsPicture(s)), c = L.filter((s) => s.visualType !== 'animation' && needsPicture(s));
  return [...(v.length ? [`${names(v)} 還沒有人聲`] : []), ...(a.length ? [`${names(a)} 還沒有動畫`] : []), ...(b.length ? [`${names(b)} 的版面還不完整`] : []), ...c.map((s) => `${s.id} ${clipProblem(s)}`)];
}

/** 已不在素材庫的音樂與音效 */
function lostAudio(p: Project, shots: Shot[], audio: AudioItem[]): string[] {
  const has = (id: string) => audio.some((a) => a.id === id);
  return [...shots.flatMap((s) => [...new Set((s.sfx ?? []).filter((x) => !has(x.id)).map((x) => x.name))].map((n) => `${s.id} 的音效「${n}」已不在素材庫`)), ...(p.music.pick && !has(p.music.pick.id) ? [`背景音樂「${p.music.pick.name}」已不在素材庫`] : [])];
}
/** 配樂與音效通過前還缺什麼。不用音樂或音效也能通過；沒有人聲時聽不出音量與時間合不合適 */
export function soundBlockers(p: Project, audio: AudioItem[]): string[] {
  const v = p.shots.filter(needsVoice);
  return [...(p.shots.length ? [] : ['還沒有分鏡']), ...(v.length ? [`${names(v)} 還沒有人聲`] : []), ...lostAudio(p, p.shots, audio)];
}

/* ---------- 導出前檢查 ---------- */
/** block 為 true 時不能導出，其餘只是提醒 */
export interface Check { text: string; step: StepKey | 'assets' | 'settings/audio' | 'settings/fonts'; block: boolean }
/** shots 是這次要輸出的分鏡；整部成片、單一章節與樣片都用同一份規則 */
export function exportChecks(p: Project, shots: Shot[], audio: AudioItem[], spec: OutputSpec, final = false): Check[] {
  const out: Check[] = [], add = (block: boolean, step: Check['step'], text: string) => out.push({ text, step, block });
  for (const s of STEPS.slice(0, 3)) if (!stepDone(p, s.key)) add(true, s.key, `還沒選${s.name}`);
  if (!p.finalized) add(true, 'script', '講稿還沒定稿');
  if (!shots.length) add(true, 'storyboard', '還沒有分鏡');
  const wait = shots.filter((s) => s.storyboardStatus !== 'approved'), num = shots.filter((s) => numberIssues(s).length);
  if (wait.length) add(true, 'storyboard', `${names(wait)} 還沒審核通過`);
  if (num.length) add(false, 'storyboard', `${names(num)} 的數字沒有出處或還沒求證`);
  const proof = final ? shots.filter((s) => s.proofStatus !== 'approved') : [];
  if (proof.length) add(true, 'proof', `${names(proof)} 還沒通過校對`);
  for (const t of missingMedia(shots)) add(true, 'export', t);
  for (const s of shots) {
    const c = s.media.clip;
    if (c && s.visualType !== 'animation' && !p.assets.some((a) => a.name === c.file)) add(true, 'assets', `${s.id} 找不到素材「${c.file}」`);
  }
  for (const t of lostAudio(p, shots, audio)) add(true, 'sound', t);
  if (p.music.pick && p.music.db > 8) add(false, 'sound', '背景音樂的音量調得很大，可能蓋過人聲');
  for (const x of p.missingGlyphs) add(true, 'fonts', `字體「${x.font}」缺少這些字：${x.chars}`);
  if (!p.sample.passed || p.sample.stale) add(false, 'sample', p.sample.passed ? '樣片通過後內容又有變動' : '樣片還沒通過');
  if (!stepDone(p, 'sound')) add(false, 'sound', p.soundPass.passed ? '配樂與音效通過後內容又有變動' : '配樂與音效還沒通過');
  const used = audio.filter((a) => !a.license.trim() && (p.music.pick?.id === a.id || shots.some((s) => s.sfx?.some((x) => x.id === a.id)))), fonts = [...new Map(Object.values(p.snapshot.fonts ?? {}).map((f) => [f.id, f])).values()].filter((f) => !f.license.trim());
  if (used.length) add(false, 'settings/audio', `授權未填：${used.map((a) => a.name).join('、')}`);
  if (fonts.length) add(false, 'settings/fonts', `字體授權未填：${fonts.map((f) => f.name).join('、')}`);
  const blur = shots.filter((s) => s.visualType !== 'animation' && s.media.clip && enlarge(s.media.clip, (spec.height * 16) / 9) > 1.25);
  if (blur.length) add(false, 'export', `${names(blur)} 的原始畫面解析度不足，輸出後會有點模糊`);
  const open = p.sample.notes.filter((n) => !n.done && shots.some((s) => s.id === n.shotId)).length;
  if (open) add(false, 'chapters', `還有 ${open} 則留言沒處理`);
  return out;
}
/** 需要的磁碟空間（位元組）：逐分鏡的檔案加上成片，寧可高估 */
/** 輸出設定沿用上次的選擇；早期版本預設把字幕另存成檔案，影片上看不到字幕，因此改回燒入畫面 */
export const lastSpec = (L: Render[]): OutputSpec => { const r = [...L].sort((a, b) => b.at.localeCompare(a.at))[0]; return !r ? { height: 1080, fps: 30, subs: 'burn' } : r.spec.subs === 'srt' && !r.picked ? { ...r.spec, subs: 'burn' } : r.spec; };
export const renderNeed = (ms: number, s: OutputSpec) => Math.round((ms / 1000) * 1.5e6 * (s.height === 2160 ? 3.5 : 1) * (s.fps === 60 ? 1.4 : 1) * 2 + 3e8);

/* ---------- 影片類型 ---------- */
export const PROJECT_TYPES: Record<ProjectType, { structure: string[]; never: string[]; free: string[]; styleHint: string; visual: string }> = {
  專業知識教學: { structure: ['先講結論', '拆解原因', '用動畫示範', '常見疑問', '下一步'], styleHint: 'flat', visual: '以程式動畫為主',
    never: ['定稿講稿不得由 AI 更動', 'AI 不得自行編造數字', '不得出現真實人物的臉'], free: ['鏡頭運動與轉場', '比喻與示意動畫', '音效的時間點'] },
  工作宣導片: { structure: ['先講要做什麼', '不做會怎樣', '三個步驟', '找誰協助'], styleHint: 'notice', visual: '以程式動畫為主',
    never: ['定稿講稿不得由 AI 更動', 'AI 不得自行編造數字', '不得使用恐嚇語氣'], free: ['鏡頭運動與轉場', '情境與比喻', '音效的時間點'] },
  系統操作教學片: { structure: ['完成後的樣子', '從哪裡進入', '逐步操作', '常見錯誤'], styleHint: 'screen', visual: '系統畫面一律用螢幕錄影，再疊上框線、放大等動畫',
    never: ['定稿講稿不得由 AI 更動', '系統畫面只能用螢幕錄影，不可用動畫假造', '錄影不得出現真實個資'], free: ['放大與標示的方式', '轉場', '音效的時間點'] },
};
export const VISUAL_NAMES = { animation: '程式動畫', screen_recording: '螢幕錄影', image: '圖片' } as const;
export { LAYOUTS };
export const STATUS_NAMES = { pending: '待審核', needs_changes: '待修改', approved: '已審核' } as const;

/** 專案代號會出現在網址與資料夾名稱，只用小寫英文、數字與連字號 */
export const isCode = (s: string) => s.length <= 40 && /^[a-z0-9]+(-[a-z0-9]+)*$/.test(s);
/** 由專案名稱裡的英文建議代號，例如「啤酒遊戲（Beer Game）」建議 beer-game；沒有英文就不建議 */
export const suggestCode = (name: string) => { const s = (name.toLowerCase().match(/[a-z0-9]+/g) ?? []).join('-').slice(0, 40).replace(/-+$/, ''); return /[a-z]/.test(s) ? s : ''; };
