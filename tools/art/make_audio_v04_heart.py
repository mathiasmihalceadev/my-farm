"""v0.4 stage 6 sounds: the old Codru's music, Muma Pădurii's fight (and her forest giant), the ending, and a few
effects (roots bursting, the iele's dance, the green light).

Usage: python3 tools/art/make_audio_v04_heart.py   (writes into public/assets/audio)
"""
import os
import numpy as np
from scipy.io import wavfile
from make_audio import SR, t_axis, env_exp, bp, lp, noise, reverb, finish, rng, mtof, pluck
from make_audio_v03_codru import drone, put, loop_of


def pad(freq, dur, bright=.3):
    """A soft, slowly breathing pad: a few detuned partials."""
    t = t_axis(dur)
    x = np.zeros_like(t)
    for det in (-.004, 0, .005):
        for k, a in ((1, 1), (2, bright), (3, bright * .4)):
            x += a * np.sin(2 * np.pi * freq * (1 + det) * k * t + rng.uniform(0, 6))
    att = np.clip(t / (dur * .35), 0, 1)
    rel = np.clip((dur - t) / (dur * .35), 0, 1)
    return x * att * rel / 3


def flute(freq, dur, vib=5.0):
    """A breathy wooden flute (a caval): a sine with a little breath and a late vibrato."""
    t = t_axis(dur)
    v = 1 + .006 * np.sin(2 * np.pi * vib * t) * np.clip((t - .25) / .4, 0, 1)
    tone = np.sin(2 * np.pi * freq * np.cumsum(v) / SR) + .18 * np.sin(4 * np.pi * freq * np.cumsum(v) / SR)
    breath = bp(noise(dur), freq * .8, freq * 3) * .12
    shape = np.clip(t / .08, 0, 1) * np.clip((dur - t) / .2, 0, 1)
    return (tone + breath) * shape


def music_old_forest():
    """Eerie and ancient: a deep drone with a slow wobble, wide pads drifting between minor chords, a lone caval
    phrase far off, and a creak of old wood now and then."""
    bpm = 52
    beat = 60 / bpm
    total = 48 * beat
    n = int(SR * (total + 6))
    x = np.zeros(n)
    tt = np.arange(n) / SR
    x += drone(mtof(38), total + 6) * (.42 + .12 * np.sin(2 * np.pi * tt / 22))
    x += drone(mtof(45), total + 6) * .12
    chords = [(50, 53, 57), (48, 52, 55), (46, 50, 53), (45, 48, 52)]       # Dm, C, B♭, Am
    for i, ch in enumerate(chords * 3):
        for m in ch:
            put(x, pad(mtof(m + 12), 4.6 * beat, .25) * .14, i * 4 * beat)
    phrase = [(0, 2, 74), (2, 1, 72), (3, 3, 69), (6, 2, 70), (8, 4, 69)]
    for start in (6, 30):
        for b, d, m in phrase:
            put(x, flute(mtof(m), d * beat * 1.05) * .16, (start + b) * beat)
    for s in (14, 40):
        k = t_axis(1.6)
        put(x, bp(noise(1.6), 300, 900) * (np.sin(2 * np.pi * 7 * k) > .2) * np.exp(-k / .5) * .08, s * beat)
    x = reverb(x, .55, 2.6)
    return loop_of(x, total)


def music_boss_muma(giant=False):
    """Her fight: a rooted, stamping 6/8 over a growl of low strings; the giant's version is faster, heavier,
    with a drum on every beat and a wailing high line."""
    bpm = 104 if not giant else 120
    beat = 60 / bpm
    total = 48 * beat
    n = int(SR * (total + 5))
    x = np.zeros(n)
    tt = np.arange(n) / SR
    x += drone(mtof(33), total + 5) * (.5 + .2 * np.sin(2 * np.pi * tt / 8))
    x += drone(mtof(40), total + 5) * .16
    # stamps: low thumps in 6/8 (one-two-three, four-five-six), the giant hits every beat
    for b in range(48):
        if giant or b % 3 == 0:
            k = t_axis(.35)
            thump = np.sin(2 * np.pi * (60 + 40 * np.exp(-k / .03)) * k) * np.exp(-k / (.12 if b % 3 == 0 else .07))
            put(x, thump * (.75 if b % 6 == 0 else .45), b * beat)
        if b % 6 == 3:
            put(x, bp(noise(.12), 2000, 6000) * env_exp(.12, .03) * .12, b * beat)
    # a sawing line in D phrygian, low
    line = [62, 63, 62, 60, 58, 60, 62, 63, 65, 63, 62, 60]
    for i, m in enumerate(line * 2):
        put(x, pluck(mtof(m - 12), 1.4, bright=.6) * .3, i * 2 * beat)
    if giant:
        wail = [(0, 6, 74), (6, 6, 75), (12, 6, 77), (18, 6, 75), (24, 6, 74), (30, 6, 72), (36, 12, 74)]
        for b, d, m in wail:
            put(x, flute(mtof(m), d * beat, vib=6.5) * .14, b * beat)
    x = reverb(x, .4, 1.6)
    return loop_of(x, total)


