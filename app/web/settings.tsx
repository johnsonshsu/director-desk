import { useEffect, useState } from 'react';
import { fitOf, patchOf, patchProblem } from '../shared/patch.ts';
import { bodyProblem, castProblem, castVoice, GENDERS, voiceClash, type VoiceInfo, voiceName, voicesOf } from '../shared/voices.ts';
import { effortName, effortOf } from '../shared/rules.ts';
import type { AiChoice, AiTask, AppState, AudioItem, CastPose, Character, Fit, Font, Gender, Glasses, HairStyle, LibraryKind, Look, Move, Moves, Palette, ProviderId, Style, Wear } from '../shared/types.ts';
import { fullLook, GLASSES, HAIRS, MOVES, WEARS } from '../stage/figure.js';
import { api, libFile, useApp, when } from './api.ts';
import { fontAvailable, fontStack, Portrait, StyleSample } from './figure.tsx';
import { STATE_NAMES } from './main.tsx';
import { ModelsPage, ModelsRoot } from './models.tsx';
import { AutoText, Dialog, Empty, Field, Head, newId, pickFile } from './ui.tsx';
import { VoicePage, VoiceSelect } from './voice.tsx';

const PAGES: [string, string, (x: { rest: string[] }) => React.ReactNode][] = [['general', '一般', General], ['characters', '角色', Characters], ['styles', '影片風格', Styles], ['fonts', '字體', Fonts], ['audio', '音效與音樂', Audio], ['voice', '人聲來源', VoicePage], ['models', '模型管理', ModelsPage], ['ai', 'AI 連線', AiPage], ['about', '關於與授權', About]];
const COLORS: [keyof Palette, string][] = [['main', '主色'], ['light', '亮色'], ['deep', '深色'], ['paper', '底色'], ['accent', '強調'], ['ink', '文字'], ['good', '成功'], ['bad', '警告']];
const BASES = ['平常', '微笑', '驚訝', '思考', '嚴肅'];

export function SettingsPage({ page, rest }: { page: string; rest: string[] }) {
  const View = (PAGES.find(([k]) => k === page) ?? PAGES[0])[2];
  return (
    <div className="shell">
      <aside className="side"><div className="pname"><strong>設定</strong><div className="small muted">所有專案共用</div></div>
        <nav aria-label="設定選單">{PAGES.map(([k, t]) => <a key={k} href={`#/settings/${k}`} aria-current={k === page ? 'page' : undefined}><span className="mk" aria-hidden="true">·</span>{t}</a>)}</nav>
      </aside>
      <main id="main" tabIndex={-1}><View rest={rest} /></main>
    </div>
  );
}

function useLibrary() {
  const { state, setState, attempt, toast } = useApp();
  return {
    library: state.library, toast, attempt,
    put: (kind: LibraryKind, item: object, done = '已儲存') => attempt(async () => { setState(await api<AppState>('PUT', `library/${kind}`, item)); if (done) toast(done); return true; }),
    remove: (kind: LibraryKind, id: string) => attempt(async () => { setState(await api<AppState>('DELETE', `library/${kind}/${encodeURIComponent(id)}`)); toast('已移除'); return true; }),
  };
}
function RemoveButton({ kind, id, name }: { kind: LibraryKind; id: string; name: string }) {
  const { remove } = useLibrary(), [ask, setAsk] = useState(false);
  return <><button type="button" className="btn sm ghost" onClick={() => setAsk(true)}>移除</button>{ask && <Dialog title={`移除「${name}」？`} submit="移除" danger onClose={() => setAsk(false)} onSubmit={async () => (await remove(kind, id)) ?? false}><p>已經選用它的專案保有自己的一份，不受影響。</p></Dialog>}</>;
}

function General() {
  const { state, setState, attempt, toast } = useApp(), [root, setRoot] = useState(state.settings.projectsRoot);
  const save = (patch: object) => attempt(async () => { setState(await api('PATCH', 'settings', patch)); toast('已儲存'); });
  return <>
    <Head title="一般" />
    <div className="stack lg" style={{ maxWidth: 760 }}>
      <form className="panel stack" onSubmit={(e) => { e.preventDefault(); void save({ projectsRoot: root }); }}>
        <Field label="專案預設資料夾" hint="新專案都建立在這裡，每個專案一個資料夾；首頁也只列出這裡的專案。資料夾裡的其他檔案不會列出，也不會更動。更換後，原位置的專案不會搬移，也不會刪除；要在新位置繼續使用，請自行把專案資料夾搬過去。"><input type="text" value={root} onChange={(e) => setRoot(e.target.value)} /></Field>
        {state.rootWarning && <div className="note small">{state.rootWarning}</div>}
        <button className="btn" style={{ justifySelf: 'start' }} disabled={root.trim() === state.settings.projectsRoot}>更換位置</button>
      </form>
      <ModelsRoot />
      <section className="panel"><Field label="求證人名稱" hint="你按下「已求證」時，會和日期一起記錄在專案裡。"><AutoText value={state.settings.reviewer} maxLength={40} placeholder="例：你的名字" save={(reviewer) => void save({ reviewer })} /></Field></section>
      <p className="small muted wrap">設定資料存放在：{state.dataDir}<br />版本 {state.version}</p>
    </div>
  </>;
}

