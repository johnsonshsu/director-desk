// BreezyVoice（聯發創新基地）在瀏覽器內的推論程式，使用 WebGPU
// 改寫自 https://huggingface.co/gnehs/BreezyVoice-ONNX 的 example/breezyvoice.js（Apache-2.0，見 licenses/apache-2.0.txt）
// 修改處：檔案改由導演台的本機伺服器提供、移除 WAV 轉檔、計算結果出錯時提早停止、限制拖太長的輸出
//
// 流程：文字 → text_encoder → llm_step（逐一取樣語音代碼）→ flow_encoder、flow_estimator（頻譜）→ hift（聲音）
import * as ort from './model/ort/ort.webgpu.bundle.min.mjs';

const REPO = './model/';
export const SAMPLE_RATE = 22050;

const D = 1024; // LM width
const LAYERS = 14;
const EOS = 4096; // end-of-speech token
const TOP_K = 25;
const MEL = 80;
const CFG = 0.7; // classifier-free guidance strength
const PAST = Array.from({ length: LAYERS }, (_, i) => [`past_key_${i}`, `past_value_${i}`]).flat();
const PRESENT = PAST.map((n) => n.replace("past", "present"));

export class BreezyVoice {
  static async load(repo = REPO) {
    ort.env.wasm.wasmPaths = { wasm: new URL('./model/ort/ort-wasm-simd-threaded.asyncify.wasm', import.meta.url).href };
    ort.env.wasm.numThreads = 1; // 計算都在顯示卡上，不需要多個執行緒
    ort.env.webgpu.powerPreference = 'high-performance';
    const bytes = (f) => fetch(repo + f).then((r) => { if (!r.ok) throw new Error(`${f}: HTTP ${r.status}`); return r.arrayBuffer(); });
    const session = async (f, extra = {}) =>
      ort.InferenceSession.create(new Uint8Array(await bytes(f)), { executionProviders: ["webgpu"], graphOptimizationLevel: "all", ...extra });

    const tts = new BreezyVoice();
    tts.repo = repo;
    tts.tokenizer = await Tokenizer.load(repo + "tokenizer/");
    tts.speechEmb = new Uint16Array(await bytes("speech_embedding.f16")); // (4096, 1024) fp16 bits
    tts.sosTask = new Float32Array(await bytes("sos_task.f32")); // (2, 1024): SOS and task embeddings
    tts.textEncoder = await session("text_encoder.onnx");
    // Keep the K/V cache on the GPU between steps instead of copying it back every token.
    tts.llm = await session("llm_step.onnx", { preferredOutputLocation: Object.fromEntries(PRESENT.map((n) => [n, "gpu-buffer"])) });
    tts.flowEncoder = await session("flow_encoder.onnx");
    tts.estimator = await session("flow_estimator.onnx");
    tts.hift = await session("hift.onnx");
    tts.voices = new Map();
    return tts;
  }

  /**
   * Speaks one sentence in a built-in voice ("female_zh" or "male_zh") and returns 22050 Hz mono samples.
   * `flowSteps`: 10 is the reference quality; 5 is about twice as fast with little audible difference.
   */
  async synthesize(text, voiceId = "female_zh", { flowSteps = 10 } = {}) {
    const voice = await this.voice(voiceId);
    const tokens = await this.speechTokens(text, voice);
    if (!tokens.length) return new Float32Array(0);
    const mel = await this.flow(tokens, voice, flowSteps);
    return mel && this.vocode(mel);
  }

  /** A voice is a short prompt clip, precomputed: the model copies its timbre and accent. */
  async voice(id) {
    if (!this.voices.has(id)) {
      const [meta, feat] = await Promise.all([
        fetch(`${this.repo}voices/${id}.json`).then((r) => r.json()),
        fetch(`${this.repo}voices/${id}.feat.f16`).then((r) => r.arrayBuffer()),
      ]);
      this.voices.set(id, { ...meta, feat: halfToFloat(new Uint16Array(feat)) }); // feat: (80, prompt_frames) mel
    }
    return this.voices.get(id);
  }