def music_ending():
    """Warm and hopeful: a slow major tune on the caval over plucked chords, the drone resolving to D major."""
    bpm = 72
    beat = 60 / bpm
    total = 32 * beat
    n = int(SR * (total + 6))
    x = np.zeros(n)
    x += drone(mtof(38), total + 6) * .3
    chords = [(50, 54, 57), (55, 59, 62), (52, 55, 59), (57, 61, 64)]       # D, G, Em, A
    for i, ch in enumerate(chords * 2):
        for j, m in enumerate(ch):
            for r in range(2):
                put(x, pluck(mtof(m), 2.4, bright=.5) * .16, (i * 4 + r * 2) * beat + j * .12)
        put(x, pad(mtof(ch[0] + 12), 4.4 * beat, .3) * .1, i * 4 * beat)
    tune = [(0, 2, 74), (2, 1, 76), (3, 1, 78), (4, 4, 79), (8, 2, 78), (10, 2, 76), (12, 4, 74),
            (16, 2, 71), (18, 2, 74), (20, 4, 76), (24, 2, 78), (26, 2, 76), (28, 4, 74)]
    for b, d, m in tune:
        put(x, flute(mtof(m), d * beat * 1.05) * .2, b * beat)
    x = reverb(x, .45, 2.2)
    return loop_of(x, total)


def sfx_roots():
    """Roots tearing out of the ground: a cracking, a deep groan of earth."""
    dur = .9
    t = t_axis(dur)
    crack = bp(noise(dur), 900, 4000) * (rng.random(len(t)) < .02) * 3 * np.exp(-t / .25)
    groan = np.sin(2 * np.pi * (70 + 30 * t) * t) * np.exp(-t / .4)
    rumble = lp(noise(dur), 220) * np.exp(-t / .35)
    return finish(reverb(crack * .6 + groan * .5 + rumble * .7, .2, .6), .8)


def sfx_iele():
    """The iele's dance: a high, airy chime that circles (for their beckoning and their catch)."""
    dur = 2.2
    t = t_axis(dur)
    x = np.zeros_like(t)
    for i, m in enumerate((81, 84, 88, 86, 84, 81)):
        k = t_axis(1.0)
        put(x, np.sin(2 * np.pi * mtof(m) * k) * np.exp(-k / .35) * .5, i * .28)
    air = bp(noise(dur), 4000, 9000) * np.sin(np.pi * t / dur) ** 2 * .1
    pan = 1 + .3 * np.sin(2 * np.pi * 1.5 * t)
    return finish(reverb((x + air) * pan, .5, 1.8), .6)


def sfx_green_light():
    """The green light rising: a swelling, brightening shimmer resolving upwards."""
    dur = 2.6
    t = t_axis(dur)
    x = np.zeros_like(t)
    for f in (587.3, 740, 880, 1174.7):
        x += np.sin(2 * np.pi * f * t * (1 + .01 * t)) * np.clip(t / 1.2, 0, 1)
    x *= np.clip((dur - t) / .8, 0, 1)
    return finish(reverb(x * .25 + bp(noise(dur), 3000, 8000) * .03, .6, 2.0), .6)


if __name__ == "__main__":
    OUTD = os.environ.get("AUDIO_OUT") or os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "..", "public", "assets", "audio")
    os.makedirs(OUTD, exist_ok=True)
    for name, fn, br in (
        ("music_old_forest", music_old_forest, "96k"),
        ("music_boss_muma", music_boss_muma, "96k"),
        ("music_boss_muma_giant", lambda: music_boss_muma(True), "96k"),
        ("music_ending", music_ending, "96k"),
        ("sfx_roots", sfx_roots, "128k"),
        ("sfx_iele", sfx_iele, "128k"),
        ("sfx_green_light", sfx_green_light, "128k"),
    ):
        wav = os.path.join(OUTD, name + ".wav")
        wavfile.write(wav, SR, (np.clip(fn(), -1, 1) * 32767).astype(np.int16))
        os.system(f"ffmpeg -hide_banner -loglevel error -y -i {wav} -codec:a libmp3lame -b:a {br} {os.path.join(OUTD, name + '.mp3')} && rm {wav}")
        print(name)
