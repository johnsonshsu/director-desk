// 角色與分鏡預覽
import { type ReactNode, useMemo } from 'react';
import { isPage, layoutName, pageOf } from '../shared/page.ts';
import { type Box, castSpots, drawPage, MOVIE, PHOTO, wrap } from '../stage/page.js';
import type { Character, Expression, FontSet, Palette, Shot } from '../shared/types.ts';

const INK = '#2a2322';
function Face({ e }: { e: string }) {
  const brow = (l: number[], r: number[]) => <path d={`M-22 ${l[0]}L-9 ${l[1]}M9 ${r[0]}L22 ${r[1]}`} stroke={INK} strokeWidth="3" strokeLinecap="round" fill="none" />;
  const eyes = (r: number, dx = 0, dy = 0) => <><circle cx={-15 + dx} cy={-1 + dy} r={r} fill={INK} /><circle cx={15 + dx} cy={-1 + dy} r={r} fill={INK} /></>;
  const mouth = (d: string, fill = 'none') => <path d={d} fill={fill} stroke={INK} strokeWidth="3" strokeLinecap="round" strokeLinejoin="round" />;
  switch (e) {
    case '微笑': return <>{brow([-13, -15], [-15, -13])}<path d="M-20 0Q-15 -7 -10 0M10 0Q15 -7 20 0" stroke={INK} strokeWidth="3.2" strokeLinecap="round" fill="none" />{mouth('M-12 13Q0 26 12 13Z', '#fff')}</>;
    case '驚訝': return <>{brow([-19, -21], [-21, -19])}{eyes(5.4)}<ellipse cx="0" cy="19" rx="6" ry="8" fill={INK} /></>;
    case '思考': return <>{brow([-13, -17], [-19, -16])}{eyes(4, 4, -4)}{mouth('M-4 18Q3 14 10 17')}</>;
    case '嚴肅': return <>{brow([-15, -10], [-10, -15])}{eyes(3.6)}{mouth('M-9 18L9 18')}</>;
    default: return <>{brow([-13, -14], [-14, -13])}{eyes(4)}{mouth('M-8 16Q0 20 8 16')}</>;
  }
}
/** 有匯入圖片就用圖片，否則用內建的向量角色 */
export function Figure({ c, expr, src }: { c: Character; expr?: Expression; src: (f: string) => string }) {
  const e = expr ?? c.expressions[0], k = c.look;
  if (e?.image) return <image href={src(e.image)} x="-88" y="-68" width="176" height="190" preserveAspectRatio="xMidYMax meet" />;
  return <>
    {k.long && <path d="M-42 -6C-46 -58 46 -58 42 -6L44 40Q0 52 -44 40Z" fill={k.hair} />}
    <path d="M-70 122C-70 70 -40 58 0 58C40 58 70 70 70 122Z" fill={k.coat} /><path d="M-17 58L0 84L17 58L12 46H-12Z" fill={k.shirt} />
    <rect x="-11" y="30" width="22" height="26" rx="9" fill={k.skin} /><ellipse cx="0" cy="0" rx="37" ry="41" fill={k.skin} />
    <path d={k.long ? 'M-39 -8C-38 -52 38 -52 39 -8C24 -14 12 -26 4 -32C-6 -20 -22 -12 -39 -8Z' : 'M-40 -6C-46 -52 -8 -58 6 -50C34 -54 44 -28 39 -6C34 -18 28 -24 20 -27C4 -18 -20 -20 -30 -25C-36 -18 -38 -12 -40 -6Z'} fill={k.hair} />
    <g transform="translate(0 4)"><Face e={e?.base ?? '平常'} /></g>
  </>;
}
export const Portrait = ({ c, expr, src }: { c: Character; expr: Expression; src: (f: string) => string }) => <svg className="pic" viewBox="-90 -70 180 190" role="img" aria-label={`${c.name}：${expr.name}`}><Figure c={c} expr={expr} src={src} /></svg>;

const GRAY: Palette = { main: '#7d8790', light: '#dfe3e6', deep: '#39424a', paper: '#eceeef', accent: '#b9c0c6', ink: '#1b2530', good: '#4b7a5c', bad: '#9a4c40' };
const cut = (s: string, n: number) => ([...s].length > n ? `${[...s].slice(0, n - 1).join('')}…` : s);
export const fontStack = (f?: { family: string } | null) => `'${f?.family ?? 'Noto Sans TC'}','Noto Sans TC','Microsoft JhengHei',sans-serif`;

