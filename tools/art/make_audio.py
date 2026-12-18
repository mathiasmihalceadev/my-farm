"""My Farm - style test: sound effects and a short theme, synthesized from scratch."""
import numpy as np
from scipy.io import wavfile
from scipy.signal import butter, sosfilt, lfilter

SR = 44100
rng = np.random.default_rng(42)

def t_axis(dur):
    return np.arange(int(SR * dur)) / SR

def env_exp(dur, decay, attack=0.002):
    t = t_axis(dur)
    e = np.exp(-t / decay)
    a = np.clip(t / attack, 0, 1) if attack > 0 else 1
    return e * a

def bp(x, lo, hi, order=2):
    return sosfilt(butter(order, [lo, hi], btype="band", fs=SR, output="sos"), x)

def lp(x, f, order=2):
    return sosfilt(butter(order, f, btype="low", fs=SR, output="sos"), x)

def hp(x, f, order=2):
    return sosfilt(butter(order, f, btype="high", fs=SR, output="sos"), x)

def noise(dur):
    return rng.standard_normal(int(SR * dur))

def pad_to(x, dur):
    n = int(SR * dur)
    out = np.zeros(n)
    out[:min(n, len(x))] = x[:n]
    return out

def reverb(x, mix=0.22, size=1.0):
    out = np.zeros(len(x))
    for d, g in ((1557, .80), (1617, .79), (1491, .81), (1422, .78), (1277, .77)):
        d = int(d * size)
        a = np.zeros(d + 1); a[0] = 1; a[d] = -g
        out += lfilter([1], a, x)
    out /= 5
    for d, g in ((225, .5), (556, .5), (441, .5)):
        b = np.zeros(d + 1); b[0] = -g; b[d] = 1
        a = np.zeros(d + 1); a[0] = 1; a[d] = -g
        out = lfilter(b, a, out)
    return (1 - mix) * x + mix * out

