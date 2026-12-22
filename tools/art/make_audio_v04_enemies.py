"""v0.4 stage 3 sounds: the wolves' howl and growl, the spiriduș's giggle and its puff of smoke.

Usage: python3 tools/art/make_audio_v04_enemies.py   (writes into public/assets/audio)
"""
import os
import numpy as np
from scipy.io import wavfile
from make_audio import SR, t_axis, env_exp, bp, lp, noise, reverb, finish, rng
from make_audio_v04_story import growl, place


def sfx_wolf_howl():
    """A long howl: rising, holding with vibrato, falling away; a second voice joins further off."""
    dur = 2.6
    x = np.zeros(int(SR * dur))

    def voice(ln, f0, peak, fall):
        t = t_axis(ln)
        rise = np.clip(t / (ln * .3), 0, 1)
        f = f0 * (1 + .55 * rise ** .6) * (1 - fall * np.clip((t - ln * .65) / (ln * .35), 0, 1)) * (1 + .012 * np.sin(2 * np.pi * 5.5 * t))
        ph = 2 * np.pi * np.cumsum(f) / SR
        tone = np.sin(ph) + .35 * np.sin(2 * ph) + .12 * np.sin(3 * ph)
        shape = np.clip(t / .25, 0, 1) * np.clip((ln - t) / .5, 0, 1)
        breath = bp(noise(ln), 500, 2500) * .05
        return (tone + breath) * shape * peak

    place(x, voice(2.1, 330, .8, .35), 0)
    place(x, lp(voice(1.6, 400, .35, .3), 2500), .8)
    return finish(reverb(x, .35, 1.4), .75)


def sfx_wolf_growl():
    """A short rumbling snarl before the lunge."""
    dur = .6
    t = t_axis(dur)
    shape = np.clip(t / .06, 0, 1) * np.exp(-np.clip(t - .35, 0, None) / .12)
    x = growl(dur, 110, .8) * shape + bp(noise(dur), 900, 3000) * shape * .12
    return finish(reverb(x, .1, .4), .7)


def sfx_spiridus_laugh():
    """A quick high giggle: 'hi-hi-hi-hi', falling a little."""
    dur = .9
    x = np.zeros(int(SR * dur))
    for k in range(5):
        ln = .09
        t = t_axis(ln)
        f0 = 900 - k * 45 + rng.uniform(-20, 20)
        f = f0 * (1 + .15 * np.sin(np.pi * t / ln))
        ph = 2 * np.pi * np.cumsum(f) / SR
        syl = (np.sin(ph) + .4 * np.sin(2 * ph) + .2 * np.sin(3 * ph)) * np.sin(np.pi * t / ln) ** 1.5
        syl += bp(noise(ln), 3000, 7000) * env_exp(ln, .015) * .15
        place(x, syl * (.8 - k * .08), .03 + k * .14)
    return finish(reverb(x, .2, .5), .6)


def sfx_poof():
    """A soft puff of smoke with a little sparkle."""
    dur = .7
    x = np.zeros(int(SR * dur))
    t = t_axis(.45)
    whoosh = lp(noise(.45), 900) * np.clip(t / .02, 0, 1) * np.exp(-t / .12)
    place(x, whoosh * .9, 0)
    for k in range(6):
        ln = .06
        f = rng.uniform(2500, 4200)
        place(x, np.sin(2 * np.pi * f * t_axis(ln)) * env_exp(ln, .02) * .18, .08 + k * .05)
    return finish(reverb(x, .25, .6), .6)


if __name__ == "__main__":
    OUTD = os.environ.get("AUDIO_OUT") or os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "..", "public", "assets", "audio")
    os.makedirs(OUTD, exist_ok=True)
    for name, fn in (("sfx_wolf_howl", sfx_wolf_howl), ("sfx_wolf_growl", sfx_wolf_growl), ("sfx_spiridus_laugh", sfx_spiridus_laugh), ("sfx_poof", sfx_poof)):
        wav = os.path.join(OUTD, name + ".wav")
        wavfile.write(wav, SR, (np.clip(fn(), -1, 1) * 32767).astype(np.int16))
        os.system(f"ffmpeg -hide_banner -loglevel error -y -i {wav} -codec:a libmp3lame -b:a 128k {os.path.join(OUTD, name + '.mp3')} && rm {wav}")
        print(name)
