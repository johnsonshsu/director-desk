import type { ArmPic, Gesture, Glasses, HairStyle, Look, Move, Moves, Wear } from '../shared/types.ts';
export const HAIRS: Record<HairStyle, string>, WEARS: Record<Wear, string>, GLASSES: Record<Glasses, string>, GESTURES: Record<Gesture, string>, MOVES: Record<Move, string>, MOVE_KEYS: (Move | ArmPic)[], TALK_FPS: number;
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
export function gestureOf(x: unknown): Gesture | '' | null;
export function autoGesture(base: string): Gesture;
