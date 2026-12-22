"""v0.4 stage 4 audio: the abandoned village's music and its night ambience.

- music_village: a slow lament (doină de jale) on a reedy flute (caval-like: more upper harmonics and breath
  than the Codru's fluier) over a low A drone, a sparse plucked bass and, far off, a bell every few bars.
- amb_village_night: wind through empty yards, a sign creaking on its hinge, a far bell, a shutter knocking.

Usage: python3 tools/art/make_audio_v04_village.py   (writes into public/assets/audio)
"""
import os

import numpy as np
from scipy.io import wavfile

from make_audio import SR, t_axis, bp, lp, noise, reverb, rng, mtof, pluck
from make_audio_stage5 import seamless
from make_audio_v03_codru import drone, put, loop_of

BPM = 54
BEAT = 60 / BPM


def reed(freq, dur, vib=4.6):
    """A reedy, breathy flute: odd harmonics stronger, slow vibrato that grows, a soft attack."""
    t = t_axis(dur)
    v = 1 + .009 * np.sin(2 * np.pi * vib * t) * np.clip((t - .3) / .6, 0, 1)
    ph = 2 * np.pi * np.cumsum(freq * v) / SR
    x = np.sin(ph) + .3 * np.sin(2 * ph) + .28 * np.sin(3 * ph) + .1 * np.sin(5 * ph)
    breath = bp(noise(dur), freq * .9, min(freq * 5, 9000)) * .2
    e = np.clip(t / .12, 0, 1) * np.clip((dur - t) / .35, 0, 1)
    return (x + breath) * e


def bell(freq, dur):
    """A church bell far off: inharmonic partials with long decays, the hum lasting longest."""
    t = t_axis(dur)
    x = np.zeros_like(t)
    for r, a, d in ((.5, .5, 4.0), (1, 1, 2.6), (1.19, .5, 1.8), (1.5, .35, 1.4), (2, .3, 1.1), (2.74, .15, .7)):
        x += a * np.sin(2 * np.pi * freq * r * t) * np.exp(-t / d)
    return x * np.clip(t / .004, 0, 1)


# A minor with a raised 4th now and then (the lament's colour); (beat, beats, midi)
VILLAGE_MEL = [
    (0, 4, 69), (4, 2, 72), (6, 2, 71), (8, 6, 69), (14, 2, 67),
    (16, 3, 65), (19, 1, 67), (20, 2, 69), (22, 2, 68), (24, 8, 69),
    (32, 3, 76), (35, 1, 74), (36, 2, 72), (38, 2, 71), (40, 4, 72), (44, 2, 71), (46, 2, 69),
    (48, 3, 68), (51, 1, 69), (52, 2, 71), (54, 2, 68), (56, 8, 69),
]
BASS = [45, 41, 43, 40, 45, 41, 40, 45]  # every 8 beats


def music_village():
    beats = 64
    total = beats * BEAT
    n = int(SR * (total + 6))
    mel, low, far, dr = (np.zeros(n) for _ in range(4))
    for b, l, m in VILLAGE_MEL:
        put(mel, reed(mtof(m), l * BEAT + .5), b * BEAT)
    for k, m in enumerate(BASS):
        put(low, pluck(mtof(m), 3.5, bright=.25), k * 8 * BEAT)
        put(low, pluck(mtof(m + 7), 2.5, bright=.2) * .5, k * 8 * BEAT + 4 * BEAT)
    for k in (0, 2, 5):  # a bell far away, now and then
        put(far, bell(mtof(57), 6.0), k * 8 * BEAT + 2 * BEAT)
    put(dr, drone(mtof(33), total + 6) * .7 + drone(mtof(40), total + 6) * .25, 0)
    far = lp(far, 1800)
    mix = mel * .4 + low * .22 + far * .12 + dr * .12
    mix = reverb(mix, .45, 1.9)
    return loop_of(mix, total)


def creak(dur):
    """A sign swinging on a rusty hinge: a rasping tone sliding up and back."""
    t = t_axis(dur)
    f = 420 + 260 * np.sin(np.pi * t / dur)
    ph = 2 * np.pi * np.cumsum(f) / SR
    rasp = np.sign(np.sin(ph)) * (1 + .5 * np.sin(2 * np.pi * 37 * t))
    x = bp(rasp + .4 * noise(dur), 300, 2400)
    return x * np.sin(np.pi * t / dur) ** 2


def amb_village_night(dur=24.0):
    n = int(SR * (dur + 1))
    t = np.arange(n) / SR
    gust = .5 + .5 * np.sin(2 * np.pi * t / 9.5) ** 2
    wind = lp(rng.standard_normal(n), 380) * (.22 + .2 * gust) + bp(rng.standard_normal(n), 700, 2200) * .03 * gust
    x = wind
    for st in (2.5, 4.1, 13.0, 14.3, 19.6):  # the sign on its hinge, with the gusts
        put(x, creak(rng.uniform(.6, 1.0)) * .1, st)
    for st in (8.0,):  # the bell, far off
        put(x, lp(bell(mtof(57), 7.0), 1500) * .12, st)
    for st in (16.4, 16.75, 21.2):  # a loose shutter knocking
        d = t_axis(.08)
        put(x, bp(noise(.08), 150, 900) * np.exp(-d / .02) * .35, st)
    x = reverb(x, .3, 1.6)
    return seamless(x / np.max(np.abs(x)) * .5)


if __name__ == "__main__":
    OUTD = os.environ.get("AUDIO_OUT") or os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "..", "public", "assets", "audio")
    os.makedirs(OUTD, exist_ok=True)
    for name, fn, br in (("music_village", music_village, "160k"), ("amb_village_night", amb_village_night, "96k")):
        x = fn()
        wav = os.path.join(OUTD, name + ".wav")
        wavfile.write(wav, SR, (np.clip(x, -1, 1) * 32767).astype(np.int16))
        os.system(f"ffmpeg -hide_banner -loglevel error -y -i {wav} -codec:a libmp3lame -b:a {br} {os.path.join(OUTD, name + '.mp3')} && rm {wav}")
        print(name, f"{len(x) / SR:.1f}s")
