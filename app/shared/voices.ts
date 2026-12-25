// 角色與聲音的對應：誰說這段旁白、用哪個聲音、性別是否相符。前後端共用
import type { AppState, Character, Gender, Project, Settings, Shot, VoiceChoice } from './types.ts';

export const GENDERS: Record<Gender, string> = { male: '男性', female: '女性', any: '不分性別' };
export const isGender = (v: unknown): v is Gender => typeof v === 'string' && Object.hasOwn(GENDERS, v);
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

/** 說這段旁白的角色：分鏡裡的第一個角色；沒有角色出場時是專案第一個選取的角色，整支影片的聲音才會一致 */
export const speakerOf = (cast: Character[], s: Pick<Shot, 'characters'>): Character | undefined => cast.find((c) => c.id === s.characters[0]?.characterId) ?? cast[0];
/** 用說話的角色指定的聲音；專案沒有選用角色時才用預設人聲 */
export const voiceFor = (p: Pick<Project, 'snapshot'>, s: Pick<Shot, 'characters'>, settings: Pick<Settings, 'voice'>): VoiceChoice => speakerOf(p.snapshot.characters, s)?.voice ?? settings.voice;
/** 不能由程式產生人聲的原因。角色沒有指定聲音時不改用預設人聲，避免角色和聲音對不起來 */
export function voiceProblem(p: Pick<Project, 'snapshot'>, s: Pick<Shot, 'characters'>, settings: Pick<Settings, 'voice'>, L: VoiceInfo[]): string {
  const c = speakerOf(p.snapshot.characters, s); if (!c || voiceFor(p, s, settings).source === 'record') return '';
  return c.voice ? voiceClash(c, c.voice, L) : `「${c.name}」還沒指定聲音來源`;
}
