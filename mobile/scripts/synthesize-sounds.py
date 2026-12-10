"""Synthesize SMAR Tier-1 UI sounds (no external assets, no licensing).

Regenerate:  py -3 scripts/synthesize-sounds.py
Output:      ../assets/sounds/*.wav  (mono 44.1 kHz 16-bit, peak ~0.75;
             combined with player volume 0.75 this lands ~0.56 peak at the
             speaker — clearly audible but still a short, soft blip)
Recipes follow docs/SOUND-EFFECTS.md Tier 1.
"""
import math
import random
import struct
import wave
from pathlib import Path

SR = 44100
OUT = Path(__file__).resolve().parent.parent / "assets" / "sounds"
rng = random.Random(20261209)


def track(seconds):
    return [0.0] * int(SR * seconds)


def add(dst, src, offset=0.0, gain=1.0):
    start = int(offset * SR)
    for i, v in enumerate(src):
        j = start + i
        if 0 <= j < len(dst):
            dst[j] += v * gain


def sine(freq, seconds, amp=0.3, tau=None, freq_end=None):
    buf = track(seconds)
    for i in range(len(buf)):
        t = i / SR
        f = freq if freq_end is None else freq + (freq_end - freq) * (t / seconds)
        phase = 2 * math.pi * f * t
        env = math.exp(-t / tau) if tau else 1.0
        buf[i] = amp * env * math.sin(phase)
    return buf


def noise(seconds, amp=0.3, lp_start=0.05, lp_end=0.05, env="burst"):
    """Noise through a one-pole lowpass whose coefficient sweeps lp_start->lp_end."""
    buf = track(seconds)
    y = 0.0
    for i in range(len(buf)):
        frac = i / max(1, len(buf) - 1)
        a = lp_start + (lp_end - lp_start) * frac
        y += a * (rng.uniform(-1.0, 1.0) - y)
        t = i / SR
        if env == "burst":  # fast attack, exp decay (stamp/paper)
            e = math.exp(-t / 0.045)
        elif env == "swish":  # up then down
            e = math.sin(math.pi * min(1.0, frac)) ** 1.5
        elif env == "fizz":  # bubbly random amplitude
            e = 0.55 + 0.45 * math.sin(2 * math.pi * 13 * t + 1.3 * math.sin(2 * math.pi * 3.1 * t))
            e *= math.exp(-t / (seconds * 0.55))
        else:
            e = 1.0
        buf[i] = amp * e * y * 2.2
    return buf


def normalize(buf, peak=0.75):
    m = max((abs(v) for v in buf), default=0.0)
    if m <= 0:
        return buf
    return [v * (peak / m) for v in buf]


def write_wav(name, buf):
    OUT.mkdir(parents=True, exist_ok=True)
    frames = b"".join(struct.pack("<h", int(max(-1.0, min(1.0, v)) * 32767)) for v in buf)
    with wave.open(str(OUT / name), "wb") as w:
        w.setnchannels(1)
        w.setsampwidth(2)
        w.setframerate(SR)
        w.writeframes(frames)
    print(f"{name}: {len(buf)/SR:.2f}s")


# send: noise sweeping up (lowpass opens) + small sine blip at the end
b = track(0.22)
add(b, noise(0.18, amp=0.5, lp_start=0.03, lp_end=0.45, env="swish"))
add(b, sine(880, 0.08, amp=0.12, tau=0.03), offset=0.13)
write_wav("send.wav", normalize(b))

# ting: reply arrived, gentle decaying sine
write_wav("ting.wav", normalize(sine(1568, 0.32, amp=0.32, tau=0.09)))

# tick: tool-round complete, high ping + click
b = track(0.09)
add(b, sine(2400, 0.08, amp=0.3, tau=0.018))
add(b, noise(0.012, amp=0.35, lp_start=0.8, lp_end=0.8), gain=0.6)
write_wav("tick.wav", normalize(b))

# error: dampened pitch drop, no buzz
write_wav("error.wav", normalize(sine(220, 0.22, amp=0.34, tau=0.09, freq_end=138)))

# created: glass clink then bubble fizz (Senku signature)
b = track(0.6)
add(b, sine(2093, 0.12, amp=0.3, tau=0.035))
add(b, sine(4186, 0.08, amp=0.08, tau=0.02))
add(b, noise(0.45, amp=0.22, lp_start=0.75, lp_end=0.3, env="fizz"), offset=0.06)
write_wav("created.wav", normalize(b))

# saved: paper stamp (lowpassed burst + soft thud)
b = track(0.18)
add(b, noise(0.15, amp=0.5, lp_start=0.12, lp_end=0.05, env="burst"))
add(b, sine(180, 0.07, amp=0.25, tau=0.025))
write_wav("saved.wav", normalize(b))

# spec: dry pencil tick, drier/quieter than saved
b = track(0.09)
add(b, noise(0.04, amp=0.4, lp_start=0.5, lp_end=0.2, env="burst"))
add(b, sine(1250, 0.05, amp=0.15, tau=0.012))
write_wav("spec.wav", normalize(b))

print("done ->", OUT)
