"""本機語音：產生人聲（speak）、依描述設計聲音（design）與找出逐字時間（align）。只讀取本機模型，不連網。

用法：python speech.py 工作檔.json
進度以一行一個 JSON 輸出到標準輸出，前面加上 @@。
"""
import ctypes
import difflib
import json
import os
import sys
import wave
from pathlib import Path

os.environ.update(HF_HUB_OFFLINE="1", TRANSFORMERS_OFFLINE="1", HF_HUB_DISABLE_TELEMETRY="1")
sys.stdout.reconfigure(encoding="utf-8")
sys.stderr.reconfigure(encoding="utf-8")
OFFSET = 80  # 辨識結果固定偏早約 80 毫秒（階段 0 以已知逐字時間的語音量得）


def emit(**v):
    print("@@" + json.dumps(v, ensure_ascii=False), flush=True)


def simplified(text):
    """以 Windows 內建功能逐字轉成簡體，字數與位置不變；只用於語音模型與比對，不影響講稿與字幕"""
    out = ctypes.create_unicode_buffer(len(text) + 1)
    n = ctypes.windll.kernel32.LCMapStringEx("zh-CN", 0x02000000, text, len(text), out, len(text) + 1, None, None, 0)
    return out.value if n == len(text) else text


# 旁白寫「4 箱」、辨識成「四箱」，唸法相同，不能當成唸錯
DIGITS = str.maketrans("0123456789两〇", "零一二三四五六七八九二零")


def sound(text):
    return simplified(text).translate(DIGITS)


