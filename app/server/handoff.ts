// 產生接手文件：給人看，也能直接交給 AI 接續
import { clipProblem } from '../shared/clip.ts';
import { clock, nextStep, numberIssues, sampleShots, seconds, STATUS_NAMES, stepDone, stepName, STEPS, timeline, totalMs, usedChapters, VISUAL_NAMES } from '../shared/rules.ts';
import { ALIGN_NAMES, alignState } from '../shared/timing.ts';
import { isPage, layoutName } from '../shared/page.ts';
import { DESIGNED, GENDERS, poseText } from '../shared/voices.ts';
import type { Project, TrackKind } from '../shared/types.ts';
import { localTime } from './files.ts';

const cell = (s: string) => s.replace(/\|/g, '｜').replace(/\r?\n/g, ' ').trim() || '—';
const list = (a: string[]) => (a.length ? a.map((x) => `- ${x}`).join('\n') : '- （無）');

export function handoffMarkdown(p: Project) {
  const next = nextStep(p), T = timeline(p.shots), who = new Map(p.snapshot.characters.map((c) => [c.id, c.name]));
  const count = (k: keyof typeof STATUS_NAMES) => p.shots.filter((s) => s.storyboardStatus === k).length;
  const todo = p.shots.flatMap((s) => [...(s.storyboardStatus === 'needs_changes' ? [`${s.id} 待修改：${s.reason}`] : []), ...numberIssues(s).filter((x) => x.kind === 'mismatch').map((x) => `${s.id} ${x.message}`)]);
  const open = p.shots.filter((s) => s.sources.some((x) => !x.verifiedByHuman)), claims = open.reduce((n, s) => n + s.sources.filter((x) => !x.verifiedByHuman).length, 0);
  if (claims) todo.push(`還有 ${claims} 項說法尚未求證（${open.map((s) => s.id).join('、')}），詳見求證紀錄`);
  for (const n of p.sample.notes) if (!n.done) todo.push(`${n.shotId} 第 ${(n.offsetMs / 1000).toFixed(1)} 秒的留言：${n.text}`);
  if (p.sample.stale) todo.push('樣片通過後內容又有變動，需要重新確認');
  if (p.soundPass.stale) todo.push('配樂與音效通過後內容又有變動，需要重新確認');
  const film = p.renders.find((r) => r.target === 'film'), parts = usedChapters(p), look = (id: string) => { const r = p.reviews[id]; return !r ? '還沒檢查' : r.stale ? '檢查後內容又有變動' : `${STATUS_NAMES[r.status]}（${r.by}，${localTime(r.at)}）${r.reason && `：${r.reason}`}`; };
  const final = p.renders.find((r) => r.target === 'final'), proof = (k: keyof typeof STATUS_NAMES) => p.shots.filter((s) => s.proofStatus === k).length;
  if (film?.stale && !final) todo.push('成片導出後內容又有變動，需要重新導出');
  for (const c of parts) if (p.reviews[c.id]?.status === 'needs_changes') todo.push(`章節「${c.name}」待修改：${p.reviews[c.id].reason}`);
  if (final?.stale) todo.push('定版導出後內容又有變動，需要重新導出定版');
  for (const s of p.shots) {
    if (s.proofStatus === 'needs_changes') todo.push(`${s.id} 校對待修改：${s.proofReason}`);
    const c = p.checks[s.id], n = c?.stale ? 0 : c?.findings.filter((f) => !f.done).length ?? 0; if (n) todo.push(`${s.id} 自動檢查還有 ${n} 個問題沒處理`);
  }
  for (const o of p.orders) if (!o.stale && (o.state === 'draft' || o.state === 'accepted')) todo.push(`${o.shotId} 的修改單${o.state === 'draft' ? '還沒確認' : '還沒套用完'}：${o.summary}`);
  const fonts = p.snapshot.fonts, L = sampleShots(p.shots);
  return `# 接手文件｜${p.name}

- 影片類型：${p.type}・畫面比例 ${p.aspect}
- 儲存時間：${p.handoff ? localTime(p.handoff.at) : ''}
- 目前步驟：${next ? stepName(next) : '定版已完成'}
- 完成：${STEPS.filter((s) => stepDone(p, s.key)).map((s) => s.name).join('、') || '尚無'}

## 下一步

${p.handoff?.next || '（未填寫）'}

## 未解決問題

${list([...(p.handoff?.unresolved.split(/\r?\n/).map((x) => x.replace(/^[-・]\s*/, '').trim()).filter(Boolean) ?? []), ...todo])}

## 專案邊界

**不可跨過**

${list(p.bounds.never)}

**AI 可自由發揮**

${list(p.bounds.free)}

**已確認規則**

${list(p.bounds.rules)}

## 角色、風格、字體

- 角色：${p.noCharacters ? '不使用角色' : p.snapshot.characters.map((c) => `${c.name}（${c.role}；${c.gender ? GENDERS[c.gender] : '還沒指定性別'}；聲音 ${c.voice ? (c.voice.source === 'record' ? '自己錄音' : c.voice.speaker.startsWith(DESIGNED) ? '自己設計的聲音' : c.voice.speaker) : '還沒指定'}；${c.forbid || '無禁止事項'}）`).join('、') || '尚未選取'}
- 風格：${p.snapshot.style ? `${p.snapshot.style.name}（${p.snapshot.style.look}）` : '尚未選取'}
- 字體：${fonts ? `標題 ${fonts.title.name}、內文 ${fonts.body.name}、數字 ${fonts.number.name}` : '尚未選取'}

## 講稿（${p.finalized ? `已定稿 ${p.finalizedAt ? localTime(p.finalizedAt) : ''}` : '尚未定稿'}）

${p.chapters.map((c) => { const L = p.shots.filter((s) => s.chapterId === c.id); return L.length ? `### ${c.name}\n\n${L.map((s) => `**${s.id}** ${s.narration || '（沒有旁白）'}`).join('\n\n')}` : ''; }).filter(Boolean).join('\n\n') || '還沒有講稿。'}

## 分鏡

共 ${p.shots.length} 個，全長 ${clock(totalMs(p.shots))}。已審核 ${count('approved')}、待修改 ${count('needs_changes')}、待審核 ${count('pending')}。

| 序號 | 時間 | 版面 | 主題 | 說明與素材 | 畫面文字 | 角色 | 狀態 |
|---|---|---|---|---|---|---|---|
${T.map(({ shot: s, start, end }) => `| ${s.id} | ${clock(start)}–${clock(end)} | ${layoutName(s.layout)} | ${cell(s.summary)} | ${cell([s.note, s.advice?.idea && `呈現方式：${s.advice.idea}`].filter(Boolean).join('；'))} | ${cell(s.overlayText.join('／'))} | ${cell(s.characters.map((c) => `${who.get(c.characterId) ?? c.characterId}（${poseText(c)}）`).join('、'))} | ${STATUS_NAMES[s.storyboardStatus]} |`).join('\n')}

## 人聲與畫面

樣片（前 60 秒，共 ${L.length} 個分鏡）：${p.sample.passed && !p.sample.stale ? `已通過（${p.sample.passed.by}，${localTime(p.sample.passed.at)}）` : '尚未通過'}

| 序號 | 人聲 | 畫面 |
|---|---|---|
${p.shots.map((s) => { const v = s.media.voice, c = s.media.picture; return `| ${s.id} | ${v ? `第 ${v.version} 版，${seconds(v.ms)}，${ALIGN_NAMES[alignState(s)]}` : s.narration.trim() ? '尚未製作' : '沒有旁白'} | ${s.visualType !== 'animation' ? `${VISUAL_NAMES[s.visualType]}，${clipProblem(s) || cell(s.media.clip!.file)}` : isPage(s) ? `${layoutName(s.layout)}（導演台排版）` : c ? `第 ${c.version} 版${c.stale ? '，分鏡已改，需要重做' : ''}` : '尚未製作'} |`; }).join('\n')}

${p.readings.length ? `破音字（Azure 與 BreezyVoice 會套用）：${p.readings.map((r) => `${r.word}（${r.zhuyin}）`).join('、')}\n\n` : ''}## 成片與章節檢查

- 成片：${film ? `\`renders/${film.file}\`（${localTime(film.at)}，${seconds(film.ms)}，${film.spec.height === 2160 ? '4K' : '1080p'} ${film.spec.fps} fps）${film.stale ? '**，導出後內容又有變動**' : ''}` : '尚未導出'}
${parts.map((c) => `- 章節「${c.name}」：${look(c.id)}`).join('\n')}

## 校對台

- 校對：已審核 ${proof('approved')}、待修改 ${proof('needs_changes')}、待審核 ${proof('pending')}
- 定版：${final ? `\`renders/${final.file}\`（${localTime(final.at)}）${final.stale ? '**，導出後內容又有變動**' : ''}` : '尚未導出'}
- 背景音樂：${p.music.pick ? `${cell(p.music.pick.name)}，從頭到尾循環播放${p.music.db ? `，音量 ${p.music.db > 0 ? '+' : ''}${p.music.db} dB` : ''}` : '沒有'}

| 序號 | 校對 | 人聲 | 畫面 | 音效 |
|---|---|---|---|---|
${p.shots.map((s) => { const t = (k: TrackKind) => { const { active, list } = s.media.tracks[k], v = list.find((x) => x.version === active); return v ? cell(`v${v.version}：${v.text}`) : '—'; }; return `| ${s.id} | ${STATUS_NAMES[s.proofStatus]} | ${t('voice')} | ${t('picture')} | ${t('sfx')} |`; }).join('\n')}

## 求證紀錄

${p.shots.flatMap((s) => s.sources.map((x) => `- **${s.id}** ${x.claim || '（未填說法）'}：${x.verifiedByHuman ? `已求證（${x.verifiedBy}，${x.checkedAt ? localTime(x.checkedAt) : ''}）` : '**尚未求證**'}${x.url ? `\n  - 出處：<${x.url}>` : ''}${x.quote ? `\n  - 原文：${x.quote.replace(/\r?\n/g, ' ')}` : ''}${x.calc ? `\n  - 換算：${x.calc}` : ''}`)).join('\n') || '沒有需要求證的內容。'}

## 檔案位置

相對於專案資料夾：

- 原始文稿、講稿與求證紀錄：\`script.json\`
- 分鏡表：\`storyboard.json\`
- 角色、風格、字體快照：\`snapshot/\`
- 素材：\`assets/\`（${p.assets.length} 個檔案）
- 專案版本：\`versions/\`（只記錄設定與檔案參照，不要移動 \`shots/\` 裡的檔案）
- 各分鏡的人聲、動畫與剪輯設定：\`shots/<序號>/\`（採用版本記在 \`mix.json\`）
- 樣片、章節、成片與定版：\`renders/\`
- 修改單與自動檢查結果：\`proof.json\`（附上的截圖在 \`proof/\`）
`;
}
