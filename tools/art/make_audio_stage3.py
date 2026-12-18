"""Stage 3 sounds: plant, refill, rain loop.

Usage: python3 tools/art/make_audio_stage3.py   (writes into public/assets/audio)
"""
import os
import numpy as np
from scipy.io import wavfile
from make_audio import SR, t_axis, env_exp, bp, lp, hp, noise, reverb, finish, rng

def sfx_plant():
    dur = 0.45
    x = np.zeros(int(SR * dur))
    for st, g in ((0.0, 1.0), (0.12, .7)):  # two soft pats of soil
        d = 0.12
        pat = lp(noise(d), 500) * env_exp(d, 0.03, 0.004) * 2 * g
        pat += bp(noise(d), 800, 2500) * env_exp(d, 0.02) * .5 * g
        i = int(st * SR); x[i:i + len(pat)] += pat
    seeds = (rng.random(len(x)) < .004) * rng.standard_normal(len(x))  # seed rattle
    x += hp(seeds, 3000) * np.exp(-t_axis(dur) / 0.08) * 1.2
    return finish(x, .6)

def sfx_refill():
    dur = 0.9
    t = t_axis(dur)
    x = lp(hp(noise(dur), 300), 2500) * .25 * np.clip(t / .05, 0, 1) * np.clip((dur - t) / .2, 0, 1)
    for k in range(26):  # bubbles rising in pitch as the can fills
        st = .03 + k * .03 + rng.uniform(0, .015)
        f0 = 350 + k * 28 + rng.uniform(-20, 20)
        bd = .045; bt = t_axis(bd)
        b = np.sin(2 * np.pi * np.cumsum(f0 * (1 + 1.2 * bt / bd)) / SR) * np.exp(-bt / .015)
        i = int(st * SR); x[i:i + len(b)] += b * .35
    return finish(reverb(x, .12, .5), .65)

def sfx_rain(dur=8.0):
    """Seamless loop: the tail is cross-faded into the head."""
    fade = 1.0
    n = int(SR * (dur + fade))
    t = np.arange(n) / SR
    hiss = lp(hp(rng.standard_normal(n), 900), 7000) * .3
    body = lp(rng.standard_normal(n), 900) * .25
    drops = np.zeros(n)
    for _ in range(int(55 * dur)):
        i = rng.integers(0, n - 2000)
        L = rng.integers(200, 900)
        f = rng.uniform(1800, 5200)
        tt = np.arange(L) / SR
        drops[i:i + L] += np.sin(2 * np.pi * f * tt) * np.exp(-tt / .004) * rng.uniform(.05, .25)
    x = hiss + body + hp(drops, 1500)
    x *= 1 + .12 * np.sin(2 * np.pi * t / 3.1)
    k = int(SR * fade); m = int(SR * dur)
    w = np.linspace(0, 1, k)
    head = x[:k] * w + x[m:m + k] * (1 - w)
    out = np.concatenate([head, x[k:m]])
    out = out / np.max(np.abs(out)) * .6
    return out

if __name__ == "__main__":
    OUTD = os.environ.get("AUDIO_OUT") or os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "..", "public", "assets", "audio")
    os.makedirs(OUTD, exist_ok=True)
    for name, fn in (("sfx_plant", sfx_plant), ("sfx_refill", sfx_refill), ("sfx_rain", sfx_rain)):
        x = fn()
        wav = os.path.join(OUTD, name + ".wav")
        wavfile.write(wav, SR, (np.clip(x, -1, 1) * 32767).astype(np.int16))
        os.system(f"ffmpeg -hide_banner -loglevel error -y -i {wav} -codec:a libmp3lame -b:a 128k {os.path.join(OUTD, name + '.mp3')} && rm {wav}")
        print(name, f"{len(x) / SR:.2f}s")
