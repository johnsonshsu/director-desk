import type { Glasses, HairStyle, Look, Wear } from '../shared/types.ts';
export const HAIRS: Record<HairStyle, string>, WEARS: Record<Wear, string>, GLASSES: Record<Glasses, string>;
export function fullLook(k: Look): Look & { style: HairStyle; wear: Wear; lash: boolean };
/** 畫出角色，回傳 SVG；base 是內建五官的名稱 */
export function figure(k: Look, base: string): string;
