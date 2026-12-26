// 前後端共用的資料型別。PROJECT_SCHEMA 是專案、版本與範本檔的格式，有變動時要在 shared/page.ts（分鏡）與 server/upgrade.ts（聲音）加上升級步驟
import type { Line } from './lines.ts';
export const SCHEMA = 1, PROJECT_SCHEMA = 3;

export type ReviewStatus = 'pending' | 'needs_changes' | 'approved';
export type VisualType = 'animation' | 'screen_recording' | 'image';
export type ProjectType = '專業知識教學' | '工作宣導片' | '系統操作教學片';

export interface SourceRef {
  id: string;
  /** 旁白或畫面中的說法，例：「約 38 倍」 */
  claim: string;
  url: string;
  /** 原文摘句 */
  quote: string;
  /** 由原文換算時的算式 */
  calc: string;
  checkedAt?: string;
  verifiedByHuman: boolean;
  verifiedBy?: string;
}

export interface Chapter { id: string; name: string }
/** 第 1 版專案的動態細節；現在併入「說明與素材」 */
export interface Motion { subject: string; from: string; to: string; how: string }
/** 一個分鏡就是一頁簡報。animation 與 text_animation 的動畫由 AI 寫程式，其餘由導演台直接排版 */
export type Layout = 'title' | 'list' | 'text_animation' | 'animation' | 'table' | 'chart' | 'steps' | 'image' | 'screen';
export type ChartKind = 'bar' | 'line' | 'pie';
/** 一個版面要顯示的文字：一行一項，表格與圖表用 | 分欄 */
export interface PageText { layout: Layout; chart: ChartKind; lines: string[] }
/** AI 選這個版面的理由、呈現方式、還缺的資料與備選版面 */
export interface Advice { why: string; idea: string; lack: string; other: PageText | null }
export interface AudioPick { id: string; name: string }
/** 整部片的背景音樂；從片頭播到片尾，播完自動從頭接續。db 是音量調整，0 是預設大小 */
export interface Music { pick: AudioPick | null; db: number }
/** 在某個時刻播放的音效。綁在旁白的某個字上，重做人聲或對齊後仍跟著同一個字；shift 是和那個字相差的毫秒數。沒有綁定，或字已經不在旁白裡時，用 at（從分鏡開頭算起的毫秒數） */
export interface SfxCue { id: string; name: string; db: number; at: number; word?: { pos: number; text: string; shift: number }; /** AI 選它的理由 */ why?: string }

/** 一段講稿就是一個分鏡；編號建立後不變，移動順序也不改 */
export interface Shot {
  id: string;
  chapterId: string;
  narration: string;
  sources: SourceRef[];
  /** null 表示依旁白字數估算 */
  durationMs: number | null;
  /** 由版面決定，不能單獨修改 */
  visualType: VisualType;
  /** 主題：這一頁要講的一件事 */
  summary: string;
  /** 說明與素材：重點、數據、表格文字或想要的感覺。只由使用者填寫，AI 不會更動 */
  note: string;
  /** auto 表示還沒決定，由 AI 建議 */
  layout: Layout | 'auto';
  chart: ChartKind;
  /** 畫面文字；格式和 PageText 的 lines 相同 */
  overlayText: string[];
  advice: Advice | null;
  /** 第 1 版專案原本的內容；用來判斷以前做好的動畫是否仍相符 */
  old?: { motion: Motion; overlayText?: string[] };
  characters: CastPick[];
  /** null 表示還沒設計；空陣列表示設計過，決定不用 */
  sfx: SfxCue[] | null;
  storyboardStatus: ReviewStatus;
  proofStatus: ReviewStatus;
  reason: string;
  /** 成片校對「待修改」的原因 */
  proofReason?: string;
  /** 校對通過時的內容；之後有任何變動就自動退回待審核 */
  proofHash?: string;
  /** AI 撰寫動畫時參考的範本動畫 */
  component?: string;
  /** 目前採用的人聲與動畫；存在各分鏡資料夾的 mix.json */
  media: ShotMedia;
}