export type FrameShot = Pick<Shot, 'layout' | 'chart' | 'summary' | 'overlayText' | 'characters' | 'advice'>;
/** 分鏡的預覽。列表、表格、圖表等版面和成片使用同一份排版程式，看到的就是成片；動畫、圖片與錄影是示意 */
export function ShotFrame({ shot, media, palette, fonts, characters, src }: { shot: FrameShot | null; /** 已選好的圖片或錄影 */ media?: { name: string; url: string }; palette?: Palette | null; fonts?: FontSet | null; characters: Character[]; src: (f: string) => string }) {
  const P = palette ?? GRAY, page = shot && pageOf(shot), cast = shot?.characters.flatMap((c) => { const who = characters.find((x) => x.id === c.characterId); return who ? [{ who, expr: who.expressions.find((e) => e.name === c.expression) }] : []; }).slice(0, 2) ?? [], K = shot?.layout ?? 'auto', name = layoutName(K);
  const html = useMemo(() => page && drawPage({ ...page, cast: cast.map(() => ({ name: '', expression: '' })) }, 1e9, { palette: P, fonts: { title: fonts?.title.family ?? '', body: fonts?.body.family ?? '', number: fonts?.number.family ?? '' } }), [JSON.stringify([page, cast.length, P, fonts])]);
  const say = (text: string, x: number, y: number, w: number, size: number, rows: number, o: { weight?: number; opacity?: number; font?: string } = {}) => wrap(text, size, w).slice(0, rows).map((l, i, L) => <text key={`${y}-${i}`} x={x} y={y + size * 1.35 * i} textAnchor="middle" fontSize={size} fontWeight={o.weight ?? 700} fill={P.ink} opacity={o.opacity} fontFamily={fontStack(fonts?.body)}>{i === rows - 1 && wrap(text, size, w).length > L.length ? cut(l, [...l].length - 1) : l}</text>);
  /** 還沒有實際畫面的範圍 */
  const later = ({ x, y, w, h }: Box, what: string, text: string) => <g><rect x={x} y={y} width={w} height={h} rx="16" fill="#ffffff" fillOpacity=".45" stroke={P.main} strokeWidth="6" strokeDasharray="22 16" />{say(what, x + w / 2, y + h / 2 - (text ? 60 : -20), w - 80, 56, 1)}{text && say(text, x + w / 2, y + h / 2 + 30, w - 120, 40, 4, { weight: 400, opacity: 0.8 })}</g>;
  const idea = shot?.advice?.idea ?? '', full = { x: 90, y: 300, w: 1740, h: 620 };
  let body: ReactNode;
  if (!shot || (K === 'auto' && !shot.summary && !shot.overlayText.length)) body = say('尚未設計畫面', 960, 560, 1600, 72, 1, { opacity: 0.6 });
  else if (page) body = <><g dangerouslySetInnerHTML={{ __html: html! }} />{K === 'text_animation' && later(MOVIE, '動畫', idea)}{K === 'image' && (media ? <image href={media.url} x={PHOTO.x} y={PHOTO.y} width={PHOTO.w} height={PHOTO.h} /> : later(PHOTO, '圖片', idea))}
    {K !== 'image' && K !== 'text_animation' && castSpots(cast.length).map((q, i) => <g key={i} transform={`translate(${q.x} ${q.y}) scale(${q.s})`}><Figure c={cast[i].who} expr={cast[i].expr} src={src} /></g>)}</>;
  else if (K === 'image' && media) body = <image href={media.url} width="1920" height="1080" />;
  else body = <>{say(shot.summary || '（還沒寫主題）', 960, 170, 1700, 76, 1)}{later(full, K === 'auto' ? '還沒決定版面' : K === 'screen' ? '螢幕錄影' : K === 'image' ? '圖片' : '動畫', media?.name || idea || (K === 'animation' ? shot.overlayText.join('／') : ''))}
    {K === 'animation' && cast.map(({ who, expr }, i) => <g key={who.id} transform={`translate(${1700 - i * 330} ${1080 - 122 * 1.9}) scale(1.9)`}><Figure c={who} expr={expr} src={src} /></g>)}</>;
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