/* ---------- 角色 ---------- */
function Characters() {
  const { state } = useApp(), { library, put } = useLibrary(), [edit, setEdit] = useState<Character | null>(null), voices = voicesOf(state.models.speakers, state.cloud.voices);
  const blank = (): Character => ({ ...structuredClone(library.characters[0]), id: newId(), name: '', role: '', desc: '', forbid: '', gender: undefined, voice: undefined, expressions: BASES.map((name) => ({ name, base: name })) });
  return <>
    <Head title="角色" desc="每個角色要先指定性別與聲音來源，出場的分鏡就用這個聲音唸旁白。同一個角色可以有多種表情。專案選用後會複製一份，日後修改這裡不影響舊專案。"><button className="btn pri" onClick={() => setEdit(blank())}>新增角色</button></Head>
    <div className="stack lg">{library.characters.map((c) => (
      <section className="panel stack" key={c.id}>
        <div className="row between"><div className="grow"><h2>{c.name}<span className="muted">　{c.role}</span></h2><p className="small muted">{c.desc}</p></div><div className="row"><button className="btn sm" onClick={() => setEdit(structuredClone(c))}>修改角色</button><RemoveButton kind="characters" id={c.id} name={c.name} /></div></div>
        <div className="exp">{c.expressions.filter((e) => e.image || c.body !== 'full').map((e) => <figure key={e.name}><Portrait c={c} expr={e} src={libFile} /><figcaption className="small" style={{ textAlign: 'center', paddingTop: 4 }}>{e.name}</figcaption></figure>)}{c.poses?.map((e) => <figure key={`p-${e.name}`}><Portrait c={c} expr={e} src={libFile} /><figcaption className="small" style={{ textAlign: 'center', paddingTop: 4 }}>姿勢：{e.name}</figcaption></figure>)}</div>
        <CastVoice c={c} voices={voices} /><p className="small muted">禁止事項：{c.forbid || '無'}</p>
      </section>))}</div>
    {edit && <CharacterDialog value={edit} onClose={() => setEdit(null)} save={(c) => put('characters', c)} />}
  </>;
}
/** 角色的性別與聲音；還沒指定或不相符時說明原因 */
export function CastVoice({ c, voices }: { c: Character; voices: VoiceInfo[] }) {
  const bad = castProblem(c, voices);
  return <span className="small">{c.gender ? GENDERS[c.gender] : '性別未指定'}・聲音：{c.voice ? voiceName(c.voice, voices) : '未指定'}{bad && <span className="warn">　{bad}</span>}</span>;
}
/** 新增角色時，選了性別就先換成相稱的造型；自己改過造型後不再更換 */
const TYPICAL: Record<'male' | 'female', Partial<Look>> = { male: { style: 'short', long: false, wear: 'suit', glasses: undefined, lash: false }, female: { style: 'bob', long: true, wear: 'cardigan', glasses: undefined, lash: true } };
const options = (all: Record<string, string>) => Object.entries(all).map(([v, t]) => <option key={v} value={v}>{t}</option>);
const openImage = async (url: string) => { const i = new Image(); i.src = url; await i.decode().catch(() => { throw new Error('這個檔案不是可以讀取的圖片'); }); if (!i.naturalWidth) throw new Error('這張圖沒有標明大小，請改用 PNG 或 WebP'); return i; };
/** 量出人物在圖片裡實際佔的範圍，全身人物依它決定大小與腳的位置 */
async function measureFit(url: string) {
  const i = await openImage(url), full: [number, number] = [i.naturalWidth, i.naturalHeight], k = Math.min(1, 800 / Math.max(...full)), w = Math.max(1, Math.round(full[0] * k)), h = Math.max(1, Math.round(full[1] * k)), cv = document.createElement('canvas'); cv.width = w; cv.height = h;
  const g = cv.getContext('2d', { willReadFrequently: true })!; g.drawImage(i, 0, 0, w, h); return fitOf(g.getImageData(0, 0, w, h).data, w, h, full);
}
/** 上傳人物的圖。太大的先縮小（不失真存檔），輸出才不會變慢 */
async function uploadPic(f: File): Promise<{ image: string; fit?: Fit; solid: boolean }> {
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
function MoveSlots({ image, moves = {}, name, onChange }: { image: string; moves?: Moves; name: string; onChange(m?: Moves): void }) {
  const { attempt } = useApp(), n = Object.keys(MOVES).filter((k) => moves[k as Move]).length, put = (k: Move, file?: string) => { const { [k]: _, ...rest } = moves, next = file ? { ...rest, [k]: file } : rest; onChange(Object.keys(next).length ? next : undefined); };
  return <details className="more"><summary className="small">眨眼與嘴型{n > 0 && `（${n}）`}</summary><div className="stack sm">{(Object.entries(MOVES) as [Move, string][]).map(([k, t]) => <div key={k} className="row between small"><span>{t}</span><span className="row">
    <button type="button" className="btn sm" aria-label={`${name}：${moves[k] ? '更換' : '加上'}${t}的圖`} onClick={async () => { const [f] = await pickFile('.png,.webp,.jpg,.jpeg'); if (f) await attempt(async () => put(k, await uploadMove(image, f))); }}>{moves[k] ? '更換' : '加上'}</button>
    {moves[k] && <button type="button" className="btn sm ghost" aria-label={`${name}：移除${t}的圖`} onClick={() => put(k)}>移除</button>}</span></div>)}</div></details>;
}
function CharacterDialog({ value, save, onClose }: { value: Character; save(c: Character): Promise<unknown>; onClose(): void }) {
  const { state, attempt } = useApp(), [c, setC] = useState(value), [bad, setBad] = useState(''), [flat, setFlat] = useState<string[]>([]), [styled, setStyled] = useState(!!value.name), voices = voicesOf(state.models.speakers, state.cloud.voices), [play, setPlay] = useState(''), [note, setNote] = useState(() => (value.voice ? voiceClash(value, value.voice, voices) : ''));
  /** 還沒有聲音，或換性別後聲音不相符時，自動選用相符的預設聲音 */
  const pickGender = (gender: Gender) => { const clash = voiceClash({ name: c.name.trim() || '這個角色', gender }, c.voice, voices); const next = clash || !c.voice ? castVoice(gender) : c.voice; setC({ ...c, gender, voice: next, ...(!styled && gender !== 'any' && { look: { ...c.look, ...TYPICAL[gender] } }) }); setNote(clash && `${clash}，已改用「${voiceName(next!, voices)}」`); setBad(''); };
  const set = (v: Partial<Character>) => setC({ ...c, ...v }), k = fullLook(c.look), look = (v: Partial<Look>) => { setStyled(true); set({ look: { ...k, ...v } }); }, expr = (i: number, v: object) => set({ expressions: c.expressions.map((e, k) => (k === i ? { ...e, ...v } : e)) });
  const P = c.poses ?? [], full = c.body === 'full', poses = (L: CastPose[]) => { set({ poses: L.length ? L : undefined }); setBad(''); }, pose = (i: number, v: Partial<CastPose>) => poses(P.map((e, k) => (k === i ? { ...e, ...v } : e)));
  /** 沒有去背的圖在成片中會看到方形底色，上傳時就提醒 */
  const mark = (name: string, solid: boolean) => setFlat((L) => [...L.filter((x) => x !== name), ...(solid ? [name] : [])]);
  const addPoses = async () => { const F = await pickFile('.png,.webp,.svg,.jpg,.jpeg', true), add: CastPose[] = []; await attempt(async () => { for (const f of F) { const { solid, ...x } = await uploadPic(f), base = f.name.replace(/\.\w+$/, '').trim().slice(0, 40) || '姿勢'; let name = base; for (let n = 2; [...P, ...add].some((y) => y.name === name); n++) name = `${base} ${n}`; add.push({ name, use: '', ...x }); mark(name, solid); } }); if (add.length) poses([...P, ...add]); };
  return (
    <Dialog wide title={value.name ? `修改角色：${value.name}` : '新增角色'} submit="儲存" onClose={onClose} onSubmit={async () => {
      const n = c.expressions.map((e) => e.name.trim());
      const lack = castProblem(c, voices); if (lack) { setBad(lack.startsWith('還沒') ? `${lack}，請先選擇` : `${lack}，請重新選擇聲音`); return false; }
      if (n.some((x) => !x) || new Set(n).size !== n.length) { setBad('表情名稱不能空白或重複'); return false; }
      const wrong = bodyProblem(c); if (wrong) { setBad(wrong); return false; }
      // 以前上傳的圖還沒量過範圍，改成全身時補上
      const sized = async <T extends { image?: string; fit?: Fit }>(e: T): Promise<T> => { if (!full || !e.image || e.fit) return e; const m = await measureFit(libFile(e.image)).catch(() => null); return m ? { ...e, fit: m.fit } : e; };
      const [E, Q] = [await Promise.all(c.expressions.map((e, i) => sized({ ...e, name: n[i] }))), await Promise.all(P.map((e) => sized({ ...e, name: e.name.trim(), use: e.use.trim() })))];
      return (await save({ ...c, name: c.name.trim(), expressions: E, poses: Q.length ? Q : undefined })) ?? false;
    }} disabled={!c.name.trim()}>
      <div className="cols c2"><Field label="名稱"><input type="text" value={c.name} onChange={(e) => set({ name: e.target.value })} /></Field><Field label="定位"><input type="text" placeholder="例：講解員" value={c.role} onChange={(e) => set({ role: e.target.value })} /></Field></div>
      <div className="cols c2"><fieldset><legend>性別</legend><div className="row" style={{ gap: 20 }}>{(Object.keys(GENDERS) as Gender[]).map((g) => <label key={g} className="check"><input type="radio" name="gender" checked={c.gender === g} onChange={() => pickGender(g)} />{GENDERS[g]}</label>)}</div><p className="small muted">吉祥物、機器人等可以選「不分性別」，所有聲音都能用。</p></fieldset>
        <Field label="聲音來源" hint={note ? <span className={c.voice && !voiceClash(c, c.voice, voices) ? 'warn' : 'err'} role="status">{note}</span> : !c.gender ? '請先選擇性別，才會列出相符的聲音。' : c.voice?.source === 'record' ? '自己錄音時，請由聲音符合這個角色的人錄製。' : '只列出和性別相符的聲音。這個角色說話的分鏡，會用這個聲音唸旁白。'}><VoiceSelect gender={c.gender ?? 'any'} value={c.voice} onChange={(voice) => { set({ voice }); setNote(''); setBad(''); }} /></Field></div>
      <Field label="外觀與個性描述"><textarea rows={2} value={c.desc} onChange={(e) => set({ desc: e.target.value })} /></Field>
      <Field label="禁止事項"><input type="text" placeholder="例：不可更換外套顏色" value={c.forbid} onChange={(e) => set({ forbid: e.target.value })} /></Field>
      <fieldset><legend>人物大小</legend><div className="row" style={{ gap: 20 }}>{([['', '半身，貼齊畫面底部'], ['full', '全身，放大並站在字幕上方']] as const).map(([v, t]) => <label key={v} className="check"><input type="radio" name="body" checked={(c.body ?? '') === v} onChange={() => { set({ body: v || undefined }); setBad(''); }} />{t}</label>)}</div><p className="small muted">{full ? '全身人物要用自己上傳的圖片，內建造型只有半身。請使用去背的全身圖；圖片四周的空白會自動略過，不必裁切。' : '內建造型與半身圖片用這個。有自己的全身圖時，請選「全身」。'}</p></fieldset>
      {!full && <fieldset><legend>內建造型（有匯入圖片的表情不使用）</legend><div className="looks"><Portrait c={c} expr={{ name: '預覽', base: '平常' }} src={libFile} /><div className="stack">
        <div className="cols c3"><Field label="髮型"><select value={k.style} onChange={(e) => { const style = e.target.value as HairStyle; look({ style, long: style === 'bob' || style === 'long' }); }}>{options(HAIRS)}</select></Field><Field label="服裝"><select value={k.wear} onChange={(e) => look({ wear: e.target.value as Wear })}>{options(WEARS)}</select></Field><Field label="眼鏡"><select value={k.glasses ?? ''} onChange={(e) => look({ glasses: (e.target.value || undefined) as Glasses | undefined })}><option value="">不戴</option>{options(GLASSES)}</select></Field></div>
        <div className="row" style={{ gap: 16 }}>{([['skin', '膚色'], ['hair', '頭髮'], ['coat', '上衣或外套'], ['shirt', '內搭或配色']] as const).map(([n, t]) => <label key={n} className="row small"><input type="color" value={c.look[n]} onChange={(e) => look({ [n]: e.target.value })} />{t}</label>)}<label className="check"><input type="checkbox" checked={k.lash} onChange={(e) => look({ lash: e.target.checked })} />睫毛</label></div></div></div></fieldset>}
      <fieldset><legend>姿勢（選填）</legend><p className="small muted">每個姿勢一張圖，和表情分開選。寫上適用時機，AI 設計分鏡時就會依旁白挑選；分鏡裡也可以指定，還能在說到某句話時換姿勢。成片會加上進場和換姿勢的動態。同一個角色的圖請用相同的畫布大小，換姿勢時人物才會一樣大。</p>
        {flat.length > 0 && <p className="warn small" role="status">「{flat.join('」「')}」的圖沒有去背，成片中會看到方形的底色。請換成背景透明的 PNG 或 WebP。</p>}
        <div className="exp" style={{ gridTemplateColumns: 'repeat(auto-fill,minmax(190px,1fr))' }}>{P.map((e, i) => (
          <div key={e.image + i} className="stack sm"><Portrait c={c} expr={e} src={libFile} play={play === `p${i}`} />
            <input type="text" aria-label="姿勢名稱" placeholder="姿勢名稱，例：拿指示棒" maxLength={40} value={e.name} onChange={(x) => pose(i, { name: x.target.value })} />
            <textarea rows={2} aria-label={`${e.name || '姿勢'}的適用時機`} placeholder="適用時機，例：解說畫面內容時用" maxLength={200} value={e.use} onChange={(x) => pose(i, { use: x.target.value })} />
            <div className="row"><button type="button" className="btn sm" onClick={async () => { const [f] = await pickFile('.png,.webp,.svg,.jpg,.jpeg'); if (f) await attempt(async () => { const { solid, ...x } = await uploadPic(f); pose(i, { fit: undefined, ...x, moves: undefined }); mark(e.name, solid); }); }}>換圖片</button><button type="button" className="btn sm ghost" onClick={() => { poses(P.filter((_, k) => k !== i)); mark(e.name, false); }}>移除</button>{e.moves && <button type="button" className="btn sm" aria-pressed={play === `p${i}`} onClick={() => setPlay(play === `p${i}` ? '' : `p${i}`)}>{play === `p${i}` ? '停止' : '試看'}</button>}</div>
            <MoveSlots image={e.image} moves={e.moves} name={e.name} onChange={(moves) => pose(i, { moves })} />
          </div>))}<button type="button" className="btn" style={{ minHeight: 112 }} onClick={addPoses}>新增姿勢<br /><span className="small muted">可一次選多張圖</span></button></div></fieldset>
      <fieldset><legend>表情</legend><p className="small muted">用圖片的表情，可以在「眨眼與嘴型」補上同一張圖的閉眼、張嘴版本，成片中就會眨眼、跟著旁白動嘴。內建的 3D 角色還能做手勢，換成自己的圖片後就沒有手勢，可以改用上面的「姿勢」。{full && '全身人物只使用有圖片的表情。'}請從原圖修改，只改眼睛或嘴巴；至少加上「閉眼」與「嘴巴張開」，其餘可以不加。</p><div className="exp" style={{ gridTemplateColumns: 'repeat(auto-fill,minmax(150px,1fr))' }}>{c.expressions.map((e, i) => (
        <div key={i} className="stack sm">{full && !e.image ? <p className="small muted" style={{ minHeight: 96, display: 'grid', placeItems: 'center', textAlign: 'center' }}>沒有全身圖，不使用</p> : <Portrait c={c} expr={e} src={libFile} play={play === `${i}`} />}
          <input type="text" aria-label="表情名稱" value={e.name} onChange={(x) => expr(i, { name: x.target.value })} />
          {!e.image && !full && <select aria-label="內建五官" value={e.base} onChange={(x) => expr(i, { base: x.target.value })}>{BASES.map((b) => <option key={b}>{b}</option>)}</select>}
          <div className="row"><button type="button" className="btn sm" onClick={async () => { const [f] = await pickFile('.png,.webp,.svg,.jpg,.jpeg'); if (f) await attempt(async () => { const { solid, ...x } = await uploadPic(f); expr(i, { fit: undefined, ...x, moves: undefined }); if (full) mark(e.name, solid); }); }}>{e.image ? '換圖片' : '匯入圖片'}</button>
            {e.image ? <button type="button" className="btn sm ghost" onClick={() => expr(i, { image: undefined, moves: undefined, fit: undefined })}>用內建</button> : c.expressions.length > 1 && <button type="button" className="btn sm ghost" onClick={() => set({ expressions: c.expressions.filter((_, k) => k !== i) })}>移除</button>}{e.image && e.moves && <button type="button" className="btn sm" aria-pressed={play === `${i}`} onClick={() => setPlay(play === `${i}` ? '' : `${i}`)}>{play === `${i}` ? '停止' : '試看'}</button>}</div>
          {e.image && <MoveSlots image={e.image} moves={e.moves} name={e.name} onChange={(moves) => expr(i, { moves })} />}
        </div>))}<button type="button" className="btn" style={{ minHeight: 112 }} onClick={() => set({ expressions: [...c.expressions, { name: '', base: '平常' }] })}>新增表情</button></div></fieldset>
      {bad && <p className="err" role="alert">{bad}</p>}
    </Dialog>
  );
}

/* ---------- 風格 ---------- */
const STYLE_TEXT: [keyof Style, string, string][] = [['use', '適合用途', '例：專業知識教學'], ['look', '畫風', '例：扁平向量、乾淨色塊'], ['light', '光線', '例：明亮均勻'], ['camera', '鏡頭', '例：平視，緩慢推近'], ['transition', '轉場', '例：同方向滑動'], ['rhythm', '動態節奏', '例：每個動作 0.4～0.8 秒'], ['forbid', '禁止出現', '例：寫實人臉']];
function Styles() {
  const { library, put } = useLibrary(), [edit, setEdit] = useState<Style | null>(null), who = library.characters[0];
  return <>
    <Head title="影片風格" desc="定義顏色與畫風，每次請 AI 設計分鏡時都會附上。"><button className="btn pri" onClick={() => setEdit({ ...structuredClone(library.styles[0]), id: newId(), name: '' })}>新增風格</button></Head>
    <div className="cols c3">{library.styles.map((s) => (
      <section className="panel stack" key={s.id}><StyleSample palette={s.palette} character={who} src={libFile} /><h2>{s.name}</h2><div className="sw">{COLORS.map(([k, t]) => <i key={k} title={t} style={{ background: s.palette[k] }} />)}</div>
        <dl className="spec">{STYLE_TEXT.map(([k, t]) => <div key={k} style={{ display: 'contents' }}><dt>{t.slice(0, 4)}</dt><dd>{(s[k] as string) || '—'}</dd></div>)}</dl>
        <div className="row"><button className="btn sm" onClick={() => setEdit(structuredClone(s))}>修改</button><button className="btn sm" onClick={() => setEdit({ ...structuredClone(s), id: newId(), name: `${s.name} 複本` })}>複製</button><RemoveButton kind="styles" id={s.id} name={s.name} /></div></section>))}</div>
    {edit && <StyleDialog value={edit} who={who} onClose={() => setEdit(null)} save={(s) => put('styles', s)} />}
  </>;
}
function StyleDialog({ value, who, save, onClose }: { value: Style; who: Character; save(s: Style): Promise<unknown>; onClose(): void }) {
  const [s, setS] = useState(value);
  return (
    <Dialog wide title={value.name ? `風格：${value.name}` : '新增風格'} submit="儲存" onClose={onClose} onSubmit={async () => (await save({ ...s, name: s.name.trim() })) ?? false} disabled={!s.name.trim()}>
      <div className="cols c2"><div className="stack"><StyleSample palette={s.palette} character={who} src={libFile} /><div className="row">{COLORS.map(([k, t]) => <label key={k} className="small" style={{ display: 'grid', gap: 3, justifyItems: 'center' }}>{t}<input type="color" value={s.palette[k]} onChange={(e) => setS({ ...s, palette: { ...s.palette, [k]: e.target.value } })} /></label>)}</div></div>
        <div className="stack"><Field label="風格名稱"><input type="text" value={s.name} onChange={(e) => setS({ ...s, name: e.target.value })} /></Field>{STYLE_TEXT.map(([k, t, hint]) => <Field key={k} label={t}><input type="text" placeholder={hint} value={s[k] as string} onChange={(e) => setS({ ...s, [k]: e.target.value })} /></Field>)}</div></div>
    </Dialog>
  );
}

/* ---------- 字體 ---------- */
function Fonts() {
  const { library, put, attempt, toast } = useLibrary();
  const add = async () => {
    const [f] = await pickFile('.ttf,.otf'); if (!f) return;
    await attempt(async () => {
      const r = await api<{ file: string; missing: string }>('POST', `upload/font?name=${encodeURIComponent(f.name)}`, f), id = newId();
      if (await put('fonts', { id, name: f.name.replace(/\.\w+$/, ''), family: `DD-${id}`, license: '', file: r.file } satisfies Font, '')) toast(r.missing ? `已匯入，但缺少 ${[...r.missing].length} 個常用字：${r.missing.slice(0, 20)}` : '已匯入，常用字都有');
    });
  };
  return <>
    <Head title="字體" desc="匯入時請記下授權，導出成片前會再提醒一次。"><button className="btn pri" onClick={add}>匯入字體</button></Head>
    <div className="stack">{library.fonts.map((f) => (
      <section className="panel row between" key={f.id}><div className="grow"><div style={{ fontFamily: fontStack(f), fontSize: 32, lineHeight: 1.4 }}>天空為什麼是藍的 5.9</div><div className="small muted">{f.name}　{f.file ? '已匯入' : fontAvailable(f.family) ? '電腦已安裝' : <span className="err">這台電腦沒有這個字體，上方以替代字體顯示</span>}</div></div>
        <label className="field" style={{ width: 290 }}><span>授權備註</span><AutoText value={f.license} placeholder="授權未填" save={(license) => void put('fonts', { ...f, license })} /></label><RemoveButton kind="fonts" id={f.id} name={f.name} /></section>))}</div>
  </>;
}

/* ---------- 音效與音樂 ---------- */
function Audio() {
  const { library, put, attempt, toast } = useLibrary(), [tab, setTab] = useState<'all' | 'music' | 'sfx'>('all'), list = library.audio.filter((a) => tab === 'all' || a.kind === tab);
  const seconds = (f: File) => new Promise<number>((ok) => { const a = document.createElement('audio'), u = URL.createObjectURL(f), end = (n: number) => { URL.revokeObjectURL(u); ok(n); }; a.onloadedmetadata = () => end(Number.isFinite(a.duration) ? Math.round(a.duration * 10) / 10 : 0); a.onerror = () => end(0); a.src = u; });
  const add = async () => {
    let n = 0;
    for (const f of await pickFile('.mp3,.wav,.m4a,.ogg,.flac', true)) await attempt(async () => {
      const len = await seconds(f), { file } = await api<{ file: string }>('POST', `upload/audio?name=${encodeURIComponent(f.name)}`, f);
      if (await put('audio', { id: newId(), kind: tab === 'all' ? (len > 15 ? 'music' : 'sfx') : tab, name: f.name.replace(/\.\w+$/, ''), mood: '', seconds: len, bpm: null, file, sourceUrl: '', license: '' } satisfies AudioItem, '')) n++;
    });
    if (n) toast(`已匯入 ${n} 個音檔`);
  };
  const cell = (a: AudioItem, k: 'name' | 'mood' | 'sourceUrl' | 'license', label: string, hint = '') => <AutoText value={a[k]} placeholder={hint} aria-label={`${a.name} 的${label}`} save={(v) => void put('audio', { ...a, [k]: v })} />;
  return <>
    <Head title="音效與音樂" desc="內建的音樂與音效都是 CC0，可以免費用在影片中，包含商業用途。自己匯入的音檔請填授權備註，沒填的項目導出成片前會提醒。"><button className="btn pri" onClick={add}>匯入音檔</button></Head>
    <div className="tabs" role="group" aria-label="類型">{([['all', '全部'], ['music', '音樂'], ['sfx', '音效']] as const).map(([k, t]) => <button key={k} aria-pressed={tab === k} onClick={() => setTab(k)}>{t}</button>)}</div>
    {!list.length ? <Empty><p>還沒有音檔。可以匯入 mp3、wav、m4a、ogg、flac。</p></Empty> : <div style={{ overflowX: 'auto' }}><table style={{ minWidth: 1080 }}><thead><tr><th>試聽</th><th>名稱</th><th>類型</th><th>情緒／用途</th><th>長度</th><th>BPM</th><th>來源網址</th><th>授權備註</th><th /></tr></thead><tbody>{list.map((a) => (
      <tr key={a.id}><td><audio controls preload="none" src={libFile(a.file)} /></td><td>{cell(a, 'name', '名稱')}</td><td style={{ minWidth: 104 }}><select aria-label={`${a.name} 的類型`} value={a.kind} onChange={(e) => void put('audio', { ...a, kind: e.target.value })}><option value="music">音樂</option><option value="sfx">音效</option></select></td><td style={{ minWidth: 300 }}>{cell(a, 'mood', '情緒')}</td><td className="tc" style={{ whiteSpace: 'nowrap' }}>{a.seconds ? `${a.seconds} 秒` : '—'}</td><td style={{ width: 76 }}>{a.kind === 'music' ? <AutoText inputMode="numeric" value={a.bpm ? String(a.bpm) : ''} aria-label={`${a.name} 的 BPM`} save={(v) => void put('audio', { ...a, bpm: Number(v) > 0 ? Math.round(Number(v)) : null })} /> : '—'}</td><td>{cell(a, 'sourceUrl', '來源網址')}</td><td>{cell(a, 'license', '授權備註', '授權未填')}</td><td><RemoveButton kind="audio" id={a.id} name={a.name} /></td></tr>))}</tbody></table></div>}
  </>;
}

/* ---------- AI 連線 ---------- */
const TASKS: [AiTask, string, string][] = [['script', '寫稿與改寫', '產生草稿、改寫單一段落'], ['storyboard', '設計分鏡', '依定稿講稿設計畫面'], ['animation', '撰寫動畫', '把已審核的分鏡寫成動畫程式，最影響畫面品質'], ['review', '檢查與查證', '檢查講稿規則、尋找出處']];
function AiPage() {
  const { state, setState, attempt, toast } = useApp(), [busy, setBusy] = useState(''), [key, setKey] = useState(''), { settings, providers } = state;
  const run = (id: string, fn: () => Promise<AppState>, done = '') => attempt(async () => { setBusy(id); try { setState(await fn()); if (done) toast(done); return true; } finally { setBusy(''); } });
  const setTask = (t: AiTask, c: AiChoice | null) => { const tasks = { ...settings.tasks }; if (c) tasks[t] = c; else delete tasks[t]; void run('', () => api('PATCH', 'settings', { tasks })); };
  return <>
    <Head title="AI 連線" desc="使用你自己的 Claude API KEY（依用量計費），或這台電腦上的 Ollama 模型。沒有設定時，其他功能照常運作。"><button className="btn" disabled={!!busy} onClick={() => run('all', () => api('POST', 'check'))}>{busy === 'all' && <span className="spin" />}全部重新檢查</button></Head>
    <div className="stack lg">
      <section className="panel"><h2>供應商</h2><div style={{ overflowX: 'auto' }}><table><thead><tr><th>名稱</th><th>方式</th><th>狀態</th><th>設定</th><th /></tr></thead><tbody>{providers.map((x) => (
        <tr key={x.id}><td><strong>{x.name}</strong><div className="small muted">{x.note}</div></td><td>{x.method}</td>
          <td><span className="row small"><span className={`dot ${x.state}`} />{STATE_NAMES[x.state]}</span><div className="small muted">{x.detail}{x.checkedAt && <><br />檢查於 {when(x.checkedAt).slice(5)}</>}</div></td>
          <td style={{ minWidth: 250 }}>{x.id === 'claude-api' ? <form className="stack sm" onSubmit={(e) => { e.preventDefault(); void run('key', () => api('PUT', 'key', { key }), '金鑰已存入 Windows 認證管理員').then((ok) => { if (ok) setKey(''); }); }}>
            {x.keyTail && <span className="small">目前的金鑰：<span className="tc">••••{x.keyTail}</span></span>}
            <div className="row" style={{ flexWrap: 'nowrap' }}><input type="password" autoComplete="off" spellCheck={false} aria-label="Claude API 金鑰" placeholder={x.keyTail ? '貼上新的金鑰' : '貼上 API KEY'} value={key} onChange={(e) => setKey(e.target.value)} /><button className="btn sm" disabled={!key.trim() || !!busy}>儲存</button></div>
            {x.keyTail && <button type="button" className="btn sm ghost" style={{ justifySelf: 'start' }} disabled={!!busy} onClick={() => run('key', () => api('DELETE', 'key'), '金鑰已刪除')}>刪除金鑰</button>}
            {settings.agreed?.paid && <div className="row small"><span>已同意付費使用</span><button type="button" className="btn sm ghost" disabled={!!busy} onClick={() => run('paid', () => api('PATCH', 'settings', { agreed: { paid: false } }), '已停用；下次使用前會再詢問')}>停用</button></div>}
          </form> : x.id === 'ollama' ? <AutoText aria-label="Ollama 網址" value={settings.ollamaUrl} save={(ollamaUrl) => void run('', () => api('PATCH', 'settings', { ollamaUrl }))} /> : null}</td>
          <td><button className="btn sm" disabled={!!busy} onClick={() => run(x.id, () => api('POST', `check/${x.id}`))}>{busy === x.id && <span className="spin" />}重新檢查</button></td></tr>))}</tbody></table></div></section>
      <section className="panel"><h2>工作分配</h2><p className="small muted">不同工作可以交給不同的 AI。「自動」會以品質優先：設計分鏡與撰寫動畫在 Claude 可用時交給 Claude，其他工作使用畫面右上角選擇的 AI。</p><table><tbody>{TASKS.map(([k, t, d]) => {
        const c = settings.tasks[k], p = providers.find((x) => x.id === c?.provider), m = p?.models.find((x) => x.id === c?.model);
        return <tr key={k}><td><strong>{t}</strong><div className="small muted">{d}</div></td><td><div className="row" style={{ justifyContent: 'flex-end' }}>
          <select style={{ width: 'auto' }} aria-label={`${t}使用的 AI`} value={c?.provider ?? ''} onChange={(e) => { const n = providers.find((x) => x.id === (e.target.value as ProviderId)); if (!n) return setTask(k, null); if (!n.models.length) return toast(`${n.name} 目前沒有可用的模型`); setTask(k, { provider: n.id, model: n.models[0].id, effort: settings.ai.effort }); }}><option value="">自動</option>{providers.map((x) => <option key={x.id} value={x.id}>{x.name}（{x.method}）</option>)}</select>
          {c && <select style={{ width: 'auto' }} aria-label={`${t}使用的模型`} value={c.model} onChange={(e) => setTask(k, { ...c, model: e.target.value })}>{!m && <option value={c.model}>{c.model}</option>}{p?.models.map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}</select>}
          {c && !!m?.efforts.length && <select style={{ width: 'auto' }} aria-label={`${t}的思考程度`} value={effortOf(p!.method, m.efforts, c.effort)} onChange={(e) => setTask(k, { ...c, effort: e.target.value as AiChoice['effort'] })}>{m.efforts.map((x) => <option key={x} value={x}>{effortName(p!.method, x)}</option>)}</select>}</div></td></tr>;
      })}</tbody></table></section>
      <div className="note"><strong>如何取得 API KEY</strong><p className="small">用自己的帳號登入 <a href="https://platform.claude.com/" target="_blank" rel="noreferrer">platform.claude.com</a>，建立一組 API KEY 後貼到上方。金鑰只存在這台電腦的 Windows 認證管理員，請勿和別人共用。Claude 的月租方案不能用在這裡。</p><p className="small">第一次使用前，導演台會先顯示預估費用並請你同意。想控制花費，可以在後台採預付儲值，並關閉自動加值。</p><p className="small">「AI 找出處」會使用 Claude 的網頁搜尋，除了一般用量，搜尋次數也會另外計費。</p></div>
    </div>
  </>;
}

/* ---------- 關於與授權 ---------- */
interface Item { name: string; version?: string; use: string; license: string; url: string; files?: string[] }
function About() {
  const { state, attempt } = useApp(), [L, setL] = useState<Record<'bundled' | 'optional' | 'external', Item[]> | null>(null);
  useEffect(() => { void attempt(() => api<NonNullable<typeof L>>('GET', 'licenses')).then((x) => x && setL(x)); }, [attempt]);
  const table = (title: string, note: string, list: Item[]) => <section className="panel"><h2>{title}</h2><p className="small muted">{note}</p><div style={{ overflowX: 'auto' }}><table><thead><tr><th>名稱</th><th>用途</th><th>授權</th></tr></thead><tbody>{list.map((x) => (
    <tr key={x.name}><td><strong>{x.name}</strong>{x.version && <div className="small muted">{x.version}</div>}{x.url && <a className="small" href={x.url} target="_blank" rel="noreferrer">來源</a>}</td><td>{x.use}</td><td>{x.license}{x.files && <div className="row small">{x.files.map((f) => <a key={f} href={`/files/license/${f}`} target="_blank" rel="noreferrer">{f}</a>)}</div>}</td></tr>))}</tbody></table></div></section>;
  return <>
    <Head title="關於與授權" desc={`教學影片製作導演台 ${state.version}`} />
    {L && <div className="stack lg">
      {table('隨程式附帶', '點檔名可以閱讀授權全文。', L.bundled)}
      {table('選配，需要時才下載', '不在安裝檔內，由你在「模型管理」自行下載。', L.optional)}
      {table('使用電腦上已有的程式與字體', '導演台不附帶也不散布。', L.external)}
    </div>}
  </>;
}
