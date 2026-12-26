// 角色與聲音的對應：誰說這段旁白、用哪個聲音、性別是否相符。前後端共用
import { fullLook, GESTURES, hasArms, MOVE_KEYS } from '../stage/figure.js';
import type { Accent, AppState, CastPick, Character, Expression, Gender, Move, Project, Settings, Shot, VoiceChoice } from './types.ts';

export const GENDERS: Record<Gender, string> = { male: '男性', female: '女性', any: '不分性別' };
export const isGender = (v: unknown): v is Gender => typeof v === 'string' && Object.hasOwn(GENDERS, v);
/** 預設的聲音：BreezyVoice，依角色性別；沒有角色時用女聲 */
export const defaultVoice = (g?: Gender): VoiceChoice => ({ source: 'local', speaker: g === 'male' ? 'Breezy_male' : 'Breezy_female' });
/** 角色的預設聲音；性別沒有指定或不分性別時無法判斷，由人選擇 */
export const castVoice = (g?: Gender): VoiceChoice | undefined => (g === 'male' || g === 'female' ? defaultVoice(g) : undefined);
export interface VoiceInfo { source: 'local' | 'cloud'; id: string; name: string; note: string; gender: 'male' | 'female'; accent: Accent }
export const voicesOf = (speakers: AppState['models']['speakers'], cloud: AppState['cloud']['voices']): VoiceInfo[] => [...speakers.map((x) => ({ source: 'local' as const, name: x.id, ...x })), ...cloud.map((x) => ({ source: 'cloud' as const, ...x }))];
/** 選單的分類：先分口音，再分本機與雲端；HD 單價較高，另外列出 */
export function voiceGroups(L: VoiceInfo[]): { name: string; voices: VoiceInfo[] }[] {
  const NAMES: [Accent, string][] = [['mine', '自己設計的聲音'], ['tw', '台灣口音'], ['cn', '普通話'], ['dialect', '地方口音']], hd = (x: VoiceInfo) => x.source === 'cloud' && x.id.includes(':');
  return NAMES.flatMap(([a, n]) => { const of = L.filter((x) => x.accent === a); return [{ name: `${n}・本機，免費`, voices: of.filter((x) => x.source === 'local') }, { name: `${n}・Azure，依字數計費`, voices: of.filter((x) => x.source === 'cloud' && !hd(x)) }, { name: `${n}・Azure HD，單價較高`, voices: of.filter(hd) }]; }).filter((g) => g.voices.length);
}
/** 自己設計的聲音，代號以這個開頭 */
export const DESIGNED = 'design_';
const find = (v: VoiceChoice, L: VoiceInfo[]) => L.find((x) => x.source === v.source && x.id === v.speaker);
export const voiceName = (v: VoiceChoice, L: VoiceInfo[]) => (v.source === 'record' ? '自己錄音' : ((x) => `${v.source === 'cloud' ? 'Azure' : '本機 TTS'}：${x ? `${x.name}（${x.note}）` : v.speaker.startsWith(DESIGNED) ? '自己設計的聲音（這台電腦沒有）' : v.speaker}`)(find(v, L)));

/** 角色與聲音的性別不符時的說明；自己錄音、不分性別或查不到的聲音無法判斷，回傳空字串 */
export function voiceClash(c: Pick<Character, 'name' | 'gender'>, v: VoiceChoice | undefined, L: VoiceInfo[]): string {
  const x = v && find(v, L); if (!x || !c.gender || c.gender === 'any' || c.gender === x.gender) return '';
  return `「${c.name}」是${GENDERS[c.gender]}，但「${x.name}」是${x.gender === 'male' ? '男聲' : '女聲'}`;
}
/** 角色還沒設定好的地方；空字串表示可以使用 */
export const castProblem = (c: Character, L: VoiceInfo[]): string => (!c.gender && !c.voice ? '還沒指定性別與聲音來源' : !c.gender ? '還沒指定性別' : !c.voice ? '還沒指定聲音來源' : voiceClash(c, c.voice, L));

