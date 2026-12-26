// 角色圖片的上傳：量出人物範圍、縮小過大的圖、取出眨眼與嘴型
import { useEffect, useState } from 'react';
import { fitOf, patchOf, patchProblem } from '../shared/patch.ts';
import type { Fit, Move, Moves } from '../shared/types.ts';
import { MOVES } from '../stage/figure.js';
import { api, libFile, useApp } from './api.ts';
import { pickFile } from './ui.tsx';

/** 瀏覽器不允許直接寫入剪貼簿時的備用做法。暫時的文字框要放在對話框裡面，才選取得到 */
function copyOld(text: string, at: HTMLElement): boolean {
  const x = document.createElement('textarea'); x.value = text; x.readOnly = true; x.style.cssText = 'position:fixed;top:0;left:0;opacity:0'; (at.closest('dialog') ?? document.body).append(x);
  try { x.select(); return document.execCommand('copy'); } finally { x.remove(); at.focus(); }
}
/** 複製文字，按下後短暫顯示「已複製」 */
export function CopyButton({ text, label, children = '複製提示詞', disabled }: { text: string; label?: string; children?: string; disabled?: boolean }) {
  const { attempt } = useApp(), [done, setDone] = useState(false);
  useEffect(() => { if (!done) return; const t = setTimeout(() => setDone(false), 2000); return () => clearTimeout(t); }, [done]);
  return <button type="button" className="btn sm" aria-label={label} disabled={disabled} onClick={(e) => { const at = e.currentTarget; return attempt(async () => { await navigator.clipboard.writeText(text).catch(() => { if (!copyOld(text, at)) throw new Error('瀏覽器沒有允許複製，請按「看提示詞」後自行選取複製'); }); setDone(true); }); }}><span role="status">{done ? '已複製' : children}</span></button>;
}
const openImage = async (url: string) => { const i = new Image(); i.src = url; await i.decode().catch(() => { throw new Error('這個檔案不是可以讀取的圖片'); }); if (!i.naturalWidth) throw new Error('這張圖沒有標明大小，請改用 PNG 或 WebP'); return i; };
/** 量出人物在圖片裡實際佔的範圍，全身人物依它決定大小與腳的位置 */
export async function measureFit(url: string) {
  const i = await openImage(url), full: [number, number] = [i.naturalWidth, i.naturalHeight], k = Math.min(1, 800 / Math.max(...full)), w = Math.max(1, Math.round(full[0] * k)), h = Math.max(1, Math.round(full[1] * k)), cv = document.createElement('canvas'); cv.width = w; cv.height = h;
  const g = cv.getContext('2d', { willReadFrequently: true })!; g.drawImage(i, 0, 0, w, h); return fitOf(g.getImageData(0, 0, w, h).data, w, h, full);
}
/** 上傳人物的圖。太大的先縮小（不失真存檔），輸出才不會變慢 */
export async function uploadPic(f: File): Promise<{ image: string; fit?: Fit; solid: boolean }> {
  const url = URL.createObjectURL(f);
  try {
    let data: Blob = f, name = f.name; const i = await openImage(url).catch((e) => { if (/\.svg$/i.test(f.name)) return null; throw e; }), k = i ? 1600 / Math.max(i.naturalWidth, i.naturalHeight) : 1;
    if (i && k < 1) { const cv = document.createElement('canvas'); cv.width = Math.round(i.naturalWidth * k); cv.height = Math.round(i.naturalHeight * k); const g = cv.getContext('2d')!; g.imageSmoothingQuality = 'high'; g.drawImage(i, 0, 0, cv.width, cv.height); const b = await new Promise<Blob | null>((ok) => cv.toBlob(ok, 'image/webp', 1)); if (b) { data = b; name = 'pose.webp'; } }
    const { file } = await api<{ file: string }>('POST', `upload/image?name=${encodeURIComponent(name)}`, data), m = i && (await measureFit(libFile(file))); if (i && !m) throw new Error('這張圖是全透明的，沒有人物');
    return { image: file, ...(m && { fit: m.fit }), solid: !!m?.solid };
  } finally { URL.revokeObjectURL(url); }
}
/** 選一張閉眼或張嘴的圖，只取出和原圖不同的部分並上傳 */
async function uploadMove(image: string, picked: File): Promise<string> {
  const url = URL.createObjectURL(picked);
  try {
    const [a, b] = [await openImage(libFile(image)), await openImage(url)]; if (Math.abs((a.naturalWidth / a.naturalHeight) * (b.naturalHeight / b.naturalWidth) - 1) > 0.01) throw new Error('長寬比例和原本的圖不同。請從原圖修改，不要裁切');
    const k = Math.min(1, 1600 / Math.max(a.naturalWidth, a.naturalHeight)), w = Math.round(a.naturalWidth * k), h = Math.round(a.naturalHeight * k), cv = document.createElement('canvas'); cv.width = w; cv.height = h;
    const g = cv.getContext('2d', { willReadFrequently: true })!; g.imageSmoothingQuality = 'high'; const read = (i: HTMLImageElement) => { g.clearRect(0, 0, w, h); g.drawImage(i, 0, 0, w, h); return g.getImageData(0, 0, w, h).data; };
    const p = patchOf(read(a), read(b), w, h), bad = patchProblem(p.share); if (bad) throw new Error(bad);
    g.putImageData(new ImageData(p.data, w, h), 0, 0);
    const blob = await new Promise<Blob | null>((ok) => cv.toBlob(ok, 'image/webp', 0.92)); if (!blob) throw new Error('圖片處理失敗，請再試一次');
    return (await api<{ file: string }>('POST', 'upload/image?name=move.webp', blob)).file;
  } finally { URL.revokeObjectURL(url); }
}
/** 用圖片的表情：補上閉眼與嘴型的圖 */
export function MoveSlots({ image, moves = {}, name, onChange, prompt }: { image: string; moves?: Moves; name: string; onChange(m?: Moves): void; /** 有提供時，每一種旁邊多一個複製提示詞的按鈕 */ prompt?: (k: Move) => string }) {
  const { attempt } = useApp(), n = Object.keys(MOVES).filter((k) => moves[k as Move]).length, put = (k: Move, file?: string) => { const { [k]: _, ...rest } = moves, next = file ? { ...rest, [k]: file } : rest; onChange(Object.keys(next).length ? next : undefined); };
  return <details className="more"><summary className="small">眨眼與嘴型{n > 0 && `（${n}）`}</summary><div className="stack sm">{(Object.entries(MOVES) as [Move, string][]).map(([k, t]) => <div key={k} className="row between small"><span>{t}</span><span className="row">{prompt && <CopyButton text={prompt(k)} label={`${name}：複製${t}的提示詞`} />}
    <button type="button" className="btn sm" aria-label={`${name}：${moves[k] ? '更換' : '加上'}${t}的圖`} onClick={async () => { const [f] = await pickFile('.png,.webp,.jpg,.jpeg'); if (f) await attempt(async () => put(k, await uploadMove(image, f))); }}>{moves[k] ? '更換' : '加上'}</button>
    {moves[k] && <button type="button" className="btn sm ghost" aria-label={`${name}：移除${t}的圖`} onClick={() => put(k)}>移除</button>}</span></div>)}</div></details>;
}