/* ---------- 人聲與動畫 ---------- */
export type VoiceSource = 'record' | 'local' | 'cloud';
/** speaker：本機 TTS 的聲音，或 Azure 的音色代號；自己錄音時為空字串 */
export interface VoiceChoice { source: VoiceSource; speaker: string }
/** 破音字：指定某個詞的注音，每個字以空格分開 */
export interface Reading { word: string; zhuyin: string }
/** 旁白第 pos 個字在聲音的第 at 毫秒開始 */
export interface Anchor { pos: number; at: number }
/** 可以各自修改、各自切換版本的三個軌道 */
export type TrackKind = 'voice' | 'picture' | 'sfx';
/** 這一版怎麼來的；舊專案沒有這些欄位 */
export interface TakeFrom { by?: 'human' | 'ai'; orderId?: string; /** 製作花了多久（毫秒），用來估計下一次 */ took?: number }
/** 內建角色的手勢；none 是不做手勢 */
export type Gesture = 'point' | 'open' | 'remind' | 'think' | 'wave' | 'none';
/** 分鏡中的角色。沒有 gesture 就依表情與旁白自動加上手勢 */
export interface CastPick { characterId: string; expression: string; gesture?: Gesture; /** 姿勢的名稱；沒有就用表情的圖 */ pose?: string; /** 說到某個詞時換姿勢；pose 空白表示換回表情的圖 */ turns?: Turn[] }
export interface Turn { word: { pos: number; text: string }; pose: string }
export interface VoiceTake extends TakeFrom {
  /** 讀取專案時依聲音檔算出的嘴巴開合，不存檔 */
  talk?: string;
  note?: string;
  /** 這一版的人聲音量 */
  db?: number;
  version: number; file: string; source: VoiceSource | 'import'; speaker: string;
  /** 產生這份人聲時的旁白；和目前旁白不同就失效 */
  narration: string;
  /** 產生時套用的指定讀音；只有 Azure 與 BreezyVoice 使用 */
  readings?: Reading[];
  ms: number; createdAt: string;
  /** 人工標記；自動對齊不會改動它 */
  marks: Anchor[];
  auto: Anchor[];
  /** 語音辨識聽到的內容，用來提醒可能唸錯的地方 */
  check: { match: number; wrong: string; heard: string } | null;
}
export interface PictureTake extends TakeFrom {
  /** 製作時的螢幕文字與分鏡長度；切換版本時一起恢復 */
  overlayText?: string[]; durationMs?: number | null;
  version: number; file: string; inputHash: string; createdAt: string; model: string; note: string;
  /** 動畫用來對時的詞 */
  cues: string[];
  /** AI 多次修正後仍存在的文字排版問題，例如重疊；要由人決定修改或重做 */
  issues?: string[];
}
/** 螢幕錄影或圖片的剪輯設定；不改動原始檔。x、y、w、h 是佔 16:9 畫面的比例（0～1） */
export interface ClipZoom { at: number; to: number | null; x: number; y: number; w: number; h: number }
export interface ClipMark extends ClipZoom { kind: 'box' | 'text' | 'cover'; text: string }
export interface Clip {
  file: string; kind: 'video' | 'image'; width: number; height: number; srcMs: number; /** 錄影檔有沒有聲音 */ sound: boolean;
  start: number; end: number;
  /** 比分鏡短時：hold 停在最後一格；speed 微調速度（最多 ±10%） */
  fit: 'hold' | 'speed';
  keepSound: boolean; zooms: ClipZoom[]; marks: ClipMark[];
}
/** 音量調整，單位分貝；0 是預設大小。clip 是錄影原音 */
export interface Sound { voice: number; clip: number }
export interface Track<T> { active: number; versions: T[] }
interface SettingTake extends TakeFrom { version: number; /** 空字串表示修改前原本的設定 */ createdAt: string; note: string }
export interface ClipTake extends SettingTake { clip: Clip; db: number; durationMs?: number | null }
export interface SfxTake extends SettingTake { cues: SfxCue[] }
/** 由導演台排版的畫面 */
export interface PageTake extends SettingTake { layout: Layout; chart: ChartKind; summary: string; overlayText: string[]; durationMs: number | null }
export interface Mix { schema: number; voice: Track<VoiceTake>; picture: Track<PictureTake>; clip?: Clip | null; sound?: Sound; /** 剪輯與音效的歷次設定；目前採用的仍記在 clip、sound 與分鏡表 */ clips?: Track<ClipTake>; pages?: Track<PageTake>; sfx?: Track<SfxTake> }
/** 給畫面顯示的版本清單；bad 是不能切換的原因，空字串表示可以切換 */
export interface TakeInfo { version: number; at: string; by: 'human' | 'ai'; text: string; note: string; bad: string }
export type TrackList = Record<TrackKind, { active: number; list: TakeInfo[] }>;
export interface ShotMedia { tracks: TrackList; voice: (VoiceTake & { stale: boolean }) | null; picture: (PictureTake & { stale: boolean }) | null; clip: Clip | null; sound: Sound }

