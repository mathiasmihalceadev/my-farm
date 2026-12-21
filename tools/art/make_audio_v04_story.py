"""v0.4 stage 2 sounds: the bow, the Old Bear's growl and roar, a journal page, searching a spot.

Usage: python3 tools/art/make_audio_v04_story.py   (writes into public/assets/audio)
"""
import os
import numpy as np
from scipy.io import wavfile
from make_audio import SR, t_axis, env_exp, bp, lp, hp, noise, reverb, finish, rng


def place(x, part, at):
    i = int(at * SR)
    n = min(len(part), len(x) - i)
    x[i:i + n] += part[:n]


def sfx_bow():
    """The string's twang and the arrow's hiss."""
    dur = .45
    x = np.zeros(int(SR * dur))
    t = t_axis(.25)
    f = 190 * (1 + .04 * np.exp(-t / .02))
    tw = np.sin(2 * np.pi * np.cumsum(f) / SR) * env_exp(.25, .06)
    tw += .4 * np.sin(4 * np.pi * np.cumsum(f) / SR) * env_exp(.25, .03)
    place(x, tw * .6, 0)
    place(x, bp(noise(.22), 2500, 8000) * env_exp(.22, .08) * .35, .02)
    return finish(reverb(x, .06, .3), .6)


def growl(dur, f0, rough):
    t = t_axis(dur)
    f = f0 * (1 + .18 * np.sin(np.pi * t / dur)) * (1 + .03 * np.sin(2 * np.pi * 7 * t))
    ph = 2 * np.pi * np.cumsum(f) / SR
    saw = 2 * ((ph / (2 * np.pi)) % 1) - 1
    g = saw * (1 + rough * np.sin(2 * np.pi * 23 * t))
    return bp(g, 70, 900) + bp(noise(dur), 120, 700) * .35


def sfx_bear():
    """The Old Bear's low growl."""
    dur = .9
    shape = np.clip(t_axis(dur) / .12, 0, 1) * np.exp(-np.clip(t_axis(dur) - .45, 0, None) / .25)
    return finish(reverb(growl(dur, 72, .6) * shape, .14, .5), .8)


def sfx_bear_roar():
    """A roar: louder, rising then falling, with breath."""
    dur = 1.3
    t = t_axis(dur)
    shape = np.clip(t / .2, 0, 1) * np.exp(-np.clip(t - .7, 0, None) / .3)
    x = growl(dur, 95, .9) * shape + bp(noise(dur), 300, 2500) * shape * .25
    return finish(reverb(x, .2, .6), .9)


def sfx_page():
    """A page turned: dry paper rustle."""
    dur = .35
    x = np.zeros(int(SR * dur))
    for k in range(5):
        ln = rng.uniform(.03, .07)
        place(x, bp(noise(ln), 1800, 7000) * env_exp(ln, ln * .4) * rng.uniform(.3, .6), k * .05 + rng.uniform(0, .02))
    return finish(reverb(x, .05, .25), .45)


def sfx_search():
    """Rummaging: wood and cloth knocks."""
    dur = .6
    x = np.zeros(int(SR * dur))
    for k in range(6):
        ln = rng.uniform(.03, .08)
        f = rng.uniform(180, 420)
        knock = np.sin(2 * np.pi * f * t_axis(ln)) * env_exp(ln, ln * .3)
        place(x, (knock * .5 + lp(noise(ln), 1500) * env_exp(ln, ln * .3) * .4) * rng.uniform(.4, .8), k * .085 + rng.uniform(0, .02))
    return finish(reverb(x, .06, .3), .55)


if __name__ == "__main__":
    OUTD = os.environ.get("AUDIO_OUT") or os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "..", "public", "assets", "audio")
    os.makedirs(OUTD, exist_ok=True)
    for name, fn in (("sfx_bow", sfx_bow), ("sfx_bear", sfx_bear), ("sfx_bear_roar", sfx_bear_roar), ("sfx_page", sfx_page), ("sfx_search", sfx_search)):
        wav = os.path.join(OUTD, name + ".wav")
        wavfile.write(wav, SR, (np.clip(fn(), -1, 1) * 32767).astype(np.int16))
        os.system(f"ffmpeg -hide_banner -loglevel error -y -i {wav} -codec:a libmp3lame -b:a 128k {os.path.join(OUTD, name + '.mp3')} && rm {wav}")
        print(name)
