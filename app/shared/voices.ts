// 角色與聲音的對應：誰說這段旁白、用哪個聲音、性別是否相符。前後端共用
import { fullLook, GESTURES } from '../stage/figure.js';
import type { AppState, CastPick, Character, Gender, Project, Settings, Shot, VoiceChoice } from './types.ts';

export const GENDERS: Record<Gender, string> = { male: '男性', female: '女性', any: '不分性別' };
export const isGender = (v: unknown): v is Gender => typeof v === 'string' && Object.hasOwn(GENDERS, v);
/** 預設的聲音：BreezyVoice，依角色性別；沒有角色時用女聲 */
export const defaultVoice = (g?: Gender): VoiceChoice => ({ source: 'local', speaker: g === 'male' ? 'Breezy_male' : 'Breezy_female' });
/** 角色的預設聲音；性別沒有指定或不分性別時無法判斷，由人選擇 */
export const castVoice = (g?: Gender): VoiceChoice | undefined => (g === 'male' || g === 'female' ? defaultVoice(g) : undefined);
export interface VoiceInfo { source: 'local' | 'cloud'; id: string; name: string; note: string; gender: 'male' | 'female' }
export const voicesOf = (speakers: AppState['models']['speakers'], cloud: AppState['cloud']['voices']): VoiceInfo[] => [...speakers.map((x) => ({ source: 'local' as const, name: x.id, ...x })), ...cloud.map((x) => ({ source: 'cloud' as const, ...x }))];
const find = (v: VoiceChoice, L: VoiceInfo[]) => L.find((x) => x.source === v.source && x.id === v.speaker);
export const voiceName = (v: VoiceChoice, L: VoiceInfo[]) => (v.source === 'record' ? '自己錄音' : ((x) => `${v.source === 'cloud' ? 'Azure' : '本機 TTS'}：${x ? `${x.name}（${x.note}）` : v.speaker}`)(find(v, L)));

/** 角色與聲音的性別不符時的說明；自己錄音、不分性別或查不到的聲音無法判斷，回傳空字串 */
export function voiceClash(c: Pick<Character, 'name' | 'gender'>, v: VoiceChoice | undefined, L: VoiceInfo[]): string {
  const x = v && find(v, L); if (!x || !c.gender || c.gender === 'any' || c.gender === x.gender) return '';
  return `「${c.name}」是${GENDERS[c.gender]}，但「${x.name}」是${x.gender === 'male' ? '男聲' : '女聲'}`;
}
/** 角色還沒設定好的地方；空字串表示可以使用 */
export const castProblem = (c: Character, L: VoiceInfo[]): string => (!c.gender && !c.voice ? '還沒指定性別與聲音來源' : !c.gender ? '還沒指定性別' : !c.voice ? '還沒指定聲音來源' : voiceClash(c, c.voice, L));

/** 比對造型用；沒有指定的項目先補上，新舊寫法才能比較 */
export const lookKey = (k: Character['look']) => { const x = fullLook(k); return [x.skin, x.hair, x.coat, x.shirt, x.style, x.wear, x.glasses ?? '', x.lash]; };
/** 專案裡的角色和全域設定不同的地方，寫成全域設定目前的內容；空陣列表示相同 */
export function castDiff(c: Character, now: Character, L: VoiceInfo[]): string[] {
  const other = (k: (x: Character) => unknown) => JSON.stringify(k(c)) !== JSON.stringify(k(now)), v = (x: Character) => [x.voice?.source, x.voice?.speaker], look = (x: Character) => lookKey(x.look);
  return [other((x) => x.gender) && (now.gender ? GENDERS[now.gender] : '性別未指定'), other(v) && (now.voice ? voiceName(now.voice, L) : '聲音未指定'), other((x) => [x.name, x.role, x.desc, x.forbid]) && '文字說明有修改', other(look) && '造型有修改', other((x) => x.expressions.map((e) => [e.name, e.base, e.image])) && '表情有修改'].filter((x) => x !== false);
}

/** 這個本機聲音的模型是否已經安裝 */
export const hasSpeaker = (m: AppState['models'], speaker: string): boolean => { const e = m.speakers.find((x) => x.id === speaker)?.engine; return !!e && m.models.some((x) => x.kind === 'tts' && x.engine === e && x.ready); };
/** 會照「破音字」的注音唸的聲音：Azure 與 BreezyVoice */
export const canRead = (v: { source: string; speaker: string }): boolean => v.source === 'cloud' || (v.source === 'local' && v.speaker.startsWith('Breezy_'));

/** 分鏡角色的說明：表情，有指定手勢時加上手勢 */
export const poseText = (c: Pick<CastPick, 'expression' | 'gesture'>) => `${c.expression}${c.gesture ? `・${GESTURES[c.gesture]}` : ''}`;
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