/** auto 是一鍵製作，依序執行其他四種，並請 AI 設計音效；它的 items 是步驟，不是分鏡 */
export type TaskKind = 'voice' | 'align' | 'picture' | 'check' | 'auto';
export interface TaskItem { id: string; state: 'waiting' | 'running' | 'done' | 'error' | 'cancelled'; step: string; error: string }
export interface MediaTask { id: string; folder: string; kind: TaskKind; /** 由哪一張修改單開始 */ orderId?: string; items: TaskItem[]; state: 'running' | 'done' | 'cancelled'; startedAt: number; ms: number }

/* ---------- 輸出影片 ---------- */
/** final 是全部校對通過後的定版 */
export type RenderTarget = 'sample' | 'chapter' | 'film' | 'final';
export interface OutputSpec { height: 1080 | 2160; fps: 30 | 60; /** burn 燒入畫面、srt 另存字幕檔 */ subs: 'burn' | 'srt' | 'none' }
/** 影片裡每一章的時間範圍；stale 表示輸出後內容又變動。樣片的 chapterId 是空字串 */
export interface RenderPart { chapterId: string; start: number; end: number; hash: string; stale: boolean }
export interface Render { id: string; target: RenderTarget; file: string; srt: string | null; at: string; ms: number; size: number; spec: OutputSpec; /** 1 表示字幕選項是在預設改成燒入畫面之後選的 */ picked?: 1; parts: RenderPart[]; stale: boolean }
/** 章節檢查的結果；stale 表示檢查後內容又變動 */
export interface ChapterReview { status: ReviewStatus; reason: string; at: string; by: string; stale: boolean }
export interface RenderItem { id: string; state: 'waiting' | 'running' | 'done' | 'reused' | 'error'; done: number; frames: number }
export interface RenderTask {
  id: string; folder: string; target: RenderTarget; chapterId: string; spec: OutputSpec; workers: number;
  state: 'running' | 'paused' | 'done' | 'error' | 'cancelled'; step: string; error: string; items: RenderItem[]; startedAt: number; ms: number;
}
export interface RenderInfo { tasks: RenderTask[]; /** 專案所在磁碟的剩餘空間 */ free: number; autoWorkers: number; ffmpeg: string }

