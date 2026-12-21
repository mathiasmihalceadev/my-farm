"""v0.3 stage 6 audio: the Codru theme, the cave theme, forest and cave ambience, bees, owl, frog, rustle.

Usage: python3 tools/art/make_audio_v03_codru.py   (writes into public/assets/audio)
"""
import os
import numpy as np
from scipy.io import wavfile
from make_audio import SR, t_axis, env_exp, bp, lp, hp, noise, reverb, finish, rng, mtof, pluck, pad
from make_audio_stage5 import seamless

BPM = 72
BEAT = 60 / BPM


def flute(freq, dur, vib=5.2):
    """A soft wooden flute (fluier): sine, a little 2nd and 3rd harmonic, breath, slow vibrato."""
    t = t_axis(dur)
    v = 1 + .006 * np.sin(2 * np.pi * vib * t) * np.clip((t - .15) / .3, 0, 1)
    ph = 2 * np.pi * np.cumsum(freq * v) / SR
    x = np.sin(ph) + .22 * np.sin(2 * ph) + .06 * np.sin(3 * ph)
    breath = bp(noise(dur), freq * .8, min(freq * 4, 9000)) * .12
    e = np.clip(t / .07, 0, 1) * np.clip((dur - t) / .18, 0, 1)
    return (x + breath) * e


def drone(freq, dur):
    t = t_axis(dur)
    x = np.zeros_like(t)
    for k, a in ((1, 1), (2, .35), (3, .12)):
        x += a * np.sin(2 * np.pi * freq * k * t * (1 + .0015 * k * np.sin(2 * np.pi * .1 * t)))
    return x


def put(buf, x, start):
    i = int(start * SR)
    j = min(len(buf), i + len(x))
    if i < len(buf):
        buf[i:j] += x[:j - i]


def loop_of(mix, total):
    """Seamless loop: the tail after `total` seconds wraps onto the start."""
    m = int(SR * total)
    out = mix[:m].copy()
    out[:len(mix) - m] += mix[m:]
    out = np.tanh(out / np.max(np.abs(out)) * 1.25)
    return out / np.max(np.abs(out)) * .78


# D dorian; a doina-like tune that breathes, over a D/A drone and a slow harp (cobza-ish) pattern
CODRU_MEL = [  # (beat, beats, midi)
    (0, 3, 74), (3, 1, 72), (4, 2, 69), (6, 2, 71), (8, 4, 74), (12, 2, 76), (14, 2, 77),
    (16, 3, 76), (19, 1, 74), (20, 2, 72), (22, 2, 69), (24, 6, 71), (30, 2, 69),
    (32, 2, 67), (34, 2, 69), (36, 2, 71), (38, 2, 72), (40, 4, 74), (44, 2, 72), (46, 2, 71),
    (48, 3, 69), (51, 1, 67), (52, 2, 65), (54, 2, 67), (56, 8, 62),
]
CODRU_CH = [  # every 8 beats
    (50, 57, 62), (48, 55, 60), (50, 57, 62), (53, 57, 60), (55, 59, 62), (53, 57, 60), (48, 55, 60), (50, 57, 62),
]


def music_codru():
    beats = 64
    total = beats * BEAT
    n = int(SR * (total + 4))
    mel, pd, harp, dr = (np.zeros(n) for _ in range(4))
    for rep in range(1):
        off = rep * total
        for b, l, m in CODRU_MEL:
            put(mel, flute(mtof(m), l * BEAT + .35), off + b * BEAT)
        for k, ch in enumerate(CODRU_CH):
            b0 = off + k * 8 * BEAT
            put(pd, pad([mtof(x) for x in ch], 8 * BEAT + 1.2), b0)
            pattern = [ch[0], ch[1] + 12, ch[2] + 12, ch[1] + 12, ch[0] + 12, ch[2] + 12]
            for s in range(12):
                if s % 6 == 5 and k % 2:
                    continue
                put(harp, pluck(mtof(pattern[s % 6]), 1.6, bright=.45) * (1 if s % 3 == 0 else .7), b0 + s * (8 / 12) * BEAT)
    put(dr, drone(mtof(38), total + 4) * .6 + drone(mtof(45), total + 4) * .3, 0)
    mix = mel * .42 + pd * .26 + harp * .2 + dr * .1
    mix = reverb(mix, .38, 1.6)
    return loop_of(mix, total)


def music_cave():
    """Slow, hollow: low drones that swell, a few glassy notes far off, a drip now and then."""
    total = 40.0
    n = int(SR * (total + 4))
    t = np.arange(n) / SR
    x = np.zeros(n)
    sw = .5 + .5 * np.sin(2 * np.pi * t / 20)
    x += (drone(mtof(33), total + 4) * .5 + drone(mtof(40), total + 4) * .25 * sw) * .6
    for k, (st, m) in enumerate(((2, 69), (7, 72), (11, 67), (17, 74), (23, 69), (28, 65), (33, 72), (37, 64))):
        put(x, pluck(mtof(m), 3.0, bright=.3) * .35, st)
    for _ in range(9):
        f = rng.uniform(1400, 2600)
        d = t_axis(.12)
        drip = np.sin(2 * np.pi * np.cumsum(f * (1 + .8 * d / .12)) / SR) * np.exp(-d / .03)
        put(x, drip * .12, rng.uniform(0, total))
    x = reverb(x, .5, 2.0)
    return loop_of(x, total)