def finish(x, peak=0.85):
    x = x - np.mean(x)
    x = x / (np.max(np.abs(x)) + 1e-9) * peak
    fade = min(len(x) // 10, int(0.03 * SR))
    x[-fade:] *= np.linspace(1, 0, fade)
    return x

def save(name, x):
    wavfile.write(f"out/{name}.wav", SR, (np.clip(x, -1, 1) * 32767).astype(np.int16))

# ---------------------------------------------------------------- SFX
def sfx_axe():
    dur = 0.45
    t = t_axis(dur)
    thunk_f = 180 * np.exp(-t / 0.05) + 95
    thunk = np.sin(2 * np.pi * np.cumsum(thunk_f) / SR) * env_exp(dur, 0.07)
    crack = bp(noise(dur), 350, 1500) * env_exp(dur, 0.03)
    wood = np.sin(2 * np.pi * 640 * t) * env_exp(dur, 0.05) * .35
    click = hp(noise(dur), 3000) * env_exp(dur, 0.004)
    x = thunk * 1.2 + crack * .5 + wood + click * .12
    return finish(reverb(x, .12, .6))

def sfx_pickaxe():
    dur = 0.8
    t = t_axis(dur)
    ping = sum(a * np.sin(2 * np.pi * f * t) * env_exp(dur, d)
               for f, a, d in ((1240, 1, .22), (2710, .55, .12), (3930, .35, .08), (5370, .2, .05)))
    crunch = bp(noise(dur), 900, 4500) * env_exp(dur, 0.03)
    thud = np.sin(2 * np.pi * 120 * t) * env_exp(dur, 0.04)
    x = ping * .5 + crunch * .7 + thud * .6
    return finish(reverb(x, .18, .7))

def sfx_water():
    dur = 1.4
    t = t_axis(dur)
    flow = lp(hp(noise(dur), 400), 3200)
    wobble = 0.6 + 0.4 * np.interp(t, np.linspace(0, dur, 30), rng.uniform(0, 1, 30))
    shape = np.clip(t / 0.08, 0, 1) * np.clip((dur - t) / 0.35, 0, 1)
    x = flow * wobble * shape * .35
    for _ in range(38):  # little bubbles / drips
        st = rng.uniform(0.02, dur - 0.1)
        f0 = rng.uniform(500, 1300)
        bd = 0.03
        bt = t_axis(bd)
        b = np.sin(2 * np.pi * np.cumsum(f0 * (1 + 1.8 * bt / bd)) / SR) * np.exp(-bt / 0.012)
        i = int(st * SR)
        x[i:i + len(b)] += b * rng.uniform(.15, .4)
    return finish(reverb(x, .15, .6), .7)

def sfx_steps():
    dur = 1.3
    x = np.zeros(int(SR * dur))
    for k, st in enumerate((0.05, 0.36, 0.67, 0.98)):
        sd = 0.12
        crin = bp(noise(sd), 900 + 200 * (k % 2), 3800) * env_exp(sd, 0.035, 0.006)
        sparkle = (rng.random(len(crin)) < 0.03) * rng.standard_normal(len(crin))
        crin = crin + hp(sparkle, 2500) * env_exp(sd, 0.03) * .8
        thump = lp(noise(sd), 260) * env_exp(sd, 0.02) * 1.5
        i = int(st * SR)
        x[i:i + len(crin)] += (crin + thump) * (0.9 if k % 2 else 1.0)
    return finish(x, .6)

def sfx_coins():
    dur = 0.9
    x = np.zeros(int(SR * dur))
    for st, f in ((0.0, 1318.5), (0.075, 1760.0)):
        nd = dur - st
        tt = t_axis(nd)
        bell = sum(a * np.sin(2 * np.pi * f * m * tt) * env_exp(nd, d, 0.001)
                   for m, a, d in ((1, 1, .28), (2.76, .35, .12), (5.4, .15, .06), (2, .25, .2)))
        i = int(st * SR)
        m = min(len(x) - i, len(bell))
        x[i:i + m] += bell[:m]
    x += hp(noise(dur), 6000) * env_exp(dur, 0.01) * .2
    return finish(reverb(x, .2, .5), .7)

def sfx_click():
    dur = 0.08
    t = t_axis(dur)
    f = 1500 * np.exp(-t / 0.02) + 700
    x = np.sin(2 * np.pi * np.cumsum(f) / SR) * env_exp(dur, 0.012, 0.001)
    return finish(x, .5)

def sfx_harvest():
    dur = 0.35
    t = t_axis(dur)
    f = 320 + 900 * (1 - np.exp(-t / 0.03))
    pop = np.sin(2 * np.pi * np.cumsum(f) / SR) * env_exp(dur, 0.06, 0.003)
    rustle = bp(noise(dur), 2000, 6000) * env_exp(dur, 0.05) * .25
    return finish(reverb(pop + rustle, .15, .5), .6)

# ---------------------------------------------------------------- music
BPM = 96
BEAT = 60 / BPM

def mtof(m):
    return 440 * 2 ** ((m - 69) / 12)

def pluck(freq, dur, bright=1.0):
    t = t_axis(dur)
    x = np.zeros_like(t)
    for k in range(1, 10):
        if freq * k > SR / 2.2: break
        amp = (1 / k ** 1.6) * (bright if k > 2 else 1)
        decay = 1.1 / (1 + 0.55 * (k - 1)) * (440 / freq) ** 0.3
        x += amp * np.sin(2 * np.pi * freq * k * t + rng.uniform(0, 6.28)) * np.exp(-t / decay)
    x *= np.clip(t / 0.003, 0, 1)
    x += lp(noise(dur), freq * 3) * np.exp(-t / 0.01) * .08
    return x

def pad(freqs, dur):
    t = t_axis(dur)
    x = np.zeros_like(t)
    for f in freqs:
        for det in (-0.12, 0.0, 0.12):
            ff = f * 2 ** (det / 12)
            x += np.sin(2 * np.pi * ff * t) + 0.18 * np.sin(4 * np.pi * ff * t)
    att, rel = 0.45, 0.7
    e = np.clip(t / att, 0, 1) * np.clip((dur - t) / rel, 0, 1)
    return x * e / (len(freqs) * 3)

def bass(freq, dur):
    t = t_axis(dur)
    x = np.sin(2 * np.pi * freq * t) + 0.25 * np.sin(4 * np.pi * freq * t)
    return x * np.clip(t / 0.01, 0, 1) * np.exp(-t / 0.9) * np.clip((dur - t) / 0.05, 0, 1)

MELODY = [  # (beat, length in beats, midi)
    (0, 1, 74), (1, .5, 71), (1.5, .5, 74), (2, 1.5, 79), (3.5, .5, 76),
    (4, 1, 74), (5, 1, 71), (6, 1.5, 76), (7.5, .5, 74),
    (8, 1, 72), (9, .5, 76), (9.5, .5, 79), (10, 1, 76), (11, .5, 74), (11.5, .5, 72),
    (12, 1.5, 69), (13.5, .5, 71), (14, .5, 72), (14.5, .5, 71), (15, 1, 69),
    (16, 1, 74), (17, .5, 71), (17.5, .5, 74), (18, 1, 79), (19, .5, 81), (19.5, .5, 79),
    (20, 1, 78), (21, .5, 76), (21.5, .5, 74), (22, 1.5, 76), (23.5, .5, 71),
    (24, 1, 72), (25, 1, 76), (26, 1, 81), (27, .5, 79), (27.5, .5, 76),
    (28, 1, 74), (29, 1, 78), (30, 3, 79),
]
CHORDS = [  # (beat, length, pad notes, bass note)
    (0, 4, (55, 59, 62), 43), (4, 4, (52, 55, 59), 40), (8, 4, (55, 60, 64), 48), (12, 4, (50, 54, 57), 50),
    (16, 4, (55, 59, 62), 43), (20, 4, (52, 55, 59), 40), (24, 4, (57, 60, 64), 45), (28, 2, (50, 54, 57), 50),
    (30, 4, (55, 59, 62), 43),
]

def music():
    total = 34 * BEAT + 2.5
    n = int(SR * total)
    mel, pd, bs, arp, sh = (np.zeros(n) for _ in range(5))
    def put(buf, x, start):
        i = int(start * SR)
        j = min(n, i + len(x))
        buf[i:j] += x[:j - i]
    for b, l, m in MELODY:
        put(mel, pluck(mtof(m), max(1.4, l * BEAT + 0.8)), b * BEAT)
    for b, l, notes, root in CHORDS:
        put(pd, pad([mtof(x) for x in notes], l * BEAT + 0.6), b * BEAT)
        put(bs, bass(mtof(root), 2 * BEAT), b * BEAT)
        if l >= 4:
            put(bs, bass(mtof(root), 2 * BEAT) * .8, (b + 2) * BEAT)
        tones = [notes[0] + 12, notes[1] + 12, notes[2] + 12, notes[1] + 12]
        for k in range(int(l * 2)):
            if b >= 4:
                put(arp, pluck(mtof(tones[k % 4]), 0.9, bright=.5), (b + k * .5) * BEAT)
    for k in range(8, 64):  # soft shaker on off-beats from bar 3
        sd = 0.09
        x = hp(noise(sd), 5000) * env_exp(sd, 0.03, 0.01)
        put(sh, x, (k * .5 + .5) * BEAT if k % 2 == 0 else (k * .5) * BEAT + 0.01)
    mix = mel * .55 + pd * .35 + bs * .45 + arp * .16 + sh * .05
    mix = reverb(mix, .3, 1.3)
    mix = np.tanh(mix / (np.max(np.abs(mix)) + 1e-9) * 1.3)
    t = t_axis(total)
    mix *= np.clip(t / 0.3, 0, 1)
    tail = int(1.8 * SR)
    mix[-tail:] *= np.linspace(1, 0, tail)
    return finish(mix, .8)

if __name__ == "__main__":
    import os
    OUTD = os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "..", "public", "assets", "audio")
    os.makedirs(OUTD, exist_ok=True)
    for name, fn in (("sfx_axe", sfx_axe), ("sfx_pickaxe", sfx_pickaxe), ("sfx_water", sfx_water),
                     ("sfx_steps_grass", sfx_steps), ("sfx_coins", sfx_coins), ("sfx_click", sfx_click),
                     ("sfx_harvest", sfx_harvest), ("music_farm", music)):
        wav = os.path.join(OUTD, name + ".wav")
        wavfile.write(wav, SR, (np.clip(fn(), -1, 1) * 32767).astype(np.int16))
        os.system(f"ffmpeg -hide_banner -loglevel error -y -i {wav} -codec:a libmp3lame -b:a 160k {os.path.join(OUTD, name + '.mp3')} && rm {wav}")
        print("saved", name)
