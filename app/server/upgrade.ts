// 舊格式的聲音設定換成現在的格式。第 2 版以前，每個分鏡各有一首音樂與一個音效；現在音樂是整部片的設定，音效是分鏡裡的多個時刻
import type { AudioPick, Mix, Music, SfxCue } from '../shared/types.ts';

type OldPick = AudioPick | null | undefined;
interface OldShot { id: string; sfx?: SfxCue[] | OldPick; music?: OldPick }
interface OldSound { sfx?: number; sfxAt?: number; music?: number }
interface OldTake { pick?: OldPick; db?: number; at?: number; cues?: SfxCue[] }
const cue = (p: AudioPick, db = 0, at = 0): SfxCue => ({ id: p.id, name: p.name, db, at });

/** 直接修改傳入的內容；回傳分鏡表有沒有改變。已經是新格式時什麼都不做 */
export function upgradeSound(file: { music?: Music }, shots: OldShot[], mixOf: (id: string) => Mix | undefined): boolean {
  const old = (id: string) => mixOf(id)?.sound as OldSound | undefined, used = new Map<string, { n: number; pick: AudioPick; db: number }>(); let any = false;
  for (const s of shots) {
    if (s.music) { const u = used.get(s.music.id) ?? { n: 0, pick: { id: s.music.id, name: s.music.name }, db: old(s.id)?.music ?? 0 }; u.n++; used.set(s.music.id, u); }
    if ('music' in s) { delete s.music; any = true; }
    if (s.sfx && !Array.isArray(s.sfx)) { s.sfx = [cue(s.sfx, old(s.id)?.sfx, old(s.id)?.sfxAt)]; any = true; }
  }
  // 整部片只有一首音樂，採用最多分鏡使用的那一首
  const top = [...used.values()].sort((a, b) => b.n - a.n)[0]; if (top && !file.music) file.music = { pick: top.pick, db: top.db };
  for (const s of shots) {
    const m = mixOf(s.id) as (Omit<Mix, 'sound'> & { sound?: OldSound; music?: unknown }) | undefined; if (!m) continue;
    // 欄位留著、歸零，沒有用過音效與音樂的分鏡才不會被當成內容改過
    if (m.sound && 'sfx' in m.sound) Object.assign(m.sound, { sfx: 0, sfxAt: 0, music: 0 });
    delete m.music;
    for (const v of (m.sfx?.versions ?? []) as OldTake[]) if (!v.cues) { v.cues = v.pick ? [cue(v.pick, v.db, v.at)] : []; delete v.pick; delete v.db; delete v.at; }
  }
  return any;
}
