"""Stage 2 sounds: hoe, scythe, pickup, tree fall, eat, no energy."""
import os
import numpy as np
from make_audio import (SR, t_axis, env_exp, bp, lp, hp, noise, reverb, finish, rng)
from scipy.io import wavfile

def sfx_hoe():
    dur = 0.4
    t = t_axis(dur)
    thud = lp(noise(dur), 300) * env_exp(dur, 0.05) * 2.2
    crunch = bp(noise(dur), 600, 2600) * env_exp(dur, 0.06, 0.004)
    grains = (rng.random(len(t)) < .012) * rng.standard_normal(len(t))
    grains = bp(grains, 1500, 5000) * env_exp(dur, 0.12) * 1.5
    scrape = bp(noise(dur), 2000, 3500) * env_exp(dur, 0.02) * .4
    return finish(reverb(thud + crunch * .6 + grains + scrape, .1, .5), .75)

def sfx_scythe():
    dur = 0.38
    t = t_axis(dur)
    out = np.zeros(len(t))
    n = noise(dur)
    # swish: band-pass whose centre sweeps up then down
    for k in range(6):
        lo = 800 + 700 * k; hi = lo + 900
        w = np.exp(-((t - (0.06 + 0.035 * k)) / 0.05) ** 2)
        out += bp(n, lo, hi) * w
    cut = bp(noise(dur), 3500, 7000) * np.exp(-((t - .2) / .03) ** 2) * .6
    return finish(out + cut, .6)

def sfx_pickup():
    dur = 0.18
    t = t_axis(dur)
    f = 600 + 900 * np.minimum(1, t / 0.06)
    pop = np.sin(2 * np.pi * np.cumsum(f) / SR) * env_exp(dur, 0.05, 0.002)
    blip = np.sin(2 * np.pi * 1760 * t) * env_exp(dur, 0.04) * np.clip((t - .05) / .005, 0, 1) * .4
    return finish(pop + blip, .55)

def sfx_tree_fall():
    dur = 2.0
    t = t_axis(dur)
    # creak: slowly gliding resonant tone with rough modulation
    f = 180 + 60 * np.sin(t * 5) - 50 * t
    creak = np.sin(2 * np.pi * np.cumsum(f) / SR) * (0.5 + 0.5 * np.sign(np.sin(2 * np.pi * 38 * t)))
    creak = bp(creak, 200, 1800) * np.clip((0.9 - t) / 0.2, 0, 1) * np.clip(t / 0.1, 0, 1) * .5
    # leaves rushing
    rush = bp(noise(dur), 1500, 6000) * np.exp(-((t - 0.95) / 0.22) ** 2) * .7
    # crash at ~1.05 s
    tc = np.clip(t - 1.05, 0, None)
    crash = lp(noise(dur), 220) * np.exp(-tc / 0.18) * (t > 1.05) * 3
    thump = np.sin(2 * np.pi * 55 * tc) * np.exp(-tc / 0.25) * (t > 1.05) * 1.2
    snap = bp(noise(dur), 900, 3000) * np.exp(-tc / 0.05) * (t > 1.05)
    return finish(reverb(creak + rush + crash + thump + snap, .25, 1.1), .85)

def sfx_eat():
    dur = 0.6
    x = np.zeros(int(SR * dur))
    for st in (0.0, 0.25):
        d = 0.14
        bite = bp(noise(d), 700, 4500) * env_exp(d, 0.03, 0.003)
        bite += (rng.random(len(bite)) < .05) * rng.standard_normal(len(bite)) * env_exp(d, 0.05) * .8
        i = int(st * SR)
        x[i:i + len(bite)] += bite
    return finish(x, .6)

def sfx_no_energy():
    dur = 0.45
    t = t_axis(dur)
    f = 330 * np.exp(-t / 0.5)
    tone = (np.sin(2 * np.pi * np.cumsum(f) / SR) + .3 * np.sin(4 * np.pi * np.cumsum(f) / SR)) * env_exp(dur, 0.18, 0.01)
    return finish(lp(tone, 1800), .5)

if __name__ == "__main__":
    OUTD = os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "..", "public", "assets", "audio")
    os.makedirs(OUTD, exist_ok=True)
    for name, fn in (("sfx_hoe", sfx_hoe), ("sfx_scythe", sfx_scythe), ("sfx_pickup", sfx_pickup),
                     ("sfx_tree_fall", sfx_tree_fall), ("sfx_eat", sfx_eat), ("sfx_no_energy", sfx_no_energy)):
        x = fn()
        wav = os.path.join(OUTD, f"{name}.wav")
        wavfile.write(wav, SR, (np.clip(x, -1, 1) * 32767).astype(np.int16))
        os.system(f"ffmpeg -hide_banner -loglevel error -y -i {wav} -codec:a libmp3lame -b:a 160k {os.path.join(OUTD, name + '.mp3')} && rm {wav}")
        print(name, f"{len(x) / SR:.2f}s peak {np.abs(x).max():.2f}")
