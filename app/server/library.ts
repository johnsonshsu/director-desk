// 全域設定與素材庫：放在使用者設定資料夾，不放在程式的位置
import { execFile } from 'node:child_process';
import { copyFile, mkdir, stat } from 'node:fs/promises';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { SCHEMA } from '../shared/types.ts';
import type { Character, Library, LibraryKind, Settings, Style } from '../shared/types.ts';
import { castVoice, defaultVoice } from '../shared/voices.ts';
import { isOldHome, overlap, POWERSHELL, projectsHome, ROOT } from './place.ts';
import { AppError, inside, readJson, toTrash, writeJson } from './files.ts';

const exec = promisify(execFile);
const EXPR = ['平常', '微笑', '驚訝', '思考', '嚴肅'].map((name) => ({ name, base: name }));
const person = (id: string, name: string, gender: Character['gender'], role: string, desc: string, forbid: string, look: Character['look']): Character => ({ id, name, gender, role, desc, forbid, look, voice: castVoice(gender), expressions: structuredClone(EXPR) });
const style = (id: string, name: string, use: string, colors: string[], text: string[]): Style => {
  const [main, light, deep, paper, accent, ink, good, bad] = colors, [look, l, camera, transition, rhythm, forbid] = text;
  return { id, name, use, palette: { main, light, deep, paper, accent, ink, good, bad }, look, light: l, camera, transition, rhythm, forbid };
};
/** 3D 立體角色：表情是隨程式附上的圖片（characters 資料夾）。換圖片時要換檔名，瀏覽器會一直沿用同名的舊圖 */
const FILE: Record<string, string> = { 平常: 'calm', 微笑: 'smile', 驚訝: 'surprise', 思考: 'think', 嚴肅: 'serious' };
const solid = (id: string, desc: string): Character => { const c = seed().characters.find((x) => x.id === id)!; return { ...c, id: `${id}-3d`, name: `3D ${c.name}`, desc, expressions: c.expressions.map((e) => ({ ...e, image: `3d-${id}-${FILE[e.name]}.webp` })) }; };
const solids = () => [
  solid('guang', '3D 立體造型。短黑髮、藍綠色西裝外套、白襯衫，親切但不浮誇。'),
  solid('bo', '3D 立體造型。棕色及肩直髮、芥末黃針織外套，負責替觀眾發問。'),
  solid('dun', '3D 立體造型。灰色旁分短髮、方框眼鏡、靛藍西裝外套，語氣冷靜。'),
];
/** 第一次使用時的內容，之後都可以修改 */
const seed = (): Library => ({
  characters: [
    person('guang', '阿光', 'male', '講解員', '短黑髮、藍綠色外套、米白內搭，親切但不浮誇。', '不可更換外套顏色', { skin: '#f1c7a3', hair: '#2f2a28', coat: '#2f7f86', shirt: '#f4efe4', long: false }),
    person('bo', '小波', 'female', '提問者', '棕色長髮、芥末黃外套，負責替觀眾發問。', '不可出現專業術語', { skin: '#e9b48d', hair: '#6b3f2a', coat: '#d99a2b', shirt: '#fff7e6', long: true }),
    person('dun', '阿盾', 'male', '資安同事', '灰色旁分短髮、方框眼鏡、靛藍外套，語氣冷靜。', '不可表現恐嚇語氣', { skin: '#f3cfb0', hair: '#4b4f57', coat: '#4d5b8c', shirt: '#eef1f8', long: false, style: 'side', wear: 'suit', glasses: 'square' }),
  ],
  styles: [
    style('flat', '晴空扁平', '專業知識教學', ['#3f97e8', '#bfe3fb', '#1d3f73', '#f3efe4', '#ffd76a', '#1b2530', '#2f9e5b', '#c8402f'], ['扁平向量、乾淨色塊、少量紋理', '明亮均勻，陰影少', '平視，緩慢推近', '同方向滑動', '每個動作 0.4～0.8 秒，緩入緩出', '寫實人臉']),
    style('notice', '沉穩公告', '工作宣導片', ['#5f7f8f', '#d5e0e2', '#263843', '#f1f1ec', '#e28b4b', '#1b2530', '#3f8f63', '#b8432f'], ['低彩度、幾何構圖', '柔和側光', '固定鏡位', '直接切換', '動作少而穩，停留時間長', '誇張表情、閃爍']),
    style('screen', '清楚操作', '系統操作教學片', ['#4f8f7a', '#d9ece4', '#1f4438', '#ffffff', '#f2b632', '#1b2530', '#2f9e5b', '#c8402f'], ['實際錄影，重點放大', '不加濾鏡', '跟隨游標放大', '淡入淡出', '每一步操作後停 0.5 秒', '用動畫假造的系統畫面']),
  ],
  fonts: [
    { id: 'noto', name: 'Noto Sans TC', family: 'Noto Sans TC', license: 'SIL OFL，可商用' },
    { id: 'jhenghei', name: '微軟正黑體', family: 'Microsoft JhengHei', license: 'Windows 內建字體，不隨 APP 散布' },
    { id: 'kai', name: '標楷體', family: 'DFKai-SB', license: '' },
    { id: 'ming', name: '新細明體', family: 'PMingLiU', license: '' },
  ],
  audio: [],
  voices: 1,
});