/** 比對造型用；沒有指定的項目先補上，新舊寫法才能比較 */
export const lookKey = (k: Character['look']) => { const x = fullLook(k); return [x.skin, x.hair, x.coat, x.shirt, x.style, x.wear, x.glasses ?? '', x.lash]; };
const movesKey = (e: Pick<Expression, 'image' | 'moves'>) => (e.image && e.moves ? MOVE_KEYS.map((k) => e.moves![k] ?? '') : []);
/** 這些角色用到的所有圖片，包含眨眼、嘴型與手勢 */
export const picsOf = (L: Pick<Character, 'expressions' | 'poses'>[]): string[] => [...new Set(L.flatMap((c) => [...c.expressions, ...(c.poses ?? [])].flatMap((e) => (e.image ? [e.image, ...movesKey(e)] : []))).filter(Boolean))];
/** 可以挑選的表情。全身人物只列有圖片的，內建造型沒有全身 */
export const facesOf = (c: Pick<Character, 'expressions' | 'body'>): Expression[] => { const L = c.body === 'full' ? c.expressions.filter((e) => e.image) : c.expressions; return L.length ? L : c.expressions.slice(0, 1); };
/** 姿勢與全身的設定不能使用的原因；空字串表示可以 */
export const bodyProblem = (c: Pick<Character, 'expressions' | 'body' | 'poses'>): string => {
  const P = c.poses ?? [], n = P.map((x) => x.name.trim());
  return n.some((x) => !x) || new Set(n).size !== n.length ? '姿勢名稱不能空白或重複' : P.some((x) => !x.image) ? '每個姿勢都要有圖片' : c.body === 'full' && !P.length && !c.expressions.some((e) => e.image) ? '全身人物至少要有一張圖片，請在「姿勢」或「表情」加入全身圖' : '';
};
/** 畫面上的樣子有沒有不同；沒有使用姿勢與全身的角色回傳空陣列，之前的輸出才不會因此過期 */
export const bodyKey = (c: Pick<Character, 'body' | 'poses'>): unknown[] => (c.body || c.poses?.length ? [c.body ?? '', (c.poses ?? []).map(({ use: _u, ...x }) => x)] : []);
/** 這個表情能不能做手勢：內建的畫法都可以，用圖片時要有手勢的圖 */
export const canGesture = (e?: Expression): boolean => !e?.image || hasArms(e.moves);
/** 選角頁顯示的角色類型與會做的動作，依實際有的圖片判斷。圖片看不出是不是立體造型，因此只有名稱標明 3D 的才寫 3D */
export const castKind = (c: Pick<Character, 'name' | 'expressions' | 'body' | 'poses'>): { name: string; can: string } => {
  const P = c.poses ?? [], pics = [...c.expressions, ...P].filter((e) => e.image), all = c.body === 'full' || c.expressions.every((e) => e.image), has = (...k: Move[]) => pics.some((e) => k.some((x) => e.moves?.[x]));
  if (!pics.length) return { name: '2D 動畫角色', can: '會眨眼、動嘴、做手勢' };
  const arms = pics.some((e) => hasArms(e.moves)), act = [has('blink') && '眨眼', has('small', 'wide', 'round') && '動嘴', arms && '做手勢', P.length && `換 ${P.length} 種姿勢`].filter(Boolean).join('、'), some = !P.length && pics.some((e) => !e.moves) ? '部分表情會' : '會', still = arms || P.length > 0;
  if (c.body === 'full') return { name: '全身圖片角色', can: act ? `${some}${act}` : '可換表情，人物不會動' };
  if (!all) return { name: '2D 與圖片混用', can: act ? P.length ? `會${act}` : `用圖片的表情${some}${act}${arms ? '' : '，但沒有手勢'}` : '用圖片的表情不會動' };
  return { name: /3D/i.test(c.name) ? '3D 圖片角色' : '圖片角色', can: act ? `${some}${act}${still ? '' : '，沒有手勢'}` : '可換表情，人物不會動' };
};
/** 專案裡的角色和全域設定不同的地方，寫成全域設定目前的內容；空陣列表示相同 */
export function castDiff(c: Character, now: Character, L: VoiceInfo[]): string[] {
  const other = (k: (x: Character) => unknown) => JSON.stringify(k(c)) !== JSON.stringify(k(now)), v = (x: Character) => [x.voice?.source, x.voice?.speaker], look = (x: Character) => lookKey(x.look);
  return [other((x) => x.gender) && (now.gender ? GENDERS[now.gender] : '性別未指定'), other(v) && (now.voice ? voiceName(now.voice, L) : '聲音未指定'), other((x) => [x.name, x.role, x.desc, x.forbid]) && '文字說明有修改', other(look) && '造型有修改', other((x) => x.expressions.map((e) => [e.name, e.base, e.image])) && '表情有修改', other((x) => x.expressions.map((e) => movesKey(e))) && '眨眼、嘴型或手勢有修改', other((x) => x.body ?? '') && (now.body === 'full' ? '改為全身人物' : '改為半身人物'), other((x) => (x.poses ?? []).map((e) => [e.name, e.use, e.image, movesKey(e)])) && '姿勢有修改'].filter((x) => x !== false);
}

