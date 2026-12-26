// 用 ChatGPT 製作角色圖片：依參數組出提示詞，使用者複製去產生圖片，再把圖放回對應的位置
import { useState } from 'react';
import { type Action, ACTIONS, ART, ART_BUILDS, ART_KINDS, artProblem, basePrompt, cutPrompt, facePrompt, movePrompt, posePrompt } from '../shared/artprompt.ts';
import type { Art, Character, Moves } from '../shared/types.ts';
import { libFile, useApp } from './api.ts';
import { Portrait } from './figure.tsx';
import { CopyButton, MoveSlots, uploadPic } from './pics.tsx';
import { pickFile } from './ui.tsx';

interface Item { key: string; title: string; hint: string; prompt: string; pic?: { image?: string; moves?: Moves }; /** 記錄沒有去背時用的名稱 */ flat: string; put(x: { image: string; moves?: Moves }): void; moves(m?: Moves): void }

export function ArtPanel({ c, edit, flat, mark }: { c: Character; edit(f: (c: Character) => Character): void; flat: string[]; mark(name: string, solid: boolean): void }) {
  const { attempt } = useApp(), P = c.poses ?? [], art = c.art ?? ART, set = (v: Partial<Art>) => edit((x) => ({ ...x, art: { ...ART, ...x.art, ...v } }));
  const [open, setOpen] = useState(false), [pick, setPick] = useState<string[]>(() => (P.length ? [] : ACTIONS.slice(0, 4).map((x) => x.name))), [faces, setFaces] = useState<string[]>([]), [own, setOwn] = useState<Action[]>([]), [draft, setDraft] = useState({ name: '', use: '' });
  const flip = (L: string[], v: string) => (L.includes(v) ? L.filter((x) => x !== v) : [...L, v]), bad = artProblem(c), first = c.expressions[0], full = c.body === 'full';
  // 角色已經有的姿勢也列出來，之後想重做時可以再複製提示詞
  const all: Action[] = [...ACTIONS, ...own, ...P.filter((x) => ![...ACTIONS, ...own].some((y) => y.name === x.name)).map((x) => ({ name: x.name, use: x.use, how: x.name }))].filter((x) => x.name.trim());
  const has = (n: string) => P.some((x) => x.name === n), name = draft.name.trim(), taken = all.some((x) => x.name === name);
  const add = () => { if (!name || taken) return; setOwn([...own, { name, use: draft.use.trim(), how: name }]); setPick([...pick, name]); setDraft({ name: '', use: '' }); };
  /** 半身角色還沒有圖的表情先用基本圖，才不會變回內建造型；放入各自的圖後就換掉 */
  const same = (x: Character, i: number) => i === 0 || (x.body !== 'full' && (!x.expressions[i].image || x.expressions[i].image === x.expressions[0].image));
  const face = (n: string) => c.expressions.find((e) => e.name === n && e.image && e.image !== first.image);
  const items: Item[] = [
    { key: 'base', title: '基本圖', hint: `決定角色的樣子，請先做這一張，滿意後再做其他的。會放在「${first.name}」表情。`, prompt: basePrompt(c, art), pic: first, flat: first.name,
      put: (v) => edit((x) => ({ ...x, expressions: x.expressions.map((e, i) => (same(x, i) ? { name: e.name, base: e.base, ...v } : e)) })), moves: (moves) => edit((x) => ({ ...x, expressions: x.expressions.map((e, i) => (i === 0 || (!!e.image && e.image === x.expressions[0].image) ? { ...e, moves } : e)) })) },
    ...c.expressions.slice(1).filter((e) => e.name.trim() && (faces.includes(e.name) || face(e.name))).map((e): Item => ({ key: `e-${e.name}`, title: `表情：${e.name}`, hint: '', prompt: facePrompt(c, art, e.name), pic: face(e.name), flat: e.name,
      put: (v) => edit((x) => ({ ...x, expressions: x.expressions.map((y) => (y.name === e.name ? { name: y.name, base: y.base, ...v } : y)) })), moves: (moves) => edit((x) => ({ ...x, expressions: x.expressions.map((y) => (y.name === e.name ? { ...y, moves } : y)) })) })),
    ...all.filter((a) => pick.includes(a.name) || has(a.name)).map((a): Item => ({ key: `p-${a.name}`, title: `姿勢：${a.name}`, hint: '', prompt: posePrompt(c, art, a), pic: P.find((x) => x.name === a.name), flat: a.name,
      put: (v) => edit((x) => { const L = x.poses ?? []; return { ...x, poses: L.some((y) => y.name === a.name) ? L.map((y) => (y.name === a.name ? { name: y.name, use: y.use, ...v } : y)) : [...L, { name: a.name, use: a.use, ...v }] }; }), moves: (moves) => edit((x) => ({ ...x, poses: x.poses?.map((y) => (y.name === a.name ? { ...y, moves } : y)) })) })),
  ];
  const done = items.filter((x) => x.pic?.image).length;
  const place = async (x: Item) => { const [f] = await pickFile('.png,.webp,.jpg,.jpeg'); if (f) await attempt(async () => { const { solid, ...v } = await uploadPic(f); x.put(v); mark(x.flat, solid); if (!c.art) set({}); }); };
  return (
    <fieldset><legend>用 ChatGPT 製作角色圖片（選填）</legend>
      <div className="row between"><p className="small muted grow">選好畫風與動作，導演台會寫好提示詞。複製到 ChatGPT 產生圖片後，再把圖片放回這裡。提示詞在這台電腦上組成，不會使用 AI 連線，也不會產生費用。</p><button type="button" className="btn" aria-expanded={open} onClick={() => setOpen(!open)}>{open ? '收起' : '產生圖片提示詞'}</button></div>
      {open && <div className="stack" style={{ marginTop: 12 }}>
        <div className="cols c2">
          <fieldset><legend>畫風</legend><div className="row" style={{ gap: 20 }}>{(Object.entries(ART_KINDS) as [Art['kind'], string][]).map(([k, t]) => <label key={k} className="check"><input type="radio" name="art-kind" checked={art.kind === k} onChange={() => set({ kind: k })} />{t}</label>)}</div></fieldset>
          <fieldset><legend>身體比例</legend><div className="row" style={{ gap: 20 }}>{(Object.entries(ART_BUILDS) as [Art['build'], string][]).map(([k, t]) => <label key={k} className="check"><input type="radio" name="art-build" checked={art.build === k} onChange={() => set({ build: k })} />{t}</label>)}</div></fieldset>
        </div>
        <p className="small muted">目前是{full ? '全身' : '半身'}，可以在上方的「人物大小」更改。</p>
        <fieldset><legend>需要的動作</legend><div className="row" style={{ gap: '4px 18px', flexWrap: 'wrap' }}>{all.map((a) => <label key={a.name} className="check" title={a.use}><input type="checkbox" checked={pick.includes(a.name) || has(a.name)} disabled={has(a.name)} onChange={() => setPick(flip(pick, a.name))} />{a.name}</label>)}</div>
          <div className="row art-own"><input type="text" aria-label="其他動作" placeholder="其他動作，例：拿放大鏡看文件" maxLength={40} value={draft.name} onChange={(e) => setDraft({ ...draft, name: e.target.value })} onKeyDown={(e) => { if (e.key === 'Enter' && !e.nativeEvent.isComposing) { e.preventDefault(); add(); } }} /><input type="text" aria-label="其他動作的適用時機" placeholder="適用時機，例：檢查細節時用" maxLength={200} value={draft.use} onChange={(e) => setDraft({ ...draft, use: e.target.value })} onKeyDown={(e) => { if (e.key === 'Enter' && !e.nativeEvent.isComposing) { e.preventDefault(); add(); } }} /><button type="button" className="btn sm" disabled={!name || taken} onClick={add}>加入動作</button></div>{name && taken && <p className="small warn">已經有「{name}」</p>}</fieldset>
        <fieldset><legend>其他表情（選填）</legend><div className="row" style={{ gap: '4px 18px', flexWrap: 'wrap' }}>{c.expressions.slice(1).filter((e) => e.name.trim()).map((e) => <label key={e.name} className="check"><input type="checkbox" checked={faces.includes(e.name) || !!face(e.name)} disabled={!!face(e.name)} onChange={() => setFaces(flip(faces, e.name))} />{e.name}</label>)}</div><p className="small muted">{full ? '沒有圖的表情不會使用。' : '沒有做圖的表情會先用基本圖。'}</p></fieldset>
        {bad ? <p className="warn small" role="status">{bad}</p> : <>
          <ol className="small art-how"><li>複製「基本圖」的提示詞，貼到 ChatGPT 產生圖片，下載後按「放入圖片」。</li><li>在同一個對話中，依序貼上其他張的提示詞。如果開了新對話，請先附上基本圖。</li><li>想讓角色眨眼、動嘴，展開該張圖的「眨眼與嘴型」，附上那張圖再貼提示詞；至少做「閉眼」與「嘴巴張開」。</li></ol>
          <p className="small muted" role="status">已放入 {done}／{items.length} 張</p>
          <ul className="art">{items.map((x) => <li key={x.key}>
            <div className="art-pic">{x.pic?.image ? <Portrait c={c} expr={{ name: x.title, base: '平常', ...x.pic }} src={libFile} /> : <span className="small muted">還沒有圖</span>}</div>
            <div className="stack sm grow"><div><b>{x.title}</b>{x.hint && <p className="small muted">{x.hint}</p>}</div>
              <div className="row"><CopyButton text={x.prompt} label={`複製「${x.title}」的提示詞`} /><button type="button" className="btn sm" aria-label={`${x.pic?.image ? '更換' : '放入'}「${x.title}」的圖片`} onClick={() => place(x)}>{x.pic?.image ? '更換圖片' : '放入圖片'}</button></div>
              {x.pic?.image && flat.includes(x.flat) && <div className="row"><p className="warn small grow" role="status">這張圖沒有去背，成片中會看到方形底色。可以把圖附到 ChatGPT，再貼上去背的提示詞。</p><CopyButton text={cutPrompt} label={`複製「${x.title}」的去背提示詞`}>複製去背提示詞</CopyButton></div>}
              <details className="more"><summary className="small">看提示詞</summary><textarea readOnly rows={8} aria-label={`「${x.title}」的提示詞`} value={x.prompt} onFocus={(e) => e.target.select()} /></details>
              {x.pic?.image && <MoveSlots image={x.pic.image} moves={x.pic.moves} name={x.title} onChange={x.moves} prompt={(k) => movePrompt(x.title.replace(/^.*：/, ''), k)} />}
            </div></li>)}</ul></>}
      </div>}
    </fieldset>
  );
}
