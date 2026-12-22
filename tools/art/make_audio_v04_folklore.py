"""v0.4 stage 4 sounds: the strigoi's hiss, the Mayor's mist, the church bell, and the Mayor Strigoi's fight music.

Usage: python3 tools/art/make_audio_v04_folklore.py   (writes into public/assets/audio)
"""
import os
import numpy as np
from scipy.io import wavfile
from make_audio import SR, t_axis, env_exp, bp, lp, hp, noise, reverb, finish, rng, mtof, pluck
from make_audio_v03_codru import drone, put, loop_of


def sfx_strigoi_hiss():
    """A dry, breathy hiss with a rattle in the throat, rising then cut off."""
    dur = .8
    t = t_axis(dur)
    shape = np.clip(t / .08, 0, 1) * np.exp(-np.clip(t - .45, 0, None) / .12)
    hiss = bp(noise(dur), 2200, 7000) * (1 + .5 * np.sin(2 * np.pi * 31 * t))
    throat = bp(noise(dur), 180, 700) * (.6 + .4 * np.sign(np.sin(2 * np.pi * 19 * t)))
    return finish(reverb((hiss * .7 + throat * .35) * shape, .2, .5), .65)


def sfx_mist():
    """A cold whoosh, swelling and falling, with a faint high shimmer."""
    dur = 1.4
    t = t_axis(dur)
    shape = np.sin(np.pi * np.clip(t / dur, 0, 1)) ** 1.5
    whoosh = lp(noise(dur), 700) * (1 + .3 * np.sin(2 * np.pi * 3 * t))
    shimmer = sum(np.sin(2 * np.pi * f * t + rng.uniform(0, 6)) for f in (1760, 2093, 2637)) * .03
    return finish(reverb((whoosh * .8 + shimmer) * shape, .5, 1.6), .6)


def bell(f0, dur):
    """A church bell: inharmonic partials (hum, prime, tierce, quint, nominal), long decays."""
    t = t_axis(dur)
    x = np.zeros_like(t)
    for ratio, amp, dec in ((.5, .5, 5.0), (1.0, 1.0, 3.2), (1.2, .55, 2.4), (1.5, .35, 1.8), (2.0, .45, 1.5), (2.5, .2, .9), (3.0, .12, .6)):
        x += amp * np.sin(2 * np.pi * f0 * ratio * t * (1 + .0007 * np.sin(2 * np.pi * 1.3 * t))) * np.exp(-t / dec)
    strike = bp(noise(.06), 1500, 6000) * env_exp(.06, .01) * .5
    x[: len(strike)] += strike
    return x * np.clip(t / .004, 0, 1)


def sfx_bell():
    """The church bell tolls twice."""
    dur = 5.0
    x = np.zeros(int(SR * dur))
    put(x, bell(196, 4.2), 0)
    put(x, bell(196, 2.6) * .8, 2.2)
    return finish(reverb(x, .35, 1.8), .85)


def music_boss_strigoi():
    """Tense and slow: a low drone that swells, a ticking pulse, a minor-second motif high up, a far bell."""
    bpm = 60
    beat = 60 / bpm
    total = 32 * beat
    n = int(SR * (total + 5))
    x = np.zeros(n)
    tt = np.arange(n) / SR
    sw = .55 + .45 * np.sin(2 * np.pi * tt / 16)
    x += (drone(mtof(33), total + 5) * .55 + drone(mtof(34), total + 5) * .18 * sw) * .7
    # the pulse: a muffled low knock on every beat, louder on the first of four
    for b in range(32):
        k = t_axis(.25)
        knock = np.sin(2 * np.pi * 55 * k * (1 - .3 * k)) * np.exp(-k / .07)
        put(x, knock * (.55 if b % 4 == 0 else .3), b * beat)
    # the motif: E5-F5, then A4-B♭4, plucked and thin
    for start, notes in ((2, (76, 77)), (6, (69, 70)), (10, (76, 77)), (14, (72, 71)), (18, (76, 77)), (22, (69, 70)), (26, (74, 75)), (29, (69, 68))):
        for j, m in enumerate(notes):
            put(x, pluck(mtof(m), 2.2, bright=.25) * .28, (start + j * .75) * beat)
    # a high scrape now and then
    for s in (8, 24):
        d = t_axis(2.0)
        put(x, bp(noise(2.0), 3000, 6000) * np.sin(np.pi * d / 2.0) ** 2 * .06, s * beat)
    put(x, bell(98, 4.5) * .25, 16 * beat)
    x = reverb(x, .45, 1.8)
    return loop_of(x, total)


if __name__ == "__main__":
    OUTD = os.environ.get("AUDIO_OUT") or os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "..", "public", "assets", "audio")
    os.makedirs(OUTD, exist_ok=True)
    for name, fn, br in (("sfx_strigoi_hiss", sfx_strigoi_hiss, "128k"), ("sfx_mist", sfx_mist, "128k"), ("sfx_bell", sfx_bell, "128k"), ("music_boss_strigoi", music_boss_strigoi, "128k")):
        wav = os.path.join(OUTD, name + ".wav")
        wavfile.write(wav, SR, (np.clip(fn(), -1, 1) * 32767).astype(np.int16))
        os.system(f"ffmpeg -hide_banner -loglevel error -y -i {wav} -codec:a libmp3lame -b:a {br} {os.path.join(OUTD, name + '.mp3')} && rm {wav}")
        print(name)
