import type { ArmPic, Fit, Gesture, Glasses, HairStyle, Look, Move, Moves, Wear } from '../shared/types.ts';
export const HAIRS: Record<HairStyle, string>, WEARS: Record<Wear, string>, GLASSES: Record<Glasses, string>, GESTURES: Record<Gesture, string>, MOVES: Record<Move, string>, MOVE_KEYS: (Move | ArmPic)[], TALK_FPS: number;
interface Pic { name: string; image?: string; moves?: Moves; fit?: Fit }
export function fullLook(k: Look): Look & { style: HairStyle; wear: Wear; lash: boolean };
/** 畫出角色，回傳 SVG；base 是內建五官的名稱 */
export function figure(k: Look, base: string, pose?: Pose): string;
/** 一刻的動作：眼皮、嘴型與手勢 */
export interface Pose { lid?: number; talk?: number; round?: boolean; arm?: { kind: Gesture; up?: number; beat?: number; swing?: number; side?: number } }
/** 說話的角色與時間；talk 每格一個數字，0 閉嘴～3 張到最大 */
export interface Speech { name: string; from: number; to: number; talk: string; beats: number[] }
export function poseAt(ms: number, o: { name: string; base: string; dur: number; speech?: Omit<Speech, 'name'> | null; gesture?: Gesture | ''; show?: number; side?: number }): Pose;
export function overlays(moves: Moves | undefined, pose?: Pose): string[];
export function hasArms(moves: Moves | undefined): boolean;
/** 用圖片的角色抬起的手臂，回傳 SVG */
export function reach(moves: Moves | undefined, arm: Pose['arm'], url: (file: string) => string): string;
/** 這一刻要用的表情或姿勢 */
export function picOf<E extends Pic, P extends Pic>(c: { body?: 'full'; expressions: E[]; poses?: P[] }, expression: string, pose?: string): E | P | undefined;
/** 角色圖片的位置與大小 */
export function placeOf(c: { body?: 'full'; expressions: Pic[]; poses?: Pic[] }, pic: Pic, w?: number): { x: number; y: number; width: number; height: number; preserveAspectRatio: string };
/** 這個角色要不要加上進場與換姿勢的動態 */
export function acts(c: { body?: 'full'; poses?: unknown[] }): boolean;
/** 進場與換姿勢；時間從分鏡開頭算起（毫秒） */
export interface Act { pose?: string; enter?: true; from?: { pose: string; expression: string }; turns?: { at: number; pose: string }[] }
export function actAt(ms: number, act: Act): { pose: string; expression?: string; slide: number; sx: number; sy: number };
export function gestureOf(x: unknown): Gesture | '' | null;
export function autoGesture(base: string): Gesture;
