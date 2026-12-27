"""Makes the sound of every film: own music (plucked strings, hand drums, bass), small effects, and the voice on top.
python music.py <plan.json> <out folder>. Nothing is sampled from anywhere, so there is no licence to clear."""
import json, sys, os
import numpy as np, soundfile as sf
from scipy.signal import lfilter, butter, resample_poly
SR = 48000
plan, out = json.load(open(sys.argv[1])), sys.argv[2]; os.makedirs(out, exist_ok=True)
def env(n, a, d): t = np.arange(n) / SR; return np.minimum(1, t / a) * np.exp(-t / d)
def pluck(f, dur, rng, bright=.5):
    n, p = int(SR * dur), int(SR / f); b = rng.uniform(-1, 1, p); b = lfilter([bright, 1 - bright], [1], b)
    x = np.zeros(n); x[:p] = b; y = lfilter([1], np.r_[1, np.zeros(p - 1), -.4975, -.4975], x); return y * np.minimum(1, np.arange(n)[::-1] / 2000)
def drum(f0, f1, dur, k=.05): n = int(SR * dur); t = np.arange(n) / SR; f = f1 + (f0 - f1) * np.exp(-t / k); return np.sin(2 * np.pi * np.cumsum(f) / SR) * env(n, .001, dur / 4)
def noise(dur, lo, hi, rng, a=.001, d=.03): n = int(SR * dur); b, c = butter(2, [lo / (SR / 2), hi / (SR / 2)], 'band'); return lfilter(b, c, rng.normal(size=n)) * env(n, a, d)
def add(m, x, t, g=1, pan=0):
    i = int(t * SR); x = x[: max(0, len(m) - i)]
    if i >= 0 and len(x): m[i:i + len(x), 0] += x * g * (1 - max(0, pan)); m[i:i + len(x), 1] += x * g * (1 + min(0, pan))
SCALES = [[0, 2, 4, 7, 9], [0, 3, 5, 7, 10], [0, 2, 5, 7, 9], [0, 1, 4, 5, 7, 8, 11], [0, 2, 4, 6, 7, 9, 11]]
ROOTS = [[0, 0, 5, 7], [0, -2, 5, 0], [0, 5, 7, 5], [0, 0, 1, 0], [0, 2, 0, 7]]
for z, f in enumerate(plan):
    rng = np.random.default_rng(40 + z); total = f['total']; n = int(total * SR); m = np.zeros((n, 2)); beat = 60 / f['beat']; scale = SCALES[z % 5]; root = 146.83 * 2 ** ([0, 2, -2, 3, -3, 1][z % 6] / 12)
    note = lambda k, base=root: base * 2 ** ((scale[k % len(scale)] + 12 * (k // len(scale))) / 12)
    motif = [rng.choice([0, 1, 2, 3, 4, 5, 6, 7], 8) for _ in range(2)]; motif[1][:4] = motif[0][:4]; hits = rng.random(16) < .72; hits[[0, 6, 8]] = True
    last = f['scenes'][-1]['at']; step = beat / 2; i = 0
    while i * step < total - .1:
        t = i * step; bar = i // 8; k = i % 8; full = t > f['scenes'][1]['at'] - .05; close = t >= last
        if hits[i % 16]: add(m, pluck(note(int(motif[bar % 2][k])) * 2, 1.1, rng, .62), t + rng.normal(0, .004), .30, .35 * (-1) ** i)
        if k == 0: add(m, pluck(root * 2 ** (ROOTS[z % 5][bar % 4] / 12), 2.6, rng, .4), t, .34)
        if full:
            r = root / 2 * 2 ** (ROOTS[z % 5][bar % 4] / 12)
            if k in (0, 3, 6): x = np.arange(int(SR * beat * .9)) / SR; add(m, np.tanh(1.6 * np.sin(2 * np.pi * r * x)) * env(len(x), .006, .28), t, .30)
            if k in (0, 5): add(m, drum(150, 52, .5), t, .62)
            if k in (2, 6): add(m, drum(420, 330, .22, .02), t, .26, .2); add(m, noise(.12, 1200, 5200, rng, .001, .035), t, .5 if not close else .3)
            if k in (3, 7) or (bar % 2 and k == 4): add(m, drum(560, 470, .16, .015), t, .16, -.3)
            add(m, noise(.06, 6500, 12000, rng, .001, .014), t, .20 if k % 2 else .11, .25)
        i += 1
    for j, s in enumerate(f['scenes']):
        if j and not s['cut']: x = noise(.6, 500, 5000, rng, .3, .16); add(m, x, max(0, s['at'] - .22), .55)
        for q in s['taps']: add(m, drum(1500, 900, .09, .01), q, .30); add(m, noise(.04, 2500, 9000, rng, .0005, .008), q, .5)
    for h in (0, 2, 4): add(m, pluck(note(h) * 2, 2.6, rng, .7), last + .25 + h * .07, .34)
    d = int(.19 * SR); wet = m.copy()
    for g, e in ((.22, 1), (.11, 2), (.055, 3)): wet[d * e:] += m[:-d * e, ::-1] * g
    m = wet / np.abs(wet).max() * .8; v = np.zeros(n)
    for s in f['scenes']:
        a, sr = sf.read(s['wav']); a = resample_poly(a, SR, sr); b, c = butter(2, 90 / (SR / 2), 'high'); a = lfilter(b, c, a); i = int(s['say'] * SR); a = a[: n - i]; v[i:i + len(a)] += a
    lev = lfilter([1 - .9997], [1, -.9997], np.abs(v)); duck = 1 - .68 * np.clip(lev / .035, 0, 1)
    fade = np.minimum(1, np.arange(n)[::-1] / (SR * .9)); music = m * duck[:, None] * .5
    sf.write(f"{out}/{f['id']}.wav", ((music + v[:, None] * .95) * fade[:, None] / 1.35).astype('float32'), SR); sf.write(f"{out}/{f['id']}-music.wav", (m * fade[:, None] * .7).astype('float32'), SR)
print(len(plan), 'sound tracks')