/* ---------- 校對台 ---------- */
export interface Region { x: number; y: number; w: number; h: number }
/** 修改單確認後要寫入的內容；只會有勾選的軌道 */
export interface ChangeSet {
  voice?: { db: number; redo: boolean };
  /** instruction 有內容時，由 AI 依它改寫動畫 */
  picture?: { instruction: string; overlayText?: string[]; layout?: Layout; chart?: ChartKind; durationMs?: number | null; clip?: Clip; db?: number };
  sfx?: { cues: SfxCue[] };
}
export interface ChangeOrder {
  id: string; at: string; shotId: string; /** 以前的修改單可能包含音樂；現在音樂是整部片的設定 */ tracks: (TrackKind | 'music')[];
  /** 使用者說明時停在分鏡的第幾毫秒 */
  atMs: number; region?: Region; screenshot?: string;
  instruction: string; model: string;
  /** AI 說明改了什麼，以及超出這次範圍、需要另外處理的事 */
  summary: string; outside: string;
  items: { track: TrackKind | 'music'; name: string; before: string; after: string }[];
  effects: string[]; estimateMs: number;
  set: ChangeSet;
  /** 提出修改單時的分鏡內容；之後分鏡又改過，這張單就不能套用 */
  base: string;
  state: 'draft' | 'accepted' | 'rejected' | 'applied';
  /** 已經完成的部分；中途失敗時從這裡接續 */
  done: ('set' | 'voice' | 'picture')[];
  error: string;
  /** 只在讀取時計算 */
  stale?: boolean;
}
export type CheckKind = 'program' | 'voice' | 'picture' | 'fact';
export interface ProofFinding { id: string; kind: CheckKind; track: TrackKind; /** 分鏡內的時間；null 表示整個分鏡 */ at: number | null; problem: string; suggestion: string; sure: '高' | '中' | '低'; done: boolean }
/** skipped 是這次沒有檢查的項目與原因；stale 表示檢查後內容又變動 */
export interface ShotCheck { at: string; findings: ProofFinding[]; skipped: string[]; ai: boolean; stale: boolean }

/** 留言記在分鏡內的時間點，調整順序後仍跟著分鏡 */
export interface Note { id: string; shotId: string; offsetMs: number; text: string; at: string; done: boolean }
export interface Sample { passed: { at: string; by: string } | null; /** 通過後內容又變動 */ stale: boolean; notes: Note[] }

/** 配樂與音效確認過了 */
export type SoundPass = Omit<Sample, 'notes'>;

export interface Bounds { never: string[]; free: string[]; rules: string[] }

/** 用圖片的表情，說話與眨眼時疊在原圖上的部分：閉眼、閉嘴、嘴巴微開、嘴巴張開、嘟嘴 */
export type Move = 'blink' | 'shut' | 'small' | 'wide' | 'round';
/** 手勢的圖：手臂與它投在身上的陰影，l 是畫面左側、r 是右側 */
export type ArmPic = `${Exclude<Gesture, 'none'>}-${'l' | 'r'}${'' | '-shade'}`;
export type Moves = Partial<Record<Move | ArmPic, string>>;
export type Expression = { name: string; base: string; image?: string; /** 只有用圖片時才有；沒有的部分維持原圖 */ moves?: Moves; fit?: Fit };
/** 圖片的寬、高，以及人物實際佔的範圍（左、上、右、下）與腳底中央的 x，單位是像素；全身人物用它決定大小與站的位置 */
export type Fit = [number, number, number, number, number, number, number];
/** 姿勢：一張完整的人物圖。use 是適用時機，AI 依它挑選 */
export interface CastPose { name: string; use: string; image: string; moves?: Moves; fit?: Fit }
/** any：吉祥物、機器人等不分性別的角色 */
export type Gender = 'male' | 'female' | 'any';
export type HairStyle = 'crop' | 'short' | 'side' | 'curly' | 'bob' | 'long' | 'pony' | 'bun';
export type Wear = 'suit' | 'cardigan' | 'shirt' | 'hoodie' | 'tee';
export type Glasses = 'round' | 'square';
/** 內建角色的造型。以前建立的角色只有顏色與 long，其餘由 fullLook 補上 */
export interface Look { skin: string; hair: string; coat: string; shirt: string; long: boolean; style?: HairStyle; wear?: Wear; glasses?: Glasses; lash?: boolean }
/** 用提示詞製作圖片時選的畫風與比例；之後補做其他姿勢時才會一致，不影響畫面 */
export interface Art { kind: '2d' | '3d'; build: 'q' | 'normal' }
export interface Character {
  id: string; name: string; role: string; desc: string; forbid: string;
  look: Look;
  expressions: Expression[];
  /** 全身人物：放大並站在字幕上方。沒有就是半身，貼齊畫面底部 */
  body?: 'full';
  /** 自己上傳的姿勢圖；和表情分開選 */
  poses?: CastPose[];
  art?: Art;
  /** 以前建立的角色可能還沒指定；沒有指定聲音時不能由程式產生人聲 */
  gender?: Gender;
  voice?: VoiceChoice;
}
export interface Palette { main: string; light: string; deep: string; paper: string; accent: string; ink: string; good: string; bad: string }
export interface Style {
  id: string; name: string; use: string; palette: Palette;
  look: string; light: string; camera: string; transition: string; rhythm: string; forbid: string;
}
export interface Font { id: string; name: string; family: string; license: string; file?: string }
export interface AudioItem {
  id: string; kind: 'music' | 'sfx'; name: string; mood: string; seconds: number;
  bpm: number | null; file: string; sourceUrl: string; license: string;
}
export interface Library { characters: Character[]; styles: Style[]; fonts: Font[]; audio: AudioItem[]; /** 1 表示已經把原本的聲音換成 BreezyVoice；只換一次 */ voices?: 1 }
export type LibraryKind = Exclude<keyof Library, 'voices'>;

