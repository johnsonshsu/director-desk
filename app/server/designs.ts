// 自己設計的聲音：每個聲音存一段樣本，之後照著樣本唸旁白，各分鏡的音色才會一致
import { randomBytes } from 'node:crypto';
import { mkdir, readFile, rename } from 'node:fs/promises';
import { join } from 'node:path';
import type { ModelsState } from '../shared/types.ts';
import { DESIGNED } from '../shared/voices.ts';
import { AppError, inside, readJson, toTrash, writeAtomic, writeJson } from './files.ts';

export interface Designed { id: string; name: string; gender: 'male' | 'female'; desc: string; /** 樣本唸的內容 */ text: string; createdAt: string }
type Draft = Pick<Designed, 'gender' | 'desc' | 'text'> & { wav: Buffer };

export class Designs {
  list: Designed[] = [];
  #dir: string; #drafts = new Map<string, Draft>();
  constructor(dataDir: string) { this.#dir = join(dataDir, 'voices'); }
  #file = () => join(this.#dir, 'voices.json');
  /** 清單損壞時先留著原檔，不影響其他功能啟動 */
  async load() {
    const L = await readJson<Designed[]>(this.#file()).catch(async (e) => { console.error(e); await rename(this.#file(), `${this.#file()}.壞掉的-${Date.now()}`).catch(() => {}); return null; });
    this.list = Array.isArray(L) ? L.filter((x) => typeof x?.id === 'string' && /^design_[\da-f]{12}$/.test(x.id)) : [];
  }
  speakers = (): ModelsState['speakers'] => this.list.map((x) => ({ id: x.id, name: x.name, gender: x.gender, accent: 'mine', note: `自己設計的${x.gender === 'male' ? '男聲' : '女聲'}`, engine: 'design', desc: x.desc }));

  /** 只接受看得懂的描述；送進模型前先檢查 */
  static check(gender: unknown, desc: unknown): { gender: 'male' | 'female'; desc: string } {
    if (gender !== 'male' && gender !== 'female') throw new AppError('請選擇男聲或女聲');
    const d = String(desc ?? '').replace(/\s+/g, ' ').trim();
    if ([...d].length < 5) throw new AppError('請多寫一點描述，例如年紀、語氣與語速'); if ([...d].length > 300) throw new AppError('描述太長，上限 300 字');
    return { gender, desc: d };
  }
  /** 試聽過但還沒儲存的樣本，只留最近幾個，關閉程式就消失 */
  draft(d: Draft): string {
    const id = randomBytes(6).toString('hex'); this.#drafts.set(id, d);
    for (const k of this.#drafts.keys()) if (this.#drafts.size > 12) this.#drafts.delete(k);
    return id;
  }
  async save(draft: string, raw: string): Promise<Designed> {
    const d = this.#drafts.get(draft), name = raw.replace(/\s+/g, ' ').trim(); if (!d) throw new AppError('這段試聽已經失效，請重新產生', 409);
    if (!name || [...name].length > 20) throw new AppError('請輸入聲音的名稱，上限 20 字'); if (this.list.some((x) => x.name === name)) throw new AppError(`已經有「${name}」，請換一個名稱`, 409);
    const { wav, ...rest } = d, x: Designed = { id: `${DESIGNED}${draft}`, name, ...rest, createdAt: new Date().toISOString() };
    if (this.list.some((y) => y.id === x.id)) throw new AppError('這段試聽已經儲存過', 409);
    await mkdir(this.#dir, { recursive: true }); await writeAtomic(this.wav(x.id), wav); await writeJson(this.#file(), [...this.list, x]); this.list = [...this.list, x]; return x;
  }
  get(id: string): Designed { const x = this.list.find((y) => y.id === id); if (!x) throw new AppError('找不到這個自己設計的聲音，請改用其他聲音', 404); return x; }
  wav = (id: string) => inside(this.#dir, `${id}.wav`);
  sample = (id: string): Promise<Buffer> => readFile(this.wav(this.get(id).id)).catch(() => { throw new AppError('找不到這個聲音的樣本檔，請重新設計', 404); });
  async remove(id: string) {
    const x = this.get(id), left = this.list.filter((y) => y !== x); await writeJson(this.#file(), left); this.list = left;
    await toTrash(join(this.#dir, 'trash'), this.wav(id), `${id}.wav`).catch(() => {});
  }
}