export class LibraryStore {
  dir: string;
  settings!: Settings;
  library!: Library & { /** 1 表示已經加入 3D 角色；只加一次，刪除後不會再出現 */ solid?: 1 };
  #videos: () => Promise<string>;
  constructor(dir: string, videos = videosFolder) { this.dir = dir; this.#videos = videos; }
  get filesDir() { return join(this.dir, 'files'); }

  async load() {
    const s = await readJson<Settings>(join(this.dir, 'settings.json')), l = await readJson<Library>(join(this.dir, 'library.json'));
    if ((s?.schema ?? 0) > SCHEMA) throw new AppError('設定檔由較新版的導演台建立，請更新程式後再開啟', 409);
    const def: Settings = { schema: SCHEMA, projectsRoot: '', reviewer: '', ollamaUrl: 'http://127.0.0.1:11434', ai: { provider: 'claude-api', model: 'claude-opus-5-6', effort: 'medium' }, tasks: {}, voice: defaultVoice(), azureRegion: '', modelsRoot: '' };
    this.settings = { ...def, ...s };
    // 早期版本的位置裡沒有專案時，改成直接放在「影片」資料夾；原本的資料夾不刪除
    const was = this.settings.projectsRoot;
    if (!was || (!this.settings.home && isOldHome(was))) {
      const videos = await this.#videos(), to = projectsHome(videos, was);
      this.settings.projectsRoot = overlap(to, this.settings.modelsRoot || join(this.dir, 'models')) ? was || join(videos, '導演台專案') : to;
    }
    this.settings.home = 1;
    // 舊設定可能指定已經移除的月租連線，改回 API KEY
    const S = this.settings, ok = (c?: { provider: string }) => c?.provider === 'claude-api' || c?.provider === 'ollama';
    if (!ok(S.ai)) S.ai = def.ai;
    S.tasks = Object.fromEntries(Object.entries(S.tasks).filter(([, c]) => ok(c)));
    this.library = { ...seed(), ...l };
    const old = !!l && !l.voices; if (old) await this.#taiwan(!!s);
    if (s && was && was !== this.settings.projectsRoot) await this.saveSettings();
    const font = await this.#bundledFont(), cast = await this.#solids();
    if (font || cast || !l || old) await this.saveLibrary();
  }
  /** 附上 3D 角色與圖片。已經有同名的角色時不重複加入 */
  async #solids() {
    const L = this.library, size = (p: string) => stat(p).then((s) => s.size, () => 0); let all = true;
    for (const f of new Set(solids().flatMap((c) => c.expressions.map((e) => e.image!)))) {
      const from = join(ROOT, 'characters', f), to = join(this.filesDir, f), n = await size(from);
      if (!n) all = false; else if (n !== (await size(to))) { await mkdir(this.filesDir, { recursive: true }); await copyFile(from, to); }
    }
    if (L.solid || !all) return false;
    L.characters.push(...solids().filter((c) => !L.characters.some((x) => x.id === c.id || x.name.replace(/\s/g, '') === c.name.replace(/\s/g, ''))));
    L.solid = 1; return true;
  }
  /** 舊設定的預設人聲與角色聲音換成 BreezyVoice，先各留一份備份。只做一次，之後自己改選的聲音不會被換回來；自己錄音、性別無法判斷的角色不動 */
  async #taiwan(saved: boolean) {
    for (const f of [...(saved ? ['settings'] : []), 'library']) await copyFile(join(this.dir, `${f}.json`), join(this.dir, `${f}.換聲音前.json`));
    this.settings.voice = defaultVoice();
    for (const c of this.library.characters) if (c.voice?.source !== 'record') c.voice = castVoice(c.gender) ?? c.voice;
    if (saved) await this.saveSettings();
    this.library.voices = 1;
  }
  /** 附上預設字體：舊一點的 Windows 11 沒有內建 Noto Sans TC */
  async #bundledFont() {
    const f = this.library.fonts.find((x) => x.id === 'noto'), from = join(ROOT, 'fonts/NotoSansTC-VF.ttf'), file = 'noto-sans-tc.ttf', to = join(this.filesDir, file), size = (p: string) => stat(p).then((s) => s.size, () => 0);
    if (!f || (f.file && f.file !== file) || !(await size(from))) return false;
    if ((await size(from)) !== (await size(to))) { await mkdir(this.filesDir, { recursive: true }); await copyFile(from, to); }
    if (f.file) return false;
    f.file = file; return true;
  }

  /** 登記由導演台建立的專案；解除安裝時只會刪除登記過的資料夾 */
  async register(path: string, createdAt: string) {
    const file = join(this.dir, 'projects.json'), old = await readJson<{ path: string; createdAt: string }[]>(file).catch(() => null);
    await writeJson(file, [...(old ?? []).filter((x) => x.path !== path), { path, createdAt }]);
  }
  saveSettings = () => writeJson(join(this.dir, 'settings.json'), this.settings);
  saveLibrary = () => writeJson(join(this.dir, 'library.json'), this.library);

  async put(kind: LibraryKind, item: { id: string; name: string }) {
    if (!item.id || !item.name?.trim()) throw new AppError('名稱不能空白');
    const list = this.library[kind] as { id: string; name: string }[], i = list.findIndex((x) => x.id === item.id);
    if (list.some((x) => x.id !== item.id && x.name === item.name)) throw new AppError(`已經有名為「${item.name}」的項目`);
    if (i < 0) list.push(item); else list[i] = item;
    await this.saveLibrary();
  }
  async remove(kind: LibraryKind, id: string) {
    const list = this.library[kind] as { id: string; file?: string }[], i = list.findIndex((x) => x.id === id);
    if (i < 0) throw new AppError('找不到這個項目', 404);
    if (kind !== 'audio' && list.length === 1) throw new AppError('至少要保留一個項目');
    const [item] = list.splice(i, 1);
    await this.saveLibrary();
    if (item.file) await toTrash(join(this.dir, 'trash'), inside(this.filesDir, item.file), item.file).catch(() => {});
  }
}

/** 「影片」資料夾可能被使用者移到別的磁碟，因此向 Windows 查詢 */
async function videosFolder() {
  try {
    const { stdout } = await exec(POWERSHELL, ['-NoProfile', '-Command', "[Console]::OutputEncoding=[Text.Encoding]::UTF8;[Environment]::GetFolderPath('MyVideos')"], { windowsHide: true });
    if (stdout.trim()) return stdout.trim();
  } catch { /* 查不到就用預設位置 */ }
  return join(process.env.USERPROFILE ?? '.', 'Videos');
}