export interface FontSet { title: Font; body: Font; number: Font }
export interface Snapshot { characters: Character[]; style: Style | null; fonts: FontSet | null }

export interface Finding { rule: string; ids: string[]; problem: string; suggestion: string }
export interface Handoff { at: string; step: StepKey; next: string; unresolved: string }

/** 使用者的原始文稿，和分鏡的旁白分開保存 */
export interface Manuscript { text: string; savedAt: string; /** 已經產生成分鏡的部分（從開頭算起）；null 表示還沒產生過 */ used: string | null }
export interface Project {
  schema: number;
  /** 資料夾名稱，同時是這個專案的識別 */
  folder: string;
  path: string;
  name: string;
  type: ProjectType;
  aspect: '16:9';
  createdAt: string;
  updatedAt: string;
  bounds: Bounds;
  /** 素材（錄影、圖片、截圖）不得送往雲端 AI */
  keepAssets: boolean;
  /** 這個專案的破音字 */
  readings: Reading[];
  noCharacters: boolean;
  snapshot: Snapshot;
  /** 全域設定已改，和專案快照不同的項目 */
  outdated: string[];
  /** 匯入的字體缺少的字 */
  missingGlyphs: { font: string; chars: string }[];
  /** null 表示還沒儲存過文稿 */
  manuscript: Manuscript | null;
  chapters: Chapter[];
  shots: Shot[];
  music: Music;
  finalized: boolean;
  finalizedAt: string | null;
  aiCheck: { at: string; textHash: string; findings: Finding[] } | null;
  /** 目前講稿文字的雜湊，用來判斷 AI 檢查結果是否過期 */
  textHash: string;
  handoff: Handoff | null;
  sample: Sample;
  soundPass: SoundPass;
  assets: { name: string; size: number }[];
  /** 每個目標最新的輸出 */
  renders: Render[];
  reviews: Record<string, ChapterReview>;
  orders: ChangeOrder[];
  checks: Record<string, ShotCheck>;
  /** 從範本帶入、給 AI 參考的動畫 */
  components: Component[];
}
export interface ProjectSummary {
  folder: string; name: string; type: string; updatedAt: string; shotCount: number; totalMs: number;
  doneSteps: number; next: StepKey | null; style: Style | null; first: Shot | null; characters: Character[]; error?: string;
}

export type StepKey = 'characters' | 'style' | 'fonts' | 'script' | 'storyboard' | 'sample' | 'sound' | 'export' | 'chapters' | 'proof';