def load_wav(path, rate=16000):
    """讀取 16 位元 WAV，轉成單聲道並重新取樣。不用 faster-whisper 內建的讀檔，因為它和新版 PyAV 不相容"""
    import numpy as np

    with wave.open(path, "rb") as f:
        sr, ch, raw = f.getframerate(), f.getnchannels(), f.readframes(f.getnframes())
    x = np.frombuffer(raw, dtype="<i2").reshape(-1, ch).mean(axis=1) / 32768
    if sr != rate and len(x):
        n = round(len(x) * rate / sr)
        spec = np.fft.rfft(x)[: n // 2 + 1]
        x = np.fft.irfft(np.pad(spec, (0, n // 2 + 1 - len(spec))), n) * (n / len(x))
    return x.astype("float32")


def load_tts(path):
    import torch

    if not torch.cuda.is_available():
        raise SystemExit("找不到可用的 NVIDIA 顯示卡，無法使用本機 TTS")
    from qwen_tts import Qwen3TTSModel

    return Qwen3TTSModel.from_pretrained(path, device_map="cuda:0", dtype=torch.bfloat16, attn_implementation="sdpa")


def speak(job):
    import soundfile as sf
    import torch

    model, ref = load_tts(job["model"]), job.get("ref")
    if ref:  # 自己設計的聲音：每個分鏡都照同一段樣本唸，音色才會一致
        audio, rate = sf.read(ref["wav"], dtype="float32")
        prompt = model.create_voice_clone_prompt(ref_audio=(audio, rate), ref_text=simplified(ref["text"]))
    for it in job["items"]:
        emit(event="start", id=it["id"])
        torch.manual_seed(it["seed"])
        text = simplified(it["text"])
        if ref:
            wavs, sr = model.generate_voice_clone(text=text, language="Chinese", voice_clone_prompt=prompt)
        else:
            wavs, sr = model.generate_custom_voice(text=text, language="Chinese", speaker=job["speaker"])
        sf.write(it["wav"], wavs[0], sr, subtype="PCM_16")
        emit(event="done", id=it["id"])


def design(job):
    import soundfile as sf
    import torch

    model = load_tts(job["model"])
    for it in job["items"]:
        torch.manual_seed(it["seed"])
        wavs, sr = model.generate_voice_design(text=simplified(it["text"]), instruct=simplified(it["instruct"]), language="Chinese")
        sf.write(it["wav"], wavs[0], sr, subtype="PCM_16")
        emit(event="done", id=it["id"])


def align(job):
    import numpy as np
    from faster_whisper import WhisperModel

    model = WhisperModel(job["model"], device="cpu", compute_type="int8", cpu_threads=min(8, os.cpu_count() or 4), local_files_only=True)
    for it in job["items"]:
        emit(event="start", id=it["id"])
        text, audio = it["text"], load_wav(it["wav"])
        want = [(i, c) for i, c in enumerate(text) if c.isalnum()]
        key = [sound(c) for _, c in want]

        def listen(prompt):
            segs, _ = model.transcribe(audio, language="zh", word_timestamps=True, initial_prompt=prompt, condition_on_previous_text=False)
            heard = []  # (字, 開始秒數)
            for w in (w for s in segs for w in s.words):
                chars = [c for c in w.word if c.isalnum()]
                heard += [(c, w.start + (w.end - w.start) * i / len(chars)) for i, c in enumerate(chars)]
            found = {}
            for a, b, n in difflib.SequenceMatcher(None, key, [sound(c) for c, _ in heard], autojunk=False).get_matching_blocks():
                for k in range(n):
                    found[a + k] = heard[b + k][1]
            return found, heard

        # 第一次不透露講稿，用來檢查有沒有唸錯；第二次提示講稿，時間較完整。取對上較多的一次
        plain, heard = listen("以下是繁體中文的教學旁白，包含標點符號。")
        found = max(plain, listen(text)[0], key=len)
        said = "".join(c for c, _ in heard)
        if not want or len(found) / len(want) < 0.6:
            emit(event="fail", id=it["id"], error=f"聲音與旁白只有 {len(found) / max(1, len(want)):.0%} 相符，請確認錄音內容。聽到的是：{said or '（沒有聲音）'}")
            continue
        # 一兩個字聽成同音字時，由後面聽到的字往前推；每個字約 200 毫秒，不越過前一個字
        seen, last = sorted(found), -1
        for i in seen:
            gap = i - last - 1
            if 0 < gap <= 2:
                low = found[last] if last >= 0 else 0.0
                for k in range(1, gap + 1):
                    found[i - k] = max(low + (found[i] - low) * (gap + 1 - k) / (gap + 1), found[i] - 0.2 * k)
            last = i
        # 停頓後的第一個字常被辨識得太早，落在無聲處；往後移到真正開口的位置，但不越過下一個字
        frames = np.sqrt(np.square(audio[: len(audio) // 160 * 160].reshape(-1, 160)).mean(axis=1))
        loud = frames > max(0.003, 0.06 * float(frames.max(initial=0)))
        order = sorted(found)
        times, last = [], -1
        for k, i in enumerate(order):  # 只留下依序往後的時間
            at = max(0, round(found[i] * 1000) + OFFSET)
            limit = round(found[order[k + 1]] * 1000) + OFFSET - 20 if k + 1 < len(order) else at
            f = at // 10
            while f < len(loud) and not loud[f] and f * 10 < limit:
                f += 1
            if f < len(loud) and loud[f]:
                at = max(at, f * 10)
            if at > last:
                times.append({"pos": want[i][0], "at": at})
                last = at
        # 其餘沒對上的字依前後的時間平均分配，每個字都有時間，動畫不論用哪個詞對時都不需要人標記
        have, every = {t["pos"]: t["at"] for t in times}, []
        end = (int(max(np.flatnonzero(loud), default=len(audio) // 160)) + 1) * 10
        for pos, _ in want:
            if pos in have:
                every.append([pos, have[pos]])
                continue
            low = every[-1][1] if every else 0
            left = [p for p, _ in want if p >= pos]
            high = next(((n, have[p]) for n, p in enumerate(left) if p in have), (len(left), max(end, low)))
            at = low + (high[1] - low) // (high[0] + (1 if every else 0) or 1) if every else 0
            if (at > low and at < high[1]) or not every:
                every.append([pos, at])
        times = [{"pos": p, "at": a} for p, a in every]
        wrong = "".join(c if i not in plain else "·" for i, (_, c) in enumerate(want)).strip("·") if len(plain) < len(want) else ""
        emit(event="done", id=it["id"], auto=times, check={"match": round(len(plain) / len(want), 3), "wrong": wrong, "heard": said if wrong else ""})


job = json.loads(Path(sys.argv[1]).read_text(encoding="utf-8"))
{"speak": speak, "design": design, "align": align}[job["mode"]](job)
