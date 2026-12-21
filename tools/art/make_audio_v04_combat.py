"""v0.4 stage 1 sounds: fighting (swing, sling, hit, hurt, roll), enemies (boar, hiss, enemy down) and the nest breaking.

Usage: python3 tools/art/make_audio_v04_combat.py   (writes into public/assets/audio)
"""
import os
import numpy as np
from scipy.io import wavfile
from make_audio import SR, t_axis, env_exp, bp, lp, hp, noise, reverb, finish, rng


def place(x, part, at):
    i = int(at * SR)
    n = min(len(part), len(x) - i)
    x[i:i + n] += part[:n]


def sweep_tone(f0, f1, dur, decay):
    t = t_axis(dur)
    f = f0 + (f1 - f0) * t / dur
    return np.sin(2 * np.pi * np.cumsum(f) / SR) * env_exp(dur, decay)


def sfx_swing():
    """A short whoosh of a club or blade through the air."""
    dur = .32
    t = t_axis(dur)
    sweep = np.exp(-((t - .1) / .055) ** 2)
    centre = 900 + 2200 * np.clip(t / .16, 0, 1)
    x = bp(noise(dur), 400, 4200) * sweep
    x = x * .7 + hp(noise(dur), 3000) * sweep * .12 * np.sin(2 * np.pi * centre * t / 40)
    return finish(reverb(x, .08, .4), .55)


def sfx_sling():
    """The sling's thwip and the stone leaving."""
    dur = .3
    x = np.zeros(int(SR * dur))
    place(x, sweep_tone(380, 1400, .09, .04) * .5, 0)
    place(x, bp(noise(.18), 1200, 5000) * env_exp(.18, .05) * .5, .02)
    return finish(reverb(x, .08, .4), .55)


def sfx_hit():
    """A dull thump with a crack: a blow lands on an enemy."""
    dur = .28
    x = np.zeros(int(SR * dur))
    place(x, sweep_tone(170, 60, .18, .05) * .9, 0)
    place(x, lp(noise(.1), 2200) * env_exp(.1, .02) * .7, 0)
    place(x, hp(noise(.02), 3500) * env_exp(.02, .004) * .5, 0)
    return finish(reverb(x, .06, .3), .8)


def sfx_hurt():
    """The farmer is hit: a low thud and a short grunt-like drop."""
    dur = .38
    x = np.zeros(int(SR * dur))
    place(x, sweep_tone(130, 55, .2, .06), 0)
    t = t_axis(.22)
    f = 260 - 110 * t / .22
    voice = np.sign(np.sin(2 * np.pi * np.cumsum(f) / SR)) * env_exp(.22, .07, .01)
    place(x, lp(voice, 900) * .35, .02)
    return finish(reverb(x, .08, .4), .75)


def sfx_roll():
    """A quick tumble over grass and earth."""
    dur = .34
    t = t_axis(dur)
    body = lp(noise(dur), 900) * np.exp(-((t - .12) / .09) ** 2)
    x = body * .8
    for k in range(4):
        place(x, bp(noise(.03), 1500, 5000) * env_exp(.03, .008) * .25, .03 + k * .06 + rng.uniform(0, .015))
    return finish(reverb(x, .05, .3), .5)


def sfx_boar():
    """A boar's grunt: low, rough and nasal."""
    dur = .55
    x = np.zeros(int(SR * dur))
    for st, f0, ln in ((0, 120, .2), (.24, 105, .26)):
        t = t_axis(ln)
        f = f0 * (1 + .25 * np.sin(np.pi * t / ln))
        ph = 2 * np.pi * np.cumsum(f) / SR
        saw = 2 * ((ph / (2 * np.pi)) % 1) - 1
        rough = 1 + .5 * np.sin(2 * np.pi * 31 * t)
        g = bp(saw * rough, 180, 1400) * env_exp(ln, ln * .5, .02) + bp(noise(ln), 300, 1200) * env_exp(ln, ln * .3) * .3
        place(x, g, st)
    return finish(reverb(x, .1, .5), .7)


def sfx_hiss():
    """A viper's hiss."""
    dur = .6
    t = t_axis(dur)
    shape = np.clip(t / .06, 0, 1) * np.exp(-np.clip(t - .2, 0, None) / .14)
    x = bp(noise(dur), 3500, 9000) * shape * (1 + .2 * np.sin(2 * np.pi * 18 * t))
    return finish(reverb(x, .06, .3), .5)


def sfx_enemy_down():
    """An enemy falls: a soft thud and a falling chirp."""
    dur = .5
    x = np.zeros(int(SR * dur))
    place(x, sweep_tone(520, 180, .25, .1) * .45, 0)
    place(x, sweep_tone(110, 45, .25, .08) * .8, .12)
    place(x, lp(noise(.15), 1200) * env_exp(.15, .04) * .5, .12)
    return finish(reverb(x, .12, .5), .7)


def sfx_crunch():
    """Paper and twigs breaking: the wasp nest falls apart."""
    dur = .5
    x = np.zeros(int(SR * dur))
    for k in range(16):
        st = rng.uniform(0, .3)
        ln = rng.uniform(.01, .04)
        place(x, bp(noise(ln), rng.uniform(1200, 2500), 7000) * env_exp(ln, ln * .3) * rng.uniform(.2, .6), st)
    place(x, lp(noise(.2), 700) * env_exp(.2, .05) * .4, 0)
    return finish(reverb(x, .1, .4), .65)


if __name__ == "__main__":
    OUTD = os.environ.get("AUDIO_OUT") or os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "..", "public", "assets", "audio")
    os.makedirs(OUTD, exist_ok=True)
    for name, fn in (("sfx_swing", sfx_swing), ("sfx_sling", sfx_sling), ("sfx_hit", sfx_hit), ("sfx_hurt", sfx_hurt),
                     ("sfx_roll", sfx_roll), ("sfx_boar", sfx_boar), ("sfx_hiss", sfx_hiss),
                     ("sfx_enemy_down", sfx_enemy_down), ("sfx_crunch", sfx_crunch)):
        wav = os.path.join(OUTD, name + ".wav")
        wavfile.write(wav, SR, (np.clip(fn(), -1, 1) * 32767).astype(np.int16))
        os.system(f"ffmpeg -hide_banner -loglevel error -y -i {wav} -codec:a libmp3lame -b:a 128k {os.path.join(OUTD, name + '.mp3')} && rm {wav}")
        print(name)