/* ---------- AI ---------- */
export type ProviderId = 'claude-api' | 'ollama';
export type ProviderState = 'ok' | 'login' | 'none' | 'down' | 'quota' | 'checking';
export type Effort = 'low' | 'medium' | 'high' | 'xhigh' | 'max';
export interface Model { id: string; name: string; /** 可選的思考程度；本機模型只有 low（不思考）與 max（深入思考） */ efforts: Effort[] }
export interface Provider {
  id: ProviderId; name: string; method: 'API KEY' | '本機'; note: string;
  state: ProviderState; detail: string; checkedAt: string | null; models: Model[];
  /** API KEY 末四碼 */
  keyTail?: string;
}
export interface AiChoice { provider: ProviderId; model: string; effort: Effort }
export type AiTask = 'script' | 'storyboard' | 'review' | 'animation';
export interface Settings {
  schema: number;
  projectsRoot: string;
  /** 1 表示已經檢查過早期版本的專案位置，之後不再自動更換 */
  home?: 1;
  reviewer: string;
  ollamaUrl: string;
  ai: AiChoice;
  /** 沒有指定的工作使用 ai */
  tasks: Partial<Record<AiTask, AiChoice>>;
  /** 預設人聲 */
  voice: VoiceChoice;
  /** Azure Speech 資源所在的區域；金鑰另外存在 Windows 認證管理員 */
  azureRegion: string;
  /** 模型的存放位置 */
  modelsRoot: string;
  /** 只問一次的事：paid 同意使用依用量計費的 Claude；asr 為 false 表示不下載語音辨識 */
  agreed?: { paid?: boolean; asr?: boolean };
}

/** 雲端 TTS（Azure Speech）的連線狀態與可用音色 */
export interface CloudState { state: ProviderState; detail: string; checkedAt: string | null; region: string; keyTail?: string; voices: { id: string; name: string; note: string; gender: 'male' | 'female'; accent: Accent }[] }
/** 口音：台灣、普通話、地方口音、自己設計的聲音 */
export type Accent = 'tw' | 'cn' | 'dialect' | 'mine';

/* ---------- 模型管理 ---------- */
export type ModelState = 'none' | 'down' | 'paused' | 'broken' | 'ok';
export interface ModelInfo {
  id: string; kind: 'tts' | 'asr'; /** 執行方式：Python 套件；在 Chrome 內用顯示卡執行；design 也用 Python，負責設計聲音，並用設計好的聲音唸旁白 */ engine: 'python' | 'chrome' | 'design'; name: string; use: string; lang: string; gpu: string; license: string; url: string; version: string;
  /** 大小一律為位元組 */
  modelBytes: number; runtimeDownload: number; runtimeBytes: number;
  state: ModelState; linked: boolean; path: string;
  runtime: { state: 'none' | 'ok' | 'broken'; linked: boolean; path: string };
  /** 模型與執行套件都就緒 */
  ready: boolean;
  progress: { step: string; done: number; total: number } | null;
  error: string;
  /** 還需要的硬碟空間 */
  need: number;
  /** 移除時會釋出的空間 */
  frees: number;
}
export interface ModelsState { root: string; free: number; models: ModelInfo[]; speakers: { id: string; /** 顯示的名稱；沒有時用 id */ name?: string; note: string; gender: 'male' | 'female'; accent: Accent; engine: ModelInfo['engine']; /** 自己設計的聲音：當初的描述 */ desc?: string }[] }

export type JobInput =
  | { kind: 'draft'; topic: string; audience: string; goal: string; seconds: number; reference: string }
  | { kind: 'rewrite'; id: string; note: string }
  | { kind: 'plan'; ids: string[]; note: string }
  /** 把貼上的文稿切成分鏡，同時決定每個分鏡的版面 */
  | { kind: 'split'; text: string; note: string; /** true 取代目前的講稿與分鏡，false 加在最後 */ replace: boolean }
  | { kind: 'check' }
  | { kind: 'sources'; id: string }
  /** 設計音效的時刻；ids 是要設計的分鏡，原有的音效會被取代 */
  | { kind: 'sfx'; ids: string[]; note: string }
  | { kind: 'revise'; id: string; tracks: TrackKind[]; note: string; at: number; region: Region | null; screenshot: string };

