// 角色與分鏡預覽
import { type ReactNode, useEffect, useMemo, useState } from 'react';
import { isPage, layoutName, pageOf } from '../shared/page.ts';
import { autoGesture, figure, overlays, picOf, placeOf, poseAt, reach, type Pose } from '../stage/figure.js';
import { beside, type Box, castSpots, drawPage, MOVIE, PHOTO, wrap } from '../stage/page.js';
import type { CastPose, Character, Expression, FontSet, Palette, Shot } from '../shared/types.ts';

/** 有匯入圖片就用圖片，否則用內建的向量角色（和成片使用同一份畫法） */
export function Figure({ c, expr, src, pose, w }: { c: Character; expr?: Expression | CastPose; src: (f: string) => string; pose?: Pose; /** 全身人物可以使用的寬度 */ w?: number }) {
  const e = expr?.image || (expr && c.body !== 'full') ? expr : picOf(c, expr?.name ?? c.expressions[0]?.name ?? '') ?? c.expressions[0];
  if (e.image) return <>{[e.image, ...overlays(e.moves, pose)].map((f) => <image key={f} href={src(f)} {...placeOf(c, e, w)} />)}{pose?.arm && <g dangerouslySetInnerHTML={{ __html: reach(e.moves, pose.arm, src) }} />}</>;
  return <g dangerouslySetInnerHTML={{ __html: figure(c.look, 'base' in e ? e.base : '平常', pose) }} />;
}
/** 試看時用的嘴型：兩句話，中間停頓 */
const SAMPLE = '0123321230123210023321230000000123213320012332102310';
/** play 時播放眨眼與說話，和成片使用同一套規則 */
export function Portrait({ c, expr, src, play }: { c: Character; expr: Expression | CastPose; src: (f: string) => string; play?: boolean }) {
  const [ms, setMs] = useState(0);
  useEffect(() => { if (!play) return; let id = 0; const t0 = performance.now(), step = () => { setMs((performance.now() - t0) % 5000); id = requestAnimationFrame(step); }; step(); return () => cancelAnimationFrame(id); }, [play]);
  const pose = play ? poseAt(ms, { name: c.name, base: 'base' in expr ? expr.base : '平常', dur: 5000, speech: { from: 300, to: 3760, talk: SAMPLE, beats: [] }, gesture: 'none' }) : undefined;
  return <svg className="pic" viewBox="-90 -70 180 190" role="img" aria-label={`${c.name}：${expr.name}`}><Figure c={c} expr={expr} src={src} pose={pose} /></svg>;
}

const GRAY: Palette = { main: '#7d8790', light: '#dfe3e6', deep: '#39424a', paper: '#eceeef', accent: '#b9c0c6', ink: '#1b2530', good: '#4b7a5c', bad: '#9a4c40' };
const cut = (s: string, n: number) => ([...s].length > n ? `${[...s].slice(0, n - 1).join('')}…` : s);
export const fontStack = (f?: { family: string } | null) => `'${f?.family ?? 'Noto Sans TC'}','Noto Sans TC','Microsoft JhengHei',sans-serif`;

