"""Stage 5 audio: the farm theme as a seamless ~80 s loop, day/night ambience loops, task jingle.

Usage: python3 tools/art/make_audio_stage5.py   (writes into public/assets/audio)
"""
import os
import numpy as np
from scipy.io import wavfile
from make_audio import (SR, BEAT, t_axis, env_exp, bp, lp, hp, noise, reverb, finish, rng,
                        mtof, pluck, pad, bass, MELODY, CHORDS)

G, Em, C, D, Am, Bm = (55, 59, 62), (52, 55, 59), (55, 60, 64), (50, 54, 57), (57, 60, 64), (54, 59, 62)
ROOT = {G: 43, Em: 40, C: 48, D: 50, Am: 45, Bm: 47}

# A = the original 8 bars; A2 = same harmony, melody an octave-ish variation; B = bridge; A3 = return ending on D (leads back to bar 1)
A_CH = [G, Em, C, D, G, Em, Am, D]
B_CH = [C, D, Bm, Em, Am, D, G, D]
A2_MEL = [(b, l, m + (0 if m < 76 else -12) + (12 if b % 8 in (2, 6) and m < 72 else 0)) for (b, l, m) in MELODY if b < 30] + [(30, 1, 74), (31, 1, 71)]
B_MEL = [
    (0, 1.5, 76), (1.5, .5, 74), (2, 1, 72), (3, 1, 76),
    (4, 1.5, 78), (5.5, .5, 76), (6, 2, 74),
    (8, 1, 71), (9, 1, 74), (10, 1, 78), (11, 1, 74),
    (12, 3, 76), (15, 1, 74),
    (16, 1, 72), (17, .5, 71), (17.5, .5, 72), (18, 1, 76), (19, 1, 72),
    (20, 1.5, 74), (21.5, .5, 76), (22, 1, 78), (23, 1, 81),
    (24, 2, 79), (26, 1, 78), (27, 1, 76),
    (28, 2, 74), (30, 1, 78), (31, 1, 81),
]
A3_MEL = [(b, l, m) for (b, l, m) in MELODY if b < 28] + [(28, 1, 74), (29, 1, 76), (30, 1, 78), (31, 1, 81)]

def song():
    parts = [(MELODY[:-1] + [(30, 2, 79)], A_CH), (A2_MEL, A_CH), (B_MEL, B_CH), (A3_MEL, A_CH)]
    bars = 32
    total = bars * 4 * BEAT
    tail = 3.0
    n = int(SR * (total + tail))
    mel, pd, bs, arp, sh = (np.zeros(n) for _ in range(5))
    def put(buf, x, start):
        i = int(start * SR); j = min(n, i + len(x)); buf[i:j] += x[:j - i]
    for p, (melody, chords) in enumerate(parts):
        off = p * 32 * BEAT
        for b, l, m in melody:
            put(mel, pluck(mtof(m), max(1.4, l * BEAT + .8), bright=.9 if p != 2 else .7), off + b * BEAT)
        for k, ch in enumerate(chords):
            b0 = off + k * 4 * BEAT
            put(pd, pad([mtof(x) for x in ch], 4 * BEAT + .6), b0)
            put(bs, bass(mtof(ROOT[ch]), 2 * BEAT), b0); put(bs, bass(mtof(ROOT[ch]), 2 * BEAT) * .8, b0 + 2 * BEAT)
            tones = [ch[0] + 12, ch[1] + 12, ch[2] + 12, ch[1] + 12]
            if p > 0 or k >= 1:
                for s in range(8):
                    put(arp, pluck(mtof(tones[s % 4]), .9, bright=.5), b0 + s * .5 * BEAT)
        if p in (1, 3):
            for s in range(64):
                d = .09
                put(sh, hp(noise(d), 5000) * env_exp(d, .03, .01), off + (s * .5 + .5) * BEAT if s % 2 == 0 else off + s * .5 * BEAT + .01)
    mix = mel * .55 + pd * .35 + bs * .45 + arp * .15 + sh * .05
    mix = reverb(mix, .3, 1.3)
    # seamless loop: wrap the tail back onto the start
    m = int(SR * total)
    loop = mix[:m].copy()
    loop[:n - m] += mix[m:]
    loop = np.tanh(loop / np.max(np.abs(loop)) * 1.3)
    return loop / np.max(np.abs(loop)) * .8

