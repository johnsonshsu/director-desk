// 製作角色圖片的提示詞：由使用者複製到 ChatGPT 產生圖片，再把圖片放回導演台。
// 只依角色設定組出文字，不連線也不使用 AI
import type { Art, Character, Move } from './types.ts';

export const ART_KINDS: Record<Art['kind'], string> = { '3d': '3D 立體', '2d': '2D 插畫' };
export const ART_BUILDS: Record<Art['build'], string> = { q: 'Q 版（頭大身體小）', normal: '一般比例' };
export const ART: Art = { kind: '3d', build: 'q' };

export interface Action { name: string; use: string; /** 畫面上的動作 */ how: string }
/** 常用的動作。角色站在畫面右側，所以指向畫面左邊 */
export const ACTIONS: Action[] = [
  { name: '揮手打招呼', use: '開場打招呼、結尾道別時用', how: '一隻手舉到肩膀旁邊揮手打招呼，另一隻手自然放下，表情開朗' },
  { name: '指向畫面', use: '解說畫面中的圖表、流程時用', how: '伸出一隻手，手掌張開指向畫面的左邊，像在介紹旁邊的內容，臉仍朝向前方' },
  { name: '拿指示棒', use: '說明原理、講解重點內容時用', how: '一隻手拿著細長的指示棒指向畫面的左上方，另一隻手插腰' },
  { name: '拿檢查表', use: '列出步驟、建議、注意事項時用', how: '雙手在胸前拿著一張檢查表，紙上只有打勾的方格和線條，沒有文字' },
  { name: '攤手說明', use: '比較不同做法、一般說明時用', how: '雙手在身體兩側微微張開，手掌朝上，像在說明事情' },
  { name: '舉手提醒', use: '提醒重點、警告常見錯誤時用', how: '一隻手舉起食指提醒大家注意，另一隻手自然放下，表情認真' },
  { name: '托腮思考', use: '提出問題、分析原因時用', how: '一隻手托著下巴思考，另一隻手扶著手肘，眼睛看向斜上方' },
  { name: '比讚', use: '肯定做法、說明好處時用', how: '一隻手在胸前比讚，另一隻手自然放下，表情有自信' },
  { name: '使用筆電', use: '示範電腦操作、介紹軟體時用', how: '一隻手在胸前托著打開的筆電，另一隻手操作鍵盤，筆電上沒有標誌' },
  { name: '嚇一跳', use: '說到意外的結果、出現問題時用', how: '雙手舉到胸前，眼睛睜大，表情驚訝，嘴巴仍然閉著' },
];
const FACES: Record<string, string> = { 平常: '表情自然親切', 微笑: '開心地微笑', 驚訝: '眼睛睜大、眉毛抬高，表情驚訝', 思考: '眼睛看向斜上方，眉毛微微皺起，像在思考', 嚴肅: '眉毛微微下壓，表情認真嚴肅' };
const SEX: Record<string, string> = { male: '男性', female: '女性' };
type Who = Pick<Character, 'name' | 'role' | 'desc' | 'forbid' | 'gender' | 'body'>;