def amb_forest(dur=20.0):
    """Leaves in the wind, a woodpecker, a cuckoo far off, birds deeper in the wood."""
    n = int(SR * (dur + 1))
    t = np.arange(n) / SR
    leaves = bp(rng.standard_normal(n), 900, 5000) * (.05 + .05 * (.5 + .5 * np.sin(2 * np.pi * t / 6.5)) ** 2)
    wind = lp(rng.standard_normal(n), 400) * (.2 + .08 * np.sin(2 * np.pi * t / 8))
    x = wind + leaves
    for _ in range(int(dur * .7)):  # deeper, slower birds than the farm's
        st = rng.uniform(0, dur)
        f0 = rng.uniform(1800, 3000)
        for k in range(rng.integers(2, 4)):
            d = rng.uniform(.12, .22)
            tt = t_axis(d)
            sweep = f0 * (1 + rng.uniform(-.15, .2) * tt / d)
            put(x, np.sin(2 * np.pi * np.cumsum(sweep) / SR) * np.sin(np.pi * tt / d) ** 2 * rng.uniform(.05, .11), st + k * rng.uniform(.2, .3))
    for st in (3.2, 13.8):  # a woodpecker drumming
        for k in range(14):
            d = t_axis(.03)
            tap = bp(noise(.03), 700, 2500) * np.exp(-d / .006)
            put(x, tap * .35 * (1 - k / 20), st + k * .055)
    for st in (8.0,):  # cuckoo, far away
        for k, m in enumerate((76, 72)):
            d = t_axis(.32)
            put(x, np.sin(2 * np.pi * mtof(m) * d) * np.sin(np.pi * d / .32) * .09, st + k * .42)
    x = reverb(x, .3, 1.5)
    return seamless(x / np.max(np.abs(x)) * .5)


def amb_cave(dur=14.0):
    n = int(SR * (dur + 1))
    t = np.arange(n) / SR
    x = lp(rng.standard_normal(n), 120) * (.4 + .1 * np.sin(2 * np.pi * t / 7))
    for _ in range(int(dur * 1.2)):
        f = rng.uniform(900, 2200)
        d = t_axis(.1)
        drip = np.sin(2 * np.pi * np.cumsum(f * (1 + .9 * d / .1)) / SR) * np.exp(-d / .025)
        put(x, drip * rng.uniform(.08, .2), rng.uniform(0, dur))
    x = reverb(x, .55, 2.2)
    return seamless(x / np.max(np.abs(x)) * .45)


def sfx_buzz():
    """A few bees buzzing past."""
    dur = 1.2
    t = t_axis(dur)
    x = np.zeros_like(t)
    for _ in range(3):
        f = rng.uniform(190, 240) * (1 + .04 * np.sin(2 * np.pi * rng.uniform(3, 6) * t + rng.uniform(0, 6)))
        ph = 2 * np.pi * np.cumsum(f) / SR
        saw = sum(np.sin(k * ph) / k for k in range(1, 12))
        x += saw * (.5 + .5 * np.sin(2 * np.pi * rng.uniform(.6, 1.2) * t + rng.uniform(0, 6)) ** 2)
    x = bp(x, 200, 3000) * np.clip(t / .15, 0, 1) * np.clip((dur - t) / .4, 0, 1)
    return finish(reverb(x, .1, .4), .45)


def sfx_owl():
    """Hoo... hoo-hoo."""
    dur = 1.6
    x = np.zeros(int(SR * dur))
    for st, d, f in ((0, .45, 390), (.62, .22, 370), (.9, .45, 380)):
        tt = t_axis(d)
        v = f * (1 + .05 * np.sin(np.pi * tt / d))
        tone = np.sin(2 * np.pi * np.cumsum(v) / SR) + .1 * np.sin(4 * np.pi * np.cumsum(v) / SR)
        put(x, tone * np.sin(np.pi * tt / d) ** 1.5 * .6 + lp(noise(d), 800) * np.sin(np.pi * tt / d) * .05, st)
    return finish(reverb(x, .35, 1.4), .55)


def sfx_frog():
    """A croak and a plop."""
    dur = .7
    x = np.zeros(int(SR * dur))
    tt = t_axis(.22)
    croak = np.sign(np.sin(2 * np.pi * 110 * tt)) * (np.sin(2 * np.pi * 28 * tt) > 0) * np.sin(np.pi * tt / .22)
    put(x, bp(croak, 150, 1600) * .5, 0)
    d = t_axis(.12)
    put(x, np.sin(2 * np.pi * np.cumsum(500 * (1 + 1.4 * d / .12)) / SR) * np.exp(-d / .03) * .5, .32)
    return finish(reverb(x, .15, .6), .55)


def sfx_rustle():
    """Something darts off through the undergrowth."""
    dur = .7
    t = t_axis(dur)
    x = bp(noise(dur), 1200, 6000) * (np.abs(np.sin(2 * np.pi * 9 * t)) ** 3) * np.exp(-t / .3)
    return finish(reverb(x, .12, .5), .45)


if __name__ == "__main__":
    OUTD = os.environ.get("AUDIO_OUT") or os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "..", "public", "assets", "audio")
    os.makedirs(OUTD, exist_ok=True)
    for name, fn, br in (("music_codru", music_codru, "160k"), ("music_cave", music_cave, "128k"), ("amb_forest", amb_forest, "96k"), ("amb_cave", amb_cave, "96k"),
                         ("sfx_buzz", sfx_buzz, "128k"), ("sfx_owl", sfx_owl, "128k"), ("sfx_frog", sfx_frog, "128k"), ("sfx_rustle", sfx_rustle, "128k")):
        x = fn()
        wav = os.path.join(OUTD, name + ".wav")
        wavfile.write(wav, SR, (np.clip(x, -1, 1) * 32767).astype(np.int16))
        os.system(f"ffmpeg -hide_banner -loglevel error -y -i {wav} -codec:a libmp3lame -b:a {br} {os.path.join(OUTD, name + '.mp3')} && rm {wav}")
        print(name, f"{len(x) / SR:.1f}s")