export type FrameShot = Pick<Shot, 'layout' | 'chart' | 'summary' | 'overlayText' | 'characters' | 'advice'>;
/** 分鏡的預覽。列表、表格、圖表等版面和成片使用同一份排版程式，看到的就是成片；動畫、圖片與錄影是示意 */
export function ShotFrame({ shot, media, palette, fonts, characters, src }: { shot: FrameShot | null; /** 已選好的圖片或錄影 */ media?: { name: string; url: string }; palette?: Palette | null; fonts?: FontSet | null; characters: Character[]; src: (f: string) => string }) {
  const P = palette ?? GRAY, page = shot && pageOf(shot), cast = shot?.characters.flatMap((c) => { const who = characters.find((x) => x.id === c.characterId); const expr = who && picOf(who, c.expression, c.pose); return who ? [{ who, expr, kind: c.gesture ?? (c === shot.characters[0] ? autoGesture(expr && 'base' in expr ? expr.base : '平常') : 'none') }] : []; }).slice(0, 2) ?? [], K = shot?.layout ?? 'auto', name = layoutName(K);
  const html = useMemo(() => page && drawPage({ ...page, cast: cast.map(() => ({ name: '', expression: '' })) }, 1e9, { palette: P, fonts: { title: fonts?.title.family ?? '', body: fonts?.body.family ?? '', number: fonts?.number.family ?? '' } }), [JSON.stringify([page, cast.length, P, fonts])]);
  const say = (text: string, x: number, y: number, w: number, size: number, rows: number, o: { weight?: number; opacity?: number; font?: string } = {}) => wrap(text, size, w).slice(0, rows).map((l, i, L) => <text key={`${y}-${i}`} x={x} y={y + size * 1.35 * i} textAnchor="middle" fontSize={size} fontWeight={o.weight ?? 700} fill={P.ink} opacity={o.opacity} fontFamily={fontStack(fonts?.body)}>{i === rows - 1 && wrap(text, size, w).length > L.length ? cut(l, [...l].length - 1) : l}</text>);
  /** 還沒有實際畫面的範圍 */
  const later = ({ x, y, w, h }: Box, what: string, text: string) => <g><rect x={x} y={y} width={w} height={h} rx="16" fill="#ffffff" fillOpacity=".45" stroke={P.main} strokeWidth="6" strokeDasharray="22 16" />{say(what, x + w / 2, y + h / 2 - (text ? 60 : -20), w - 80, 56, 1)}{text && say(text, x + w / 2, y + h / 2 + 30, w - 120, 40, 4, { weight: 400, opacity: 0.8 })}</g>;
  const idea = shot?.advice?.idea ?? '', tall = K === 'animation' ? cast.filter((x) => x.who.body === 'full') : [], full = { x: 90, y: 300, w: tall.length ? beside(tall.length).w - 60 : 1740, h: 620 };
  let body: ReactNode;
  if (!shot || (K === 'auto' && !shot.summary && !shot.overlayText.length)) body = say('尚未設計畫面', 960, 560, 1600, 72, 1, { opacity: 0.6 });
  else if (page) body = <><g dangerouslySetInnerHTML={{ __html: html! }} />{K === 'text_animation' && later(MOVIE, '動畫', idea)}{K === 'image' && (media ? <image href={media.url} x={PHOTO.x} y={PHOTO.y} width={PHOTO.w} height={PHOTO.h} /> : later(PHOTO, '圖片', idea))}
    {K !== 'image' && K !== 'text_animation' && castSpots(cast.length, cast.map((x) => x.who.body === 'full')).map((q, i) => <g key={i} transform={`translate(${q.x} ${q.y}) scale(${q.s})`}><Figure c={cast[i].who} expr={cast[i].expr} src={src} w={q.w} pose={{ arm: { kind: cast[i].kind } }} /></g>)}</>;
  else if (K === 'image' && media) body = <image href={media.url} width="1920" height="1080" />;
  else body = <>{say(shot.summary || '（還沒寫主題）', full.x + full.w / 2, 170, full.w, 76, 1)}{later(full, K === 'auto' ? '還沒決定版面' : K === 'screen' ? '螢幕錄影' : K === 'image' ? '圖片' : '動畫', media?.name || idea || (K === 'animation' ? shot.overlayText.join('／') : ''))}
    {K === 'animation' && castSpots(tall.length, tall.map(() => true)).map((q, i) => <g key={tall[i].who.id} transform={`translate(${q.x} ${q.y}) scale(${q.s})`}><Figure c={tall[i].who} expr={tall[i].expr} src={src} w={q.w} /></g>)}
    {K === 'animation' && cast.filter((x) => !tall.includes(x)).map(({ who, expr, kind }, i) => <g key={who.id} transform={`translate(${1700 - i * 330} ${1080 - 122 * 1.9}) scale(1.9)`}><Figure c={who} expr={expr} src={src} pose={{ arm: { kind } }} /></g>)}</>;
  return <svg className="fr" viewBox="0 0 1920 1080" role="img" aria-label={shot ? `${name}：${[shot.summary, ...shot.overlayText].filter(Boolean).join('，')}` : '尚未設計畫面'}><rect width="1920" height="1080" fill={P.paper} />{body}{shot && !isPage(shot) && K !== 'auto' && !(K === 'image' && media) && <text x="42" y="1040" fontSize="44" fill={P.ink} opacity=".65">示意</text>}</svg>;
}

/** 選風格時的樣張 */
export function StyleSample({ palette: P, character, src }: { palette: Palette; character?: Character; src: (f: string) => string }) {
  return <svg className="fr" viewBox="0 0 640 360" role="img" aria-label="風格樣張">
    <rect width="640" height="360" fill={P.paper} /><rect y="252" width="640" height="108" fill={P.light} />
    <circle cx="86" cy="92" r="40" fill={P.accent} /><path d="M136 118L300 186" stroke={P.main} strokeWidth="8" strokeLinecap="round" strokeDasharray="22 14" />
    {[70, 110, 160].map((h, i) => <rect key={i} x={320 + i * 44} y={252 - h} width="32" height={h} fill={[P.light, P.main, P.deep][i]} stroke={P.deep} strokeWidth="2" />)}
    <text x="28" y="318" fontSize="34" fontWeight="700" fill={P.ink}>標題文字</text><circle cx="214" cy="306" r="13" fill={P.good} /><circle cx="250" cy="306" r="13" fill={P.bad} />
    {character && <g transform="translate(552 232) scale(1.05)"><Figure c={character} src={src} /></g>}
  </svg>;
}

/** 量測文字寬度，判斷這台電腦有沒有某個字體 */
const known = new Map<string, boolean>();
export function fontAvailable(family: string) {
  if (!known.has(family)) {
    const c = document.createElement('canvas').getContext('2d')!, w = (f: string) => { c.font = `72px ${f}`; return c.measureText('mmWil10永').width; };
    known.set(family, ['serif', 'monospace'].some((b) => w(`"${family}",${b}`) !== w(b)));
  }
  return known.get(family)!;
}
