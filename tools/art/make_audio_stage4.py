"""Stage 4 sounds: place, chest open/close, gate.

Usage: python3 tools/art/make_audio_stage4.py   (writes into public/assets/audio)
"""
import os
import numpy as np
from scipy.io import wavfile
from make_audio import SR, t_axis, env_exp, bp, lp, hp, noise, reverb, finish

def knock(dur, f, decay):
    t = t_axis(dur)
    return np.sin(2 * np.pi * f * t) * env_exp(dur, decay, .001) + bp(noise(dur), 400, 2000) * env_exp(dur, decay * .5) * .6

def creak(dur, f0, f1, rough=40):
    t = t_axis(dur)
    f = np.linspace(f0, f1, len(t))
    x = np.sin(2 * np.pi * np.cumsum(f) / SR)
    x *= .5 + .5 * np.sign(np.sin(2 * np.pi * rough * t))
    return bp(x, 300, 2500) * np.clip(t / .03, 0, 1) * np.clip((dur - t) / .05, 0, 1)

def sfx_place():
    x = knock(.25, 160, .05) + lp(noise(.25), 400) * env_exp(.25, .03) * 1.2
    return finish(reverb(x, .1, .5), .7)

def sfx_chest_open():
    x = np.zeros(int(SR * .55))
    c = creak(.4, 260, 420) * .6
    x[:len(c)] += c
    k = knock(.15, 900, .02) * .5   # latch
    x[:len(k)] += k
    return finish(reverb(x, .12, .5), .6)

def sfx_chest_close():
    x = knock(.3, 120, .07) + bp(noise(.3), 200, 900) * env_exp(.3, .04)
    return finish(reverb(x, .12, .5), .7)

def sfx_gate():
    x = np.zeros(int(SR * .6))
    c = creak(.45, 420, 300, 55) * .5
    x[:len(c)] += c
    k = knock(.12, 700, .02)
    i = int(.45 * SR); x[i:i + len(k)] += k[:len(x) - i] * .7
    return finish(reverb(x, .12, .5), .6)

if __name__ == "__main__":
    OUTD = os.environ.get("AUDIO_OUT") or os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "..", "public", "assets", "audio")
    os.makedirs(OUTD, exist_ok=True)
    for name, fn in (("sfx_place", sfx_place), ("sfx_chest_open", sfx_chest_open), ("sfx_chest_close", sfx_chest_close), ("sfx_gate", sfx_gate)):
        wav = os.path.join(OUTD, name + ".wav")
        wavfile.write(wav, SR, (np.clip(fn(), -1, 1) * 32767).astype(np.int16))
        os.system(f"ffmpeg -hide_banner -loglevel error -y -i {wav} -codec:a libmp3lame -b:a 128k {os.path.join(OUTD, name + '.mp3')} && rm {wav}")
        print(name)
