// 每項工作交給哪一個 AI：品質優先；免費的本機做得好就用本機，做不好的才用 Claude
import type { AiChoice, AiTask, Provider, Settings } from './types.ts';

/** 本機小模型做不好、直接影響畫面品質的工作 */
export const HEAVY: AiTask[] = ['storyboard', 'animation'];
/** 目前可以使用的 Claude。API KEY 會依用量計費，要先同意過一次 */
export function claudeFor(s: Settings, providers: Provider[]): AiChoice | null {
  return s.agreed?.paid && providers.some((p) => p.id === 'claude-api' && p.state === 'ok') ? { provider: 'claude-api', model: 'claude-opus-5-6', effort: 'medium' } : null;
}
/** 自己指定的優先；沒有指定時，影響品質的工作自動改用 Claude */
export function pickAi(s: Settings, providers: Provider[], task: AiTask): { choice: AiChoice; auto: boolean } {
  const set = s.tasks[task]; if (set) return { choice: set, auto: false };
  const better = HEAVY.includes(task) && s.ai.provider === 'ollama' ? claudeFor(s, providers) : null;
  return better ? { choice: better, auto: true } : { choice: s.ai, auto: false };
}
/** 用 Claude API 做一個動畫大約的費用（美元），依實際製作三個分鏡的用量估算 */
export const PRICE = [0.2, 0.5] as const;
