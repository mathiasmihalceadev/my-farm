"""v0.4 stage 5 sounds: the deep cave's ambience, bats, falling rocks, the toad's slam, the gold dust, and
Vâlva Băilor's fight music.

Usage: python3 tools/art/make_audio_v04_deep_cave.py   (writes into public/assets/audio)
"""
import os
import numpy as np
from scipy.io import wavfile
from make_audio import SR, t_axis, env_exp, bp, lp, hp, noise, reverb, finish, rng, mtof, pluck
from make_audio_v03_codru import drone, put, loop_of
from make_audio_stage5 import seamless


def amb_deep_cave(dur=18.0):
    """Deeper than the cave above: a low rumble, slow drips that ring, and far water lapping."""
    n = int(SR * (dur + 1))
    t = np.arange(n) / SR
    x = lp(rng.standard_normal(n), 70) * (.55 + .15 * np.sin(2 * np.pi * t / 9))
    # far water: soft filtered noise in slow swells
    x += bp(rng.standard_normal(n), 250, 900) * .05 * (.5 + .5 * np.sin(2 * np.pi * t / 5.5) ** 2)
    for _ in range(int(dur * .9)):
        f = rng.uniform(600, 1600)
        d = t_axis(.25)
        drip = np.sin(2 * np.pi * np.cumsum(f * (1 + .6 * d / .25)) / SR) * np.exp(-d / .06)
        put(x, drip * rng.uniform(.06, .16), rng.uniform(0, dur))
    x = reverb(x, .65, 3.0)
    return seamless(x / np.max(np.abs(x)) * .45)


def sfx_bats():
    """A flock taking off: wing flutter and thin high squeaks."""
    dur = 1.4
    t = t_axis(dur)
    flutter = bp(noise(dur), 300, 1800) * (.5 + .5 * np.sign(np.sin(2 * np.pi * 17 * t))) * np.exp(-t / .6)
    x = flutter * .6
    for _ in range(6):
        d = t_axis(.06)
        f = rng.uniform(5200, 7600)
        sq = np.sin(2 * np.pi * np.cumsum(f * (1 - .2 * d / .06)) / SR) * np.sin(np.pi * d / .06)
        put(x, sq * .18, rng.uniform(0, .9))
    return finish(reverb(x, .3, 1.2), .6)


def sfx_rock_fall():
    """Stone grinding loose overhead and pebbles trickling."""
    dur = 1.2
    t = t_axis(dur)
    grind = lp(noise(dur), 300) * np.clip(t / .3, 0, 1) * np.exp(-np.clip(t - .5, 0, None) / .25)
    x = grind * .8
    for _ in range(10):
        put(x, bp(noise(.04), 1500, 5000) * env_exp(.04, .01) * rng.uniform(.1, .3), rng.uniform(.2, 1.1))
    return finish(reverb(x, .4, 1.6), .7)


def sfx_slam():
    """A heavy stone body landing: a deep thud and a crack."""
    dur = 1.0
    t = t_axis(dur)
    thud = np.sin(2 * np.pi * 48 * t * (1 - .35 * t)) * np.exp(-t / .18)
    crack = hp(noise(dur), 1200) * np.exp(-t / .04) * .5
    debris = bp(noise(dur), 400, 2500) * np.exp(-t / .25) * .25
    return finish(reverb(thud + crack + debris, .35, 1.8), .9)


def sfx_gold_dust():
    """A shimmer of gold: a quick rising sparkle of bright partials."""
    dur = 1.1
    x = np.zeros(int(SR * dur))
    for i in range(14):
        f = mtof(84 + rng.integers(0, 14))
        put(x, pluck(f, .5, bright=.9) * .12, i * .05 + rng.uniform(0, .03))
    t = t_axis(dur)
    x += bp(noise(dur), 4000, 9000) * np.sin(np.pi * np.clip(t / dur, 0, 1)) * .05
    return finish(reverb(x, .45, 1.4), .6)


def music_boss_valva():
    """Under the mountain: a slow ominous drone, a hammered low pulse like picks in rock, a modal motif."""
    bpm = 72
    beat = 60 / bpm
    total = 32 * beat
    n = int(SR * (total + 5))
    x = np.zeros(n)
    tt = np.arange(n) / SR
    sw = .5 + .5 * np.sin(2 * np.pi * tt / 12)
    x += (drone(mtof(31), total + 5) * .6 + drone(mtof(38), total + 5) * .25 * sw) * .7
    # picks in the rock: a dry knock on 1 and the "and" of 3
    for b in range(32):
        k = t_axis(.2)
        knock = (np.sin(2 * np.pi * 90 * k) * .6 + bp(noise(.2), 800, 2600) * .5) * np.exp(-k / .05)
        put(x, knock * (.5 if b % 4 == 0 else .25 if b % 4 == 2 else 0), b * beat)
    # the motif: G phrygian, a falling line, answered higher
    phrase = [(0, 67), (1, 68), (2, 67), (3, 65), (4, 63), (6, 62)]
    for start in (2, 10, 18, 26):
        lift = 12 if start in (10, 26) else 0
        for off, m in phrase:
            put(x, pluck(mtof(m + lift - 12), 2.0, bright=.35) * .3, (start + off * .5) * beat)
    # water dripping in the dark between the phrases
    for s in (7, 15, 23, 31):
        d = t_axis(.25)
        put(x, np.sin(2 * np.pi * np.cumsum(1300 * (1 + .6 * d / .25)) / SR) * np.exp(-d / .06) * .15, s * beat)
    x = reverb(x, .5, 2.4)
    return loop_of(x, total)


if __name__ == "__main__":
    OUTD = os.environ.get("AUDIO_OUT") or os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "..", "public", "assets", "audio")
    os.makedirs(OUTD, exist_ok=True)
    for name, fn, br in (("amb_deep_cave", amb_deep_cave, "96k"), ("sfx_bats", sfx_bats, "128k"), ("sfx_rock_fall", sfx_rock_fall, "128k"),
                         ("sfx_slam", sfx_slam, "128k"), ("sfx_gold_dust", sfx_gold_dust, "128k"), ("music_boss_valva", music_boss_valva, "128k")):
        wav = os.path.join(OUTD, name + ".wav")
        wavfile.write(wav, SR, (np.clip(fn(), -1, 1) * 32767).astype(np.int16))
        os.system(f"ffmpeg -hide_banner -loglevel error -y -i {wav} -codec:a libmp3lame -b:a {br} {os.path.join(OUTD, name + '.mp3')} && rm {wav}")
        print(name)