/** 這個本機聲音的模型是否已經安裝 */
export const hasSpeaker = (m: AppState['models'], speaker: string): boolean => { const e = m.speakers.find((x) => x.id === speaker)?.engine; return !!e && m.models.some((x) => x.kind === 'tts' && x.engine === e && x.ready); };
/** 會照「破音字」的注音唸的聲音：Azure 與 BreezyVoice */
export const canRead = (v: { source: string; speaker: string }): boolean => v.source === 'cloud' || (v.source === 'local' && v.speaker.startsWith('Breezy_'));

/** 分鏡角色的說明：表情或姿勢，有指定手勢或途中換姿勢時一起列出 */
export const poseText = (c: Pick<CastPick, 'expression' | 'gesture' | 'pose' | 'turns'>) => `${c.pose || c.expression}${c.gesture ? `・${GESTURES[c.gesture]}` : ''}${(c.turns ?? []).map((t) => ` → ${t.pose || c.expression}`).join('')}`;
/** 說這段旁白的角色：分鏡裡的第一個角色；沒有角色出場時是專案第一個選取的角色，整支影片的聲音才會一致 */
export const speakerOf = (cast: Character[], s: Pick<Shot, 'characters'>): Character | undefined => cast.find((c) => c.id === s.characters[0]?.characterId) ?? cast[0];
/** 角色換成這個聲音後，要重做的人聲數量；自己錄的不受影響 */
export const redoCount = (p: Pick<Project, 'snapshot' | 'shots'>, id: string, now: VoiceChoice | undefined): number => (now ? p.shots.filter((s) => { const v = s.media.voice; return !!v && !v.stale && (v.source === 'local' || v.source === 'cloud') && speakerOf(p.snapshot.characters, s)?.id === id && (v.source !== now.source || v.speaker !== now.speaker); }).length : 0);
/** 用說話的角色指定的聲音；專案沒有選用角色時才用預設人聲 */
export const voiceFor = (p: Pick<Project, 'snapshot'>, s: Pick<Shot, 'characters'>, settings: Pick<Settings, 'voice'>): VoiceChoice => speakerOf(p.snapshot.characters, s)?.voice ?? settings.voice;
/** 不能由程式產生人聲的原因。角色沒有指定聲音時不改用預設人聲，避免角色和聲音對不起來 */
export function voiceProblem(p: Pick<Project, 'snapshot'>, s: Pick<Shot, 'characters'>, settings: Pick<Settings, 'voice'>, L: VoiceInfo[]): string {
  const c = speakerOf(p.snapshot.characters, s); if (!c || voiceFor(p, s, settings).source === 'record') return '';
  return c.voice ? voiceClash(c, c.voice, L) : `「${c.name}」還沒指定聲音來源`;
}
