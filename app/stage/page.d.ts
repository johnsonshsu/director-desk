import type { ChartKind, Layout, Palette } from '../shared/types.ts';
export type FontNames = { title: string; body: string; number: string };
/** 版面要顯示的內容；at 是每一項出現的毫秒數 */
export interface PageView { layout: Layout; chart: ChartKind; title: string; lines: string[]; at?: number[]; cast?: { name: string; expression: string; full?: boolean }[] }
export interface PageEnv { palette: Palette; fonts: FontNames; person?(name: string, expression: string, x: number, y: number, scale: number, o?: { w?: number }): string; warn?(why: string): void }
export interface Box { x: number; y: number; w: number; h: number }
export const MOVIE: Box, PHOTO: Box;
export function beside(n: number): Box;
export function drawPage(page: PageView, ms: number, env: PageEnv): string;
export function beatsOf(page: Pick<PageView, 'layout' | 'lines'>): string[];
export function wrap(s: string, size: number, w: number): string[];
export function cells(line: string): string[];
export function itemOf(line: string): [string, string];
export function numberOf(cell: string): { v: number; unit: string } | null;
export function castSpots(n: number, full?: (boolean | undefined)[]): { x: number; y: number; s: number; /** 全身人物可以使用的寬度 */ w?: number }[];
