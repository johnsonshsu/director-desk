// 讀寫 ZIP（範本檔使用）。讀取時把檔案視為不可信：檢查檔名、大小與內容，並且不直接解壓到磁碟
import { crc32, deflateRawSync, inflateRawSync } from 'node:zlib';
import { AppError } from './files.ts';

export type Files = Map<string, Buffer>;
/** 影音與圖片已經壓縮過，直接存放 */
const PLAIN = /\.(json|js|svg)$/i, UTF8 = 0x800, DATE = 0x21;

/** 同樣的內容一定得到同樣的檔案，因此不寫入時間 */
export function zip(files: Files): Buffer {
  const body: Buffer[] = [], list: Buffer[] = []; let at = 0;
  for (const [name, data] of files) {
    const n = Buffer.from(name, 'utf8'), pack = PLAIN.test(name) ? deflateRawSync(data) : data, method = pack === data ? 0 : 8, crc = crc32(data);
    const h = Buffer.alloc(30); h.writeUInt32LE(0x04034b50, 0); h.writeUInt16LE(20, 4); h.writeUInt16LE(UTF8, 6); h.writeUInt16LE(method, 8); h.writeUInt16LE(DATE, 12); h.writeUInt32LE(crc, 14); h.writeUInt32LE(pack.length, 18); h.writeUInt32LE(data.length, 22); h.writeUInt16LE(n.length, 26);
    const c = Buffer.alloc(46); c.writeUInt32LE(0x02014b50, 0); c.writeUInt16LE(20, 4); c.writeUInt16LE(20, 6); c.writeUInt16LE(UTF8, 8); c.writeUInt16LE(method, 10); c.writeUInt16LE(DATE, 14); c.writeUInt32LE(crc, 16); c.writeUInt32LE(pack.length, 20); c.writeUInt32LE(data.length, 24); c.writeUInt16LE(n.length, 28); c.writeUInt32LE(at, 42);
    body.push(h, n, pack); list.push(c, n); at += 30 + n.length + pack.length;
  }
  const dir = Buffer.concat(list), end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0); end.writeUInt16LE(files.size, 8); end.writeUInt16LE(files.size, 10); end.writeUInt32LE(dir.length, 12); end.writeUInt32LE(at, 16);
  return Buffer.concat([...body, dir, end]);
}

/** allow 決定接受哪些檔名；其他檔名一律拒絕整個檔案 */
export function unzip(b: Buffer, o: { allow: RegExp; maxFiles: number; maxBytes: number }): Files {
  const bad = (why = '檔案已損壞') => new AppError(`無法讀取這個範本檔：${why}`, 415), out: Files = new Map();
  try {
    let e = b.length - 22; const stop = Math.max(0, e - 65535);
    while (e >= stop && b.readUInt32LE(e) !== 0x06054b50) e--;
    if (e < stop || e < 0) throw bad('不是範本檔');
    const n = b.readUInt16LE(e + 10); let at = b.readUInt32LE(e + 16), total = 0;
    if (n > o.maxFiles) throw bad('檔案數量太多');
    for (let i = 0; i < n; i++) {
      if (b.readUInt32LE(at) !== 0x02014b50) throw bad();
      const flag = b.readUInt16LE(at + 8), method = b.readUInt16LE(at + 10), crc = b.readUInt32LE(at + 16), packed = b.readUInt32LE(at + 20), size = b.readUInt32LE(at + 24), len = b.readUInt16LE(at + 28), head = b.readUInt32LE(at + 42), name = b.toString('utf8', at + 46, at + 46 + len);
      at += 46 + len + b.readUInt16LE(at + 30) + b.readUInt16LE(at + 32);
      if (name.endsWith('/') && !size) continue; // 重新壓縮時可能多出資料夾項目
      if (!o.allow.test(name)) throw bad(`含有不接受的檔案「${name.slice(0, 80)}」`);
      if (flag & 1) throw bad('不支援加密的檔案');
      if (out.has(name)) throw bad('檔名重複');
      // 先看宣告的大小，再限制實際解出的大小，避免壓縮炸彈
      if ((total += size) > o.maxBytes) throw bad('解開後太大');
      if (b.readUInt32LE(head) !== 0x04034b50) throw bad();
      const from = head + 30 + b.readUInt16LE(head + 26) + b.readUInt16LE(head + 28), raw = b.subarray(from, from + packed);
      if (raw.length !== packed) throw bad();
      const data = method === 0 ? Buffer.from(raw) : method === 8 ? (size ? inflateRawSync(raw, { maxOutputLength: size }) : Buffer.alloc(0)) : (() => { throw bad('不支援這種壓縮方式'); })();
      if (data.length !== size || crc32(data) !== crc) throw bad();
      out.set(name, data);
    }
  } catch (x) { throw x instanceof AppError ? x : bad(); }
  return out;
}