  /** Text -> speech tokens (50 per second of audio), sampled autoregressively from the LM. */
  async speechTokens(sentence, voice) {
    const target = this.tokenizer.encode(sentence);
    const text = [...voice.prompt_text, ...target];
    const te = await this.textEncoder.run({ text: new ort.Tensor("int64", BigInt64Array.from(text, BigInt), [1, text.length]) });
    const textEmb = await te.text_emb.getData();

    // LM input: [sos, speaker, prompt text + text, task, prompt speech tokens], as fp16 bits.
    const prompt = voice.prompt_speech_token;
    const T = 2 + text.length + 1 + prompt.length;
    const prefix = new Uint16Array(T * D);
    floatToHalf(this.sosTask.subarray(0, D), prefix, 0);
    floatToHalf(voice.llm_spk, prefix, D);
    floatToHalf(textEmb, prefix, 2 * D);
    floatToHalf(this.sosTask.subarray(D, 2 * D), prefix, (2 + text.length) * D);
    prompt.forEach((tok, i) => prefix.set(this.speechEmb.subarray(tok * D, (tok + 1) * D), (3 + text.length + i) * D));

    // The first run takes the whole prefix with an empty cache; each later run takes one token and the cache.
    let past = PAST.map(() => new ort.Tensor("float16", new Uint16Array(0), [1, 16, 0, 64]));
    const run = (xs, t) => this.llm.run({ xs: new ort.Tensor("float16", xs, [1, t, D]), ...Object.fromEntries(PAST.map((n, i) => [n, past[i]])) });
    const minLen = target.length * 3, maxLen = Math.min(target.length * 30, 1100); // 約 22 秒；正常的一小段不會超過
    const out = [];
    let r = await run(prefix, T);
    try {
      for (let i = 0; i < maxLen; i++) {
        const logp = halfToFloat(await r.logp.getData());
        for (const p of past) p.dispose();
        past = PRESENT.map((n) => r[n]);
        const tok = sampleTopK(logp, i >= minLen);
        if (tok === EOS) break;
        out.push(tok);
        r = await run(this.speechEmb.slice(tok * D, (tok + 1) * D), 1);
      }
    } finally {
      for (const p of past) p.dispose();
    }
    return out;
  }

  /** Speech tokens -> mel of the new audio, (80, F) row-major, by flow matching conditioned on the prompt clip. */
  async flow(tokens, voice, steps) {
    const all = [...voice.prompt_speech_token, ...tokens];
    const P = voice.prompt_frames, F = Math.floor((tokens.length / 50) * SAMPLE_RATE / 256), T = P + F;
    const e = await this.flowEncoder.run({
      token: new ort.Tensor("int64", BigInt64Array.from(all, BigInt), [1, all.length]),
      embedding: new ort.Tensor("float32", Float32Array.from(voice.embedding), [1, 192]),
      frame_ref: new ort.Tensor("float32", new Float32Array(T), [T]), // only its length is used
    });
    // Batch 2 for classifier-free guidance: row 0 is conditioned, row 1 (zeros) is not.
    const n = MEL * T;
    const mu = new Float32Array(2 * n); mu.set(await e.mu.getData());
    const spks = new Float32Array(2 * MEL); spks.set(await e.spks.getData());
    const cond = new Float32Array(2 * n);
    for (let c = 0; c < MEL; c++) cond.set(voice.feat.subarray(c * P, (c + 1) * P), c * T);
    const mask = new Float32Array(2 * T).fill(1);
    const x = randn(n), x2 = new Float32Array(2 * n);
    const ts = Array.from({ length: steps + 1 }, (_, i) => 1 - Math.cos((i / steps) * 0.5 * Math.PI)); // cosine schedule
    for (let s = 0; s < steps; s++) {
      x2.set(x); x2.set(x, n);
      const r = await this.estimator.run({
        x: new ort.Tensor("float32", x2, [2, MEL, T]), mask: new ort.Tensor("float32", mask, [2, 1, T]),
        mu: new ort.Tensor("float32", mu, [2, MEL, T]), t: new ort.Tensor("float32", new Float32Array([ts[s], ts[s]]), [2]),
        spks: new ort.Tensor("float32", spks, [2, MEL]), cond: new ort.Tensor("float32", cond, [2, MEL, T]),
      });
      const d = await r.dphi.getData();
      // 這個版本偶爾會算出無效的數值，之後的聲音全是雜訊；提早停止，由導演台換一次亂數重做
      if (d.some((v) => !Number.isFinite(v))) return null;
      const dt = ts[s + 1] - ts[s];
      for (let k = 0; k < n; k++) x[k] += dt * ((1 + CFG) * d[k] - CFG * d[n + k]);
    }
    const data = new Float32Array(MEL * F);
    for (let c = 0; c < MEL; c++) data.set(x.subarray(c * T + P, (c + 1) * T), c * F); // drop the prompt's frames
    return { data, frames: F };
  }

  /** Mel -> waveform with the HiFT vocoder; it takes its random source phase and noise as inputs. */
  async vocode({ data, frames }) {
    const r = await this.hift.run({
      mel: new ort.Tensor("float32", data, [1, MEL, frames]),
      phase: new ort.Tensor("float32", new Float32Array(9).map(() => (Math.random() * 2 - 1) * Math.PI), [1, 9, 1]),
      noise: new ort.Tensor("float32", randn(256 * frames), [1, 1, 256 * frames]),
    });
    return Float32Array.from(await r.wav.getData());
  }
}

