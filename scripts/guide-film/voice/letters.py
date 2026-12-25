"""Compares every take with the script, letter by letter: python letters.py
Writes voice/letters.json. Quick: a second or less for each take."""
import glob
import json
import os
import time
import jiwer
import librosa
import numpy as np
import onnx_asr
import soundfile as sf

import arabic
from paths import LINES, MODELS, TAKES, VOICE

store = os.path.join(VOICE, 'letters.json')
lines = {l['id']: l for l in json.load(open(LINES, encoding='utf8'))}
known = json.load(open(store, encoding='utf8')) if os.path.exists(store) else {}
model = onnx_asr.load_model('nemo-conformer-ctc', os.path.join(MODELS, 'pcd'), providers=['CPUExecutionProvider'])
t0, n, quiet = time.time(), 0, np.zeros(3200, 'float32')
for f in sorted(glob.glob(os.path.join(TAKES, '*.wav'))):
    name = os.path.basename(f)
    if known.get(name, {}).get('mtime') == os.path.getmtime(f):
        continue
    x, sr = sf.read(f)
    y = librosa.resample(x.astype('float32'), orig_sr=sr, target_sr=16000)
    text = model.recognize(np.concatenate([quiet, y, quiet]), sample_rate=16000)
    want = arabic.letters(lines[name.rsplit('-', 1)[0]]['say'])
    known[name] = dict(mtime=os.path.getmtime(f), text=text, wrong=round(jiwer.cer(want, arabic.letters(text) or '-'), 3))
    n += 1
json.dump(known, open(store, 'w', encoding='utf8'), ensure_ascii=False, indent=1)
best = {}
for name, v in known.items():
    i = name.rsplit('-', 1)[0]
    best[i] = min(best.get(i, (9, '', '')), (v['wrong'], name, v['text']))
print(f"{n} takes in {time.time() - t0:.0f} s; {sum(b[0] == 0 for b in best.values())} of {len(lines)} sentences have a take without a wrong letter")
for wrong, name, text in sorted(best.values(), reverse=True)[:15]:
    if wrong:
        print(f'  {wrong * 100:4.1f} %  {name}  {text}')