export interface PlanProposal {
  id: string; summary: string; layout: Layout; chart: ChartKind; overlayText: string[]; advice: Advice;
  /** 說明中指定、專案素材裡有的檔名 */
  file: string;
  characters: CastPick[];
}
/** 從文稿切出的一個分鏡；narration 是原文，note 是文稿中不唸出來的素材 */
export type SplitShot = Omit<PlanProposal, 'id'> & { narration: string; note: string; /** 組成旁白的句子；預覽時可以把其中幾句改成不唸 */ lines: Line[] };
export interface SourceProposal { claim: string; url: string; quote: string; link: LinkCheck }
export type JobResult =
  | { kind: 'draft'; chapters: { name: string; paragraphs: { text: string; claims: string[] }[] }[]; notes: string }
  | { kind: 'rewrite'; id: string; before: string; after: string; why: string }
  | { kind: 'plan'; plans: PlanProposal[] }
  | { kind: 'split'; replace: boolean; chapters: { name: string; shots: SplitShot[] }[]; /** 判斷為標題等不唸出來的文字 */ skipped: string[]; /** 提醒，以及它說的是第幾個分鏡（從 0 算） */ notes: { text: string; shots: number[] }[] }
  | { kind: 'check'; findings: Finding[] }
  | { kind: 'sources'; id: string; sources: SourceProposal[]; note: string }
  | { kind: 'sfx'; shots: { id: string; cues: SfxCue[] }[] }
  | { kind: 'revise'; order: ChangeOrder };
export interface Job {
  id: string; folder: string; input: JobInput; choice: AiChoice;
  state: 'running' | 'done' | 'error' | 'cancelled';
  startedAt: number; ms: number; /** 分段處理時，目前做到哪裡 */ step: string; outputTokens: number; error: string; result: JobResult | null; applied: boolean;
}
export interface LinkCheck { ok: boolean; status: string; quoteFound: boolean | null }

export type ShotPatch = Partial<Pick<Shot, 'summary' | 'note' | 'layout' | 'chart' | 'overlayText' | 'advice' | 'characters' | 'durationMs'>>;

/** 專案的所有修改都經由這些動作，由後端檢查規則後才寫入 */
export type Op =
  | { op: 'meta'; name: string; type: ProjectType }
  | { op: 'bounds'; key: keyof Bounds; items: string[] }
  | { op: 'readings'; items: Reading[] }
  | { op: 'pickCharacters'; ids: string[]; none: boolean }
  | { op: 'pickStyle'; id: string }
  | { op: 'pickFonts'; title: string; body: string; number: string }
  /** character：只更新這個角色 */
  | { op: 'refreshSnapshot'; character?: string }
  | { op: 'chapters'; items: Chapter[] }
  | { op: 'addShot'; chapterId?: string }
  | { op: 'manuscript'; text: string }
  /** 清空講稿及分鏡，清空前自動存一個專案版本 */
  | { op: 'clearScript' }
  | { op: 'pasteScript'; text: string; /** true 取代目前的講稿與分鏡，否則加在最後 */ replace?: boolean }
  | { op: 'deleteShot'; id: string }
  | { op: 'moveShot'; id: string; to: number }
  | { op: 'splitShot'; id: string; at: number }
  | { op: 'narration'; id: string; text: string }
  | { op: 'finalize'; on: boolean }
  | { op: 'shot'; id: string; patch: ShotPatch }
  | { op: 'sources'; id: string; sources: SourceRef[] }
  | { op: 'verify'; id: string; sourceId: string; on: boolean }
  | { op: 'status'; id: string; status: ReviewStatus; reason?: string }
  | { op: 'statuses'; ids: string[]; status: ReviewStatus; reason?: string }
  | { op: 'applyJob'; jobId: string; ids?: string[]; /** 切分鏡時改成不唸的句子：「第幾個分鏡-第幾句」，都從 0 算 */ mute?: string[] }
  | { op: 'marks'; id: string; version: number; marks: Anchor[] }
  | { op: 'note'; shotId: string; offsetMs: number; text: string }
  | { op: 'noteDone'; id: string; on: boolean }
  | { op: 'deleteNote'; id: string }
  | { op: 'passSample'; on: boolean }
  | { op: 'passSound'; on: boolean }
  | { op: 'clip'; id: string; clip: Clip | null }
  | { op: 'sound'; id: string; sound: Sound }
  | { op: 'music'; music: Music }
  /** 換掉這些分鏡的音效；把音效移到別的分鏡時，兩個分鏡一起送出 */
  | { op: 'sfx'; items: { id: string; cues: SfxCue[] }[] }
  | { op: 'chapterStatus'; id: string; status: ReviewStatus; reason?: string }
  | { op: 'privacy'; keepAssets: boolean }
  | { op: 'component'; id: string; component: string }
  | { op: 'proofStatus'; id: string; status: ReviewStatus; reason?: string }
  | { op: 'take'; id: string; track: TrackKind; version: number }
  | { op: 'dropOrder'; id: string }
  | { op: 'finding'; shotId: string; id: string; done: boolean }
  | { op: 'handoff'; next: string; unresolved: string };

