// 角色與分鏡示意圖。示意圖只表達主體、方向與文字，正式動畫在下一階段由 AI 撰寫
import type { ReactNode } from 'react';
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
/** 只看第一個子句的方位；後面的子句多半在描述別的東西。看不出方位時回傳 null */
function place(text: string): [number, number] | null {
  const t = text.split(/[，；。,;、]/)[0].replace(/左右|上下|從左到右|由左至右/g, ''), x = /左/.test(t) ? 130 : /右/.test(t) ? 510 : /中央|中間|正中|畫面中/.test(t) ? 320 : 0, y = /上方|上角|頂/.test(t) ? 135 : /下方|下角|底部/.test(t) ? 270 : 0;
  return x || y ? [x || 320, y || 200] : null;
}
const cut = (s: string, n: number) => ([...s].length > n ? `${[...s].slice(0, n - 1).join('')}…` : s);
export const fontStack = (f?: { family: string } | null) => `'${f?.family ?? 'Noto Sans TC'}','Noto Sans TC','Microsoft JhengHei',sans-serif`;

export function ShotFrame({ shot, palette, fonts, characters, src }: { shot: Shot | null; palette?: Palette | null; fonts?: FontSet | null; characters: Character[]; src: (f: string) => string }) {
  const P = palette ?? GRAY;
  let body: ReactNode = <text x="320" y="188" textAnchor="middle" fontSize="24" fill={P.ink} opacity=".6">尚未設計畫面</text>, label = '尚未設計畫面';
  if (shot && (shot.motion.subject || shot.summary || shot.overlayText.length)) {
    const cast = shot.characters.flatMap((c) => { const who = characters.find((x) => x.id === c.characterId); return who ? [{ who, expr: who.expressions.find((e) => e.name === c.expression) }] : []; }).slice(0, 2);
    const max = cast.length ? 400 : 510, fit = (v: [number, number]): [number, number] => [Math.min(v[0], max), v[1]], from = place(shot.motion.from), to = place(shot.motion.to), a = fit(from ?? [320, 200]), b = fit(to ?? from ?? [320, 200]);
    const name = cut(shot.motion.subject || '主體', 8), w = [...name].length * 22 + 28, d = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1, ux = (b[0] - a[0]) / d, uy = (b[1] - a[1]) / d, stop = Math.min(w / 2 / Math.max(Math.abs(ux), 0.01), 24 / Math.max(Math.abs(uy), 0.01)) + 8;
    const end = [b[0] - ux * stop, b[1] - uy * stop];
    label = `示意：${shot.motion.subject}，從${shot.motion.from}到${shot.motion.to}`;
    body = <>
      {shot.visualType === 'screen_recording' && <g fill="none" stroke={P.main} strokeWidth="3"><rect x="24" y="84" width="592" height="252" rx="8" fill="#fff" /><path d="M24 108H616" /></g>}
      {shot.visualType === 'image' && <path d="M24 336V84H616V336ZM24 300L200 190L330 280L430 220L616 320" fill="none" stroke={P.main} strokeWidth="3" opacity=".6" />}
      {from && to && d > stop + 30 && <><circle cx={a[0]} cy={a[1]} r="12" fill="none" stroke={P.deep} strokeWidth="3" strokeDasharray="5 5" /><path d={`M${a[0] + ux * 18} ${a[1] + uy * 18}L${end[0]} ${end[1]}`} stroke={P.deep} strokeWidth="4" /><path d="M0 0L-14 -8V8Z" fill={P.deep} transform={`translate(${end[0]} ${end[1]}) rotate(${(Math.atan2(uy, ux) * 180) / Math.PI})`} /></>}
      <rect x={b[0] - w / 2} y={b[1] - 24} width={w} height="48" rx="8" fill={P.deep} /><text x={b[0]} y={b[1] + 8} textAnchor="middle" fontSize="22" fontWeight="700" fill="#fff" fontFamily={fontStack(fonts?.body)}>{name}</text>
      {cast.map(({ who, expr }, i) => <g key={who.id} transform={`translate(${566 - i * 120} ${274}) scale(.72)`}><Figure c={who} expr={expr} src={src} /></g>)}
      {shot.overlayText.slice(0, 2).map((t, i) => <text key={i} x="28" y={i ? 72 : 46} fontSize={i ? 18 : 30} fontWeight="700" fill={P.ink} fontFamily={fontStack(/^[\d.,% ]+/.test(t) ? fonts?.number : fonts?.title)}>{cut(t, i ? 26 : 18)}</text>)}
    </>;
  }
  return <svg className="fr" viewBox="0 0 640 360" role="img" aria-label={label}><rect width="640" height="360" fill={P.paper} />{body}{shot && <text x="14" y="348" fontSize="17" fill={P.ink} opacity=".65">示意</text>}</svg>;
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