/** Top-k multinomial sampling over log-probs, as the reference implementation (k = 25). */
function sampleTopK(logp, allowEos) {
  const order = [...logp.keys()].filter((i) => allowEos || i !== EOS).sort((a, b) => logp[b] - logp[a]).slice(0, TOP_K);
  const p = order.map((i) => Math.exp(logp[i] - logp[order[0]]));
  let r = Math.random() * p.reduce((a, b) => a + b, 0);
  for (let k = 0; k < p.length; k++) if ((r -= p[k]) <= 0) return order[k];
  return order[order.length - 1];
}

function randn(n) {
  const out = new Float32Array(n);
  for (let i = 0; i < n; i += 2) {
    const r = Math.sqrt(-2 * Math.log(1 - Math.random())), a = 2 * Math.PI * Math.random();
    out[i] = r * Math.cos(a);
    if (i + 1 < n) out[i + 1] = r * Math.sin(a);
  }
  return out;
}

// fp16 <-> fp32 on raw bits: onnxruntime-web takes float16 tensors as Uint16Array.
const f32 = new Float32Array(1), u32 = new Uint32Array(f32.buffer);
function toHalf(v) {
  f32[0] = v;
  const x = u32[0], sign = (x >>> 16) & 0x8000, exp = ((x >>> 23) & 0xff) - 112, mant = x & 0x7fffff;
  if (exp <= 0) return sign;
  if (exp >= 31) return sign | 0x7c00;
  let h = sign | (exp << 10) | (mant >>> 13);
  const rest = mant & 0x1fff;
  if (rest > 0x1000 || (rest === 0x1000 && (h & 1))) h++;
  return h;
}
function floatToHalf(src, dst, offset) {
  for (let i = 0; i < src.length; i++) dst[offset + i] = toHalf(src[i]);
}
function halfToFloat(bits) {
  if (!(bits instanceof Uint16Array)) return Float32Array.from(bits); // runtimes with Float16Array return floats
  const out = new Float32Array(bits.length);
  for (let i = 0; i < bits.length; i++) {
    const h = bits[i], s = h & 0x8000 ? -1 : 1, e = (h >>> 10) & 0x1f, m = h & 0x3ff;
    out[i] = e === 0 ? s * m * 2 ** -24 : e === 31 ? (m ? NaN : s * Infinity) : s * (1 + m / 1024) * 2 ** (e - 15);
  }
  return out;
}

/** The model's text tokenizer: tiktoken BPE ("multilingual", as Whisper), equivalent to encode(text, allowed_special="all"). */
class Tokenizer {
  static async load(base) {
    const [ranks, specials] = await Promise.all([
      fetch(base + "multilingual.tiktoken").then((r) => r.text()),
      fetch(base + "special_tokens.json").then((r) => r.json()),
    ]);
    return new Tokenizer(ranks, specials);
  }

  constructor(ranksText, specials) {
    this.ranks = new Map();
    for (const line of ranksText.split("\n")) {
      if (!line) continue;
      const [b64, rank] = line.split(" ");
      // One entry is "=", which decodes to empty bytes.
      const raw = b64.replace(/=+$/, "");
      this.ranks.set(atob(raw.padEnd(Math.ceil(raw.length / 4) * 4, "=")), Number(rank));
    }
    this.specials = new Map(specials.map((s, i) => [s, 50257 + i]));
    this.specialPat = new RegExp(specials.map((s) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).join("|"), "g");
    this.pat = /'s|'t|'re|'ve|'m|'ll|'d| ?\p{L}+| ?\p{N}+| ?[^\s\p{L}\p{N}]+|\s+(?!\S)|\s+/gu;
  }

  encode(text) {
    const out = [];
    let last = 0;
    for (const m of text.matchAll(this.specialPat)) {
      this.encodeOrdinary(text.slice(last, m.index), out);
      out.push(this.specials.get(m[0]));
      last = m.index + m[0].length;
    }
    this.encodeOrdinary(text.slice(last), out);
    return out;
  }

  encodeOrdinary(text, out) {
    for (const [piece] of text.matchAll(this.pat)) {
      const bytes = String.fromCharCode(...new TextEncoder().encode(piece)); // one char per byte, as the rank keys
      if (this.ranks.has(bytes)) { out.push(this.ranks.get(bytes)); continue; }
      // Byte-pair merge: repeatedly join the adjacent pair with the lowest rank.
      let parts = [...bytes];
      for (;;) {
        let best = Infinity, at = -1;
        for (let i = 0; i + 1 < parts.length; i++) {
          const r = this.ranks.get(parts[i] + parts[i + 1]);
          if (r !== undefined && r < best) { best = r; at = i; }
        }
        if (at < 0) break;
        parts = [...parts.slice(0, at), parts[at] + parts[at + 1], ...parts.slice(at + 2)];
      }
      for (const p of parts) out.push(this.ranks.get(p));
    }
  }
}