/* ---------- 範本 ---------- */
export type TemplatePart = 'style' | 'fonts' | 'characters' | 'bounds' | 'structure' | 'animations' | 'audio';
/** 範本裡的動畫程式；只給 AI 參考，不會直接執行 */
export interface Component { id: string; name: string }
export interface SkeletonShot {
  /** 第幾個章節，從 0 開始 */
  chapter: number;
  layout: Layout | 'auto'; chart: ChartKind; summary: string; /** AI 建議的呈現方式 */ idea: string; /** 只有第 1 版範本的動態細節會放在這裡；匯出時不含說明 */ note: string; durationMs: number | null;
  characters: CastPick[]; /** 只有以前的範本有；音效跟著旁白，換了旁白就要重新設計 */ sfx?: string;
  /** 對應 animations 的第幾個；-1 表示沒有 */
  animation: number;
}
/** 範本檔裡的 template.json。file 與 image 都是範本檔內的路徑 */
export interface Template {
  kind: 'director-template'; schema: number; name: string; note: string; type: ProjectType; createdAt: string;
  style?: Style; fonts?: FontSet; characters?: Character[]; noCharacters?: boolean; bounds?: Bounds;
  structure?: { chapters: string[]; shots: SkeletonShot[] };
  animations?: { name: string; file: string }[];
  audio?: AudioItem[];
  /** 整部片的背景音樂；id 對應 audio */
  music?: { id: string; db: number };
}
export interface TemplateInfo {
  id: string; builtin: boolean; name: string; note: string; type: ProjectType; createdAt: string; size: number;
  style?: Style; fonts?: { name: string; file: boolean }[]; characters?: { name: string; role: string }[]; noCharacters?: boolean; bounds?: Bounds;
  structure?: { chapters: string[]; shots: number }; animations?: string[]; audio?: { name: string; kind: AudioItem['kind']; file: boolean; license: string }[];
  /** 無法讀取的原因 */
  error?: string;
}
export interface ExportRequest { folder: string; name: string; note: string; parts: TemplatePart[]; /** 附上字體檔、音檔 */ fontFiles: boolean; audioFiles: boolean }
/** notes 是套用後需要人處理的事 */
export interface Applied { project: Project; notes: string[] }

/* ---------- 專案版本 ---------- */
export interface VersionInfo { id: string; name: string; note: string; at: string; /** 套用範本或還原前自動儲存 */ auto: boolean; shots: number; ms: number; approved: number; proofed: number; /** 和目前內容相同 */ same: boolean; error?: string }
export interface DiffItem { name: string; before: string; after: string }
export interface ShotDiff { id: string; state: 'added' | 'removed' | 'changed'; title: string; items: DiffItem[] }
export interface VersionDiff { project: DiffItem[]; shots: ShotDiff[]; /** 沒有變動的分鏡數量 */ same: number }

export interface AppState { version: string; /** 找得到算圖用的瀏覽器 */ browser: boolean; settings: Settings; providers: Provider[]; library: Library; dataDir: string; rootWarning: string; models: ModelsState; cloud: CloudState }