def seamless(x, fade_s=1.0):
    k = int(SR * fade_s)
    w = np.linspace(0, 1, k)
    out = x[:-k].copy()
    out[:k] = x[:k] * w + x[-k:] * (1 - w)
    return out

def amb_day(dur=16.0):
    n = int(SR * (dur + 1))
    t = np.arange(n) / SR
    wind = lp(rng.standard_normal(n), 500) * (.25 + .1 * np.sin(2 * np.pi * t / 7)) + bp(rng.standard_normal(n), 1500, 4000) * .02
    birds = np.zeros(n)
    for _ in range(int(dur * 1.1)):
        st = rng.uniform(0, dur)
        f0 = rng.uniform(2600, 4200); notes = rng.integers(2, 6)
        for k in range(notes):
            d = rng.uniform(.05, .12); tt = t_axis(d)
            sweep = f0 * (1 + rng.uniform(-.25, .35) * tt / d)
            chirp = np.sin(2 * np.pi * np.cumsum(sweep) / SR) * np.sin(np.pi * tt / d) ** 2
            i = int((st + k * rng.uniform(.09, .16)) * SR)
            if i + len(chirp) < n: birds[i:i + len(chirp)] += chirp * rng.uniform(.08, .2)
    x = reverb(wind + birds, .25, 1.4)
    return seamless(x / np.max(np.abs(x)) * .5)

def amb_night(dur=12.0):
    n = int(SR * (dur + 1))
    t = np.arange(n) / SR
    wind = lp(rng.standard_normal(n), 350) * (.22 + .08 * np.sin(2 * np.pi * t / 9))
    crickets = np.zeros(n)
    for c in range(5):
        f = rng.uniform(4200, 5200); rate = rng.uniform(1.4, 2.2); ph = rng.uniform(0, 1)
        gate = (np.sin(2 * np.pi * (t * rate + ph)) > .55).astype(float)
        trill = (np.sin(2 * np.pi * 32 * t) > 0).astype(float)
        crickets += np.sin(2 * np.pi * f * t) * gate * trill * rng.uniform(.03, .07)
    x = reverb(wind + lp(crickets, 6500), .2, 1.2)
    return seamless(x / np.max(np.abs(x)) * .45)

def sfx_task():
    dur = 1.0
    x = np.zeros(int(SR * dur))
    for k, m in enumerate((67, 71, 74, 79)):
        p = pluck(mtof(m), dur - k * .09, bright=1.0)
        i = int(k * .09 * SR); x[i:i + len(p)] += p[:len(x) - i]
    t = t_axis(dur)
    x += np.sin(2 * np.pi * mtof(91) * t) * env_exp(dur, .25) * np.clip((t - .27) / .005, 0, 1) * .25
    return finish(reverb(x, .25, .8), .7)

if __name__ == "__main__":
    OUTD = os.environ.get("AUDIO_OUT") or os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "..", "public", "assets", "audio")
    os.makedirs(OUTD, exist_ok=True)
    for name, fn, br in (("music_farm", song, "160k"), ("amb_day", amb_day, "96k"), ("amb_night", amb_night, "96k"), ("sfx_task", sfx_task, "128k")):
        x = fn()
        wav = os.path.join(OUTD, name + ".wav")
        wavfile.write(wav, SR, (np.clip(x, -1, 1) * 32767).astype(np.int16))
        os.system(f"ffmpeg -hide_banner -loglevel error -y -i {wav} -codec:a libmp3lame -b:a {br} {os.path.join(OUTD, name + '.mp3')} && rm {wav}")
        print(name, f"{len(x) / SR:.1f}s")
