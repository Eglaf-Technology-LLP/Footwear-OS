"""Speaks every line of the films (Kokoro, Apache 2.0). python voice.py <films.json> <out folder> <model folder>"""
import json, os, sys, hashlib
import numpy as np, soundfile as sf
from kokoro_onnx import Kokoro
films, out, model = json.load(open(sys.argv[1])), sys.argv[2], sys.argv[3]
os.makedirs(out, exist_ok=True); k = None
for f in films:
    for i, s in enumerate(f['s']):
        p = f"{out}/{hashlib.md5((f['voice'] + s['v']).encode()).hexdigest()}.wav"; s['wav'] = p
        if not os.path.exists(p):
            k = k or Kokoro(f'{model}/kokoro.onnx', f'{model}/voices.bin')
            a, sr = k.create(s['v'], voice=f['voice'], speed=1.04, lang='hi')
            on = np.where(np.abs(a) > 0.012)[0]; a = a[max(0, on[0] - 600): on[-1] + 2400]
            sf.write(p, a / np.abs(a).max() * 0.85, sr)
        s['len'] = sf.info(p).duration
json.dump(films, open(sys.argv[1], 'w'), ensure_ascii=False)
print(sum(len(f['s']) for f in films), 'lines')