/** 還不能組出提示詞的原因；空字串表示可以 */
export const artProblem = (c: Pick<Who, 'name' | 'desc'>): string => (!c.name.trim() ? '請先填寫名稱' : !c.desc.trim() ? '請先在「外觀與個性描述」寫下角色的樣子，例：短髮、戴圓框眼鏡、穿橘色連帽外套，個性開朗' : '');
const part = (t: string, s: string) => `【${t}】\n${s}`;
const looks = (c: Who) => part('角色外觀', c.desc.trim());
const drawn = (a: Art) => part('畫風', `${a.kind === '3d' ? '3D 卡通角色，像動畫電影裡的立體人物：造型圓潤、材質柔和、光線明亮均勻。不是真人照片。' : '2D 卡通插畫：輪廓線乾淨清楚，平塗色塊加上少量陰影。不是 3D，也不是真人照片。'}\n${a.build === 'q' ? 'Q 版比例，頭大身體小，全身約 2～3 頭身。' : '一般人物比例，全身約 6 頭身。'}`);
const framed = (c: Who) => part('構圖', c.body === 'full' ? '直式圖片，2:3（1024 × 1536）。全身入鏡，從頭頂到鞋底都完整，人物置中，雙腳平穩站好。四周留一點空白，手和道具都不可超出畫面。' : '正方形圖片，1:1（1024 × 1024）。只畫頭到腰的上半身，人物置中，身體一直延伸到圖片最下緣，底部不留空白。頭頂與左右留一點空白，手和道具都不可超出畫面。');
const CLEAR = '背景完全透明，輸出有透明背景的 PNG。不要畫出棋盤格，也不要有地面、影子、光暈或外框。';
const limits = (c: Who) => part('限制', `只有這一個角色。不要文字、標誌或浮水印。必須是原創角色，不可像任何真實人物或現有作品的角色。${c.forbid.trim() ? `\n${c.forbid.trim()}` : ''}`);
// 眼睛張開、嘴巴閉著，之後才能用同一張圖改出閉眼與張嘴的版本
const CALM = '雙眼張開，嘴巴閉著。';
const join = (...L: string[]) => L.join('\n\n');

/** 基本圖：決定角色的樣子，其他圖都以它為準 */
export const basePrompt = (c: Who, a: Art) => join(`請產生一張圖片：教學影片使用的原創角色「${c.name.trim()}」${[SEX[c.gender ?? ''], c.role.trim()].filter(Boolean).map((x) => `，${x}`).join('')}。`,
  looks(c), drawn(a), part('姿勢', `面向前方站好，雙手自然放下，${FACES.平常}。${CALM}`), framed(c), part('背景', CLEAR), limits(c));
const again = (c: Who, a: Art, what: string, how: string) => join(`請以角色「${c.name.trim()}」的基本圖為準（這個對話的第一張圖，或我附上的圖），產生同一個角色的另一張圖片。只改變${what}。`,
  part(what, `${how.trim().replace(/[。.]$/, '')}。${CALM}`), part('保持不變', '臉、髮型、服裝、配色、身體比例與畫風都和基本圖完全相同，不要重新設計。畫布大小、人物大小、位置與鏡頭角度也和基本圖相同。'), looks(c), drawn(a), framed(c), part('背景', CLEAR), limits(c));
export const posePrompt = (c: Who, a: Art, x: Pick<Action, 'name' | 'how'>) => again(c, a, '姿勢', x.how.trim() || x.name);
export const facePrompt = (c: Who, a: Art, name: string) => again(c, a, '表情', `${FACES[name] ?? `表情是「${name.trim()}」`}，姿勢和基本圖相同`);

const EDIT: Record<Move, string> = { blink: '把雙眼改成自然閉上', shut: '把嘴巴改成自然閉上', small: '把嘴巴改成微微張開，像正在輕聲說話', wide: '把嘴巴改成張開，像正在說話', round: '把嘴巴改成圓形，像正在發「喔」的音' };
/** 從已經做好的圖改出閉眼或說話的版本 */
export const movePrompt = (title: string, k: Move) => join(`請編輯「${title}」這張圖（我附上的圖）。只${EDIT[k]}。`,
  part('保持不變', `除了${k === 'blink' ? '眼睛' : '嘴巴'}以外，每一個部分都要和原圖完全相同：臉、頭髮、身體、手、服裝、顏色與光影都不要重畫。人物不可移動、放大、縮小或裁切，圖片大小和原圖相同。`), part('背景', CLEAR));
/** 下載的圖沒有真的去背時使用 */
export const cutPrompt = join('請把這張圖（我附上的圖）的背景移除。', CLEAR, '人物的樣子、大小、位置與圖片大小都要和原圖完全相同，邊緣乾淨，不要殘留背景的顏色。');
