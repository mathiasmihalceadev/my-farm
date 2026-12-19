"""v0.3 stage 3 sounds: fishing (cast, plop, bite, reel, catch, escape) and cooking (fire, sizzle).

Usage: python3 tools/art/make_audio_v03_fishing.py   (writes into public/assets/audio)
"""
import os
import numpy as np
from scipy.io import wavfile
from make_audio import SR, t_axis, env_exp, bp, lp, hp, noise, reverb, finish, rng


def place(x, part, at):
    i = int(at * SR)
    n = min(len(part), len(x) - i)
    x[i:i + n] += part[:n]


def bubble(f0, dur=.05, rise=1.6, decay=.015):
    t = t_axis(dur)
    return np.sin(2 * np.pi * np.cumsum(f0 * (1 + rise * t / dur)) / SR) * np.exp(-t / decay)


def sfx_cast():
    """A swish of the rod through the air and the reel spinning out."""
    dur = .6
    t = t_axis(dur)
    sweep = np.exp(-((t - .12) / .07) ** 2)
    whoosh = bp(noise(dur), 500, 3500) * sweep
    x = whoosh * .8
    for k in range(14):  # reel clicks, slowing down
        st = .14 + .025 * k + .0015 * k * k
        click = hp(noise(.008), 2500) * env_exp(.008, .002)
        place(x, click * (0.35 - k * .018), st)
    return finish(reverb(x, .1, .5), .6)


def sfx_plop():
    """The bobber landing in the water."""
    dur = .45
    x = np.zeros(int(SR * dur))
    place(x, bubble(420, .09, 1.4, .03), 0)
    place(x, lp(noise(.2), 1800) * env_exp(.2, .04) * .4, 0)
    for k in range(5):
        place(x, bubble(rng.uniform(700, 1200), .04) * .25, .05 + k * .04 + rng.uniform(0, .02))
    return finish(reverb(x, .15, .5), .65)


def sfx_bite():
    """A bright double ping: something bites!"""
    dur = .5
    x = np.zeros(int(SR * dur))
    for st, f in ((0, 1568), (.09, 2093)):
        t = t_axis(.3)
        tone = (np.sin(2 * np.pi * f * t) + .3 * np.sin(2 * np.pi * 2 * f * t)) * env_exp(.3, .08, .003)
        place(x, tone * .6, st)
    place(x, bubble(500, .08, 1.2, .025) * .5, .02)
    return finish(reverb(x, .18, .6), .7)


def sfx_reel():
    """The reel ratchet as the fish is hooked."""
    dur = .5
    x = np.zeros(int(SR * dur))
    for k in range(18):
        click = bp(noise(.01), 1800, 6000) * env_exp(.01, .0025)
        place(x, click * (.5 + .3 * (k % 2)), .012 + k * .026)
    return finish(reverb(x, .08, .4), .55)


def sfx_catch():
    """A splash out of the water and a happy little arpeggio."""
    dur = 1.0
    x = np.zeros(int(SR * dur))
    place(x, bp(noise(.35), 300, 4000) * env_exp(.35, .07) * .7, 0)
    for k in range(8):
        place(x, bubble(rng.uniform(600, 1400), .05) * .3, rng.uniform(0, .25))
    for k, m in enumerate((72, 76, 79, 84)):
        f = 440 * 2 ** ((m - 69) / 12)
        t = t_axis(.45)
        tone = (np.sin(2 * np.pi * f * t) + .25 * np.sin(2 * np.pi * 2 * f * t)) * env_exp(.45, .14, .004)
        place(x, tone * .32, .18 + k * .07)
    return finish(reverb(x, .22, .7), .7)


def sfx_escape():
    """A splash and a falling tone: it got away."""
    dur = .7
    x = np.zeros(int(SR * dur))
    place(x, bp(noise(.3), 250, 3000) * env_exp(.3, .06) * .7, 0)
    t = t_axis(.45)
    f = 520 * np.exp(-t / .35)
    place(x, np.sin(2 * np.pi * np.cumsum(f + 180) / SR) * env_exp(.45, .18, .01) * .35, .08)
    return finish(reverb(x, .18, .6), .6)


def sfx_fire():
    """Kindling catching: a soft whoomp and crackles."""
    dur = 1.1
    t = t_axis(dur)
    whoomp = lp(noise(dur), 500) * np.exp(-((t - .12) / .1) ** 2) * 1.4
    x = whoomp + lp(hp(noise(dur), 600), 3000) * .12 * np.clip(t / .2, 0, 1) * np.clip((dur - t) / .4, 0, 1)
    for _ in range(26):
        place(x, hp(noise(.006), 1500) * env_exp(.006, .0015) * rng.uniform(.3, .9), rng.uniform(.1, dur - .05))
    return finish(reverb(x, .12, .5), .6)


def sfx_cook():
    """A short sizzle in the pan."""
    dur = .8
    t = t_axis(dur)
    sizzle = hp(noise(dur), 2500) * (.6 + .4 * np.sin(2 * np.pi * 7 * t) ** 2)
    x = sizzle * np.clip(t / .05, 0, 1) * np.clip((dur - t) / .3, 0, 1) * .5
    for _ in range(30):
        place(x, hp(noise(.004), 3000) * env_exp(.004, .001) * rng.uniform(.3, .8), rng.uniform(.02, dur - .05))
    return finish(reverb(x, .1, .4), .5)


if __name__ == "__main__":
    OUTD = os.environ.get("AUDIO_OUT") or os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "..", "public", "assets", "audio")
    os.makedirs(OUTD, exist_ok=True)
    for name, fn in (("sfx_cast", sfx_cast), ("sfx_plop", sfx_plop), ("sfx_bite", sfx_bite), ("sfx_reel", sfx_reel),
                     ("sfx_catch", sfx_catch), ("sfx_escape", sfx_escape), ("sfx_fire", sfx_fire), ("sfx_cook", sfx_cook)):
        wav = os.path.join(OUTD, name + ".wav")
        wavfile.write(wav, SR, (np.clip(fn(), -1, 1) * 32767).astype(np.int16))
        os.system(f"ffmpeg -hide_banner -loglevel error -y -i {wav} -codec:a libmp3lame -b:a 128k {os.path.join(OUTD, name + '.mp3')} && rm {wav}")
        print(name)
