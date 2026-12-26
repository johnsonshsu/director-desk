// 專案版本：版本檔只記錄設定與檔案參照；這裡負責比較兩個版本，列出人看得懂的差異
import { durationOf, PROJECT_TYPES, seconds, STATUS_NAMES } from '../shared/rules.ts';
import type { Bounds, Chapter, DiffItem, Music, Note, ProjectType, Reading, Shot, Snapshot, TrackKind, VersionDiff } from '../shared/types.ts';
import { CHARTS, layoutName } from '../shared/page.ts';
import { poseText } from '../shared/voices.ts';
import { hash } from './tracks.ts';

/** 比較時需要的內容 */
export interface Side { name: string; type: ProjectType; bounds: Bounds; readings: Reading[]; music: Music; noCharacters: boolean; finalized: boolean; manuscript: string; passed: boolean; notes: Note[]; chapters: Chapter[]; shots: Shot[]; snapshot: Snapshot }

const NONE = '（無）', list = (L: string[]) => L.join('、') || NONE, TRACKS: [TrackKind, string][] = [['voice', '人聲'], ['picture', '畫面'], ['sfx', '音效']];
const take = (s: Shot, k: TrackKind) => { const { active, list: L } = s.media.tracks[k], v = L.find((x) => x.version === active); return v ? `v${v.version}　${v.text}` : L.length ? '需要重做' : '尚未製作'; };

export function diffOf(a: Side, b: Side): VersionDiff {
  const row = (L: DiffItem[], name: string, before: string, after: string, changed = before !== after) => { if (changed) L.push({ name, before: before || NONE, after: after || NONE }); };
  /** 只列出少掉的與多出來的，相同的不重複顯示 */
  const lines = (L: DiffItem[], name: string, x: string[], y: string[]) => row(L, name, x.filter((t) => !y.includes(t)).join('\n'), y.filter((t) => !x.includes(t)).join('\n'));
  /** 名稱相同但內容不同時要說明，否則看起來像沒有變動 */
  const thing = (L: DiffItem[], name: string, x: string, y: string, u: unknown, v: unknown) => { if (hash(u) !== hash(v)) row(L, name, x, x === y ? `${y}（內容已修改）` : y, true); };
  const P: DiffItem[] = [], fonts = (n: Snapshot) => (n.fonts ? `標題 ${n.fonts.title.name}、內文 ${n.fonts.body.name}、數字 ${n.fonts.number.name}` : NONE), who = (x: Side) => (x.noCharacters ? '不使用角色' : list(x.snapshot.characters.map((c) => c.name)));
  row(P, '專案名稱', a.name, b.name); row(P, '影片類型', a.type in PROJECT_TYPES ? a.type : '', b.type);
  for (const [k, n] of [['never', '不可跨過'], ['free', 'AI 可自由發揮'], ['rules', '已確認規則']] as const) lines(P, n, a.bounds[k], b.bounds[k]);
  lines(P, '破音字', a.readings.map((r) => `${r.word}（${r.zhuyin}）`), b.readings.map((r) => `${r.word}（${r.zhuyin}）`));
  thing(P, '角色', who(a), who(b), [a.noCharacters, a.snapshot.characters], [b.noCharacters, b.snapshot.characters]);
  thing(P, '風格', a.snapshot.style?.name ?? NONE, b.snapshot.style?.name ?? NONE, a.snapshot.style, b.snapshot.style);
  thing(P, '字體', fonts(a.snapshot), fonts(b.snapshot), a.snapshot.fonts, b.snapshot.fonts);
  const tune = ({ pick, db }: Music) => (pick ? `${pick.name}${db ? `（音量 ${db > 0 ? '+' : ''}${db} dB）` : ''}` : NONE); row(P, '背景音樂', tune(a.music), tune(b.music));
  row(P, '章節', a.chapters.map((c) => c.name).join(' → '), b.chapters.map((c) => c.name).join(' → '));
  thing(P, '文稿', a.manuscript ? `${a.manuscript.length} 字` : NONE, b.manuscript ? `${b.manuscript.length} 字` : NONE, a.manuscript, b.manuscript);
  row(P, '講稿', a.finalized ? '已定稿' : '尚未定稿', b.finalized ? '已定稿' : '尚未定稿');
  row(P, '樣片', a.passed ? '已通過' : '尚未通過', b.passed ? '已通過' : '尚未通過');
  lines(P, '留言', a.notes.map((n) => `${n.shotId} ${n.text}${n.done ? '（已處理）' : ''}`), b.notes.map((n) => `${n.shotId} ${n.text}${n.done ? '（已處理）' : ''}`));
  const A = new Map(a.shots.map((s) => [s.id, s])), B = new Map(b.shots.map((s) => [s.id, s])), common = (L: Shot[], o: Map<string, Shot>) => L.filter((s) => o.has(s.id)).map((s) => s.id);
  row(P, '分鏡順序', common(a.shots, B).join('、'), common(b.shots, A).join('、'));

  const shots: VersionDiff['shots'] = [], title = (s: Shot) => s.narration || s.summary || '（沒有內容）'; let same = 0;
  const chapter = (x: Side, s: Shot) => x.chapters.find((c) => c.id === s.chapterId)?.name ?? '', cast = (x: Side, s: Shot) => list(s.characters.map((c) => `${x.snapshot.characters.find((y) => y.id === c.characterId)?.name ?? '已移除的角色'}（${poseText(c)}）`));
  const kind = (s: Shot) => (s.layout === 'chart' ? `圖表：${CHARTS[s.chart]}` : layoutName(s.layout));
  for (const s of b.shots) {
    const o = A.get(s.id), items: DiffItem[] = [];
    if (!o) { shots.push({ id: s.id, state: 'added', title: title(s), items }); continue; }
    row(items, '旁白', o.narration, s.narration); row(items, '章節', chapter(a, o), chapter(b, s)); row(items, '版面', kind(o), kind(s));
    row(items, '主題', o.summary, s.summary); row(items, '說明與素材', o.note, s.note); row(items, '呈現方式', o.advice?.idea ?? '', s.advice?.idea ?? '');
    row(items, '畫面文字', o.overlayText.join('／'), s.overlayText.join('／')); row(items, '角色', cast(a, o), cast(b, s)); row(items, '長度', seconds(durationOf(o)), seconds(durationOf(s)));
    const src = (x: Shot) => x.sources.map((y) => `${y.claim || '（未填說法）'}：${y.verifiedByHuman ? '已求證' : '尚未求證'}`); thing(items, '出處', src(o).join('\n') || NONE, src(s).join('\n') || NONE, o.sources, s.sources);
    for (const [k, n] of TRACKS) row(items, n, take(o, k), take(s, k));
    const u = o.media.voice, v = s.media.voice; if (u && v && u.file === v.file && hash([u.marks, u.auto]) !== hash([v.marks, v.auto])) row(items, '對齊旁白', `${u.marks.length} 個人工標記`, `${v.marks.length} 個人工標記`, true);
    row(items, '分鏡審核', STATUS_NAMES[o.storyboardStatus], STATUS_NAMES[s.storyboardStatus]); row(items, '校對', STATUS_NAMES[o.proofStatus], STATUS_NAMES[s.proofStatus]);
    if (items.length) shots.push({ id: s.id, state: 'changed', title: title(s), items }); else same++;
  }
  for (const s of a.shots) if (!B.has(s.id)) shots.push({ id: s.id, state: 'removed', title: title(s), items: [] });
  return { project: P, shots, same };
}
