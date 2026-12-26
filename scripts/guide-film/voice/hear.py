"""Listens to the best takes of each sentence: python hear.py [how many, 2 unless told]
Writes voice/heard.json: what the recogniser understood, when each word is said, and how natural the
take sounds (DNSMOS, 1 to 5). Slow: about five seconds for each take."""
import collections
import json
import os
import sys
import time
import jiwer
import librosa
import numpy as np
import soundfile as sf
from faster_whisper import WhisperModel
from speechmos import dnsmos

import arabic
from paths import LINES, MODELS, TAKES, VOICE

store = os.path.join(VOICE, 'heard.json')
lines = {l['id']: l for l in json.load(open(LINES, encoding='utf8'))}
heard = json.load(open(store, encoding='utf8')) if os.path.exists(store) else {}
takes = collections.defaultdict(list)
for name, v in json.load(open(os.path.join(VOICE, 'letters.json'), encoding='utf8')).items():
    takes[name.rsplit('-', 1)[0]].append((v['wrong'], name))
wanted = [name for t in takes.values() for _, name in sorted(t)[:int(sys.argv[1]) if len(sys.argv) > 1 else 2]]
asr = WhisperModel(os.path.join(MODELS, 'whisper'), device='cpu', compute_type='int8')
t0, n = time.time(), 0
for name in wanted:
    f = os.path.join(TAKES, name)
    if heard.get(name, {}).get('mtime') == os.path.getmtime(f):
        continue
    x, sr = sf.read(f)
    y = librosa.resample(x.astype('float32'), orig_sr=sr, target_sr=16000)
    segments, _ = asr.transcribe(y, language='ar', beam_size=5, word_timestamps=True, condition_on_previous_text=False, temperature=0)
    words = [(w.word.strip(), round(w.start * 1000), round(w.end * 1000)) for s in segments for w in s.words]
    text = ' '.join(w[0] for w in words)
    z = y / max(1.0, float(np.abs(y).max()))
    z = np.tile(z, int(np.ceil(16000 * 9.1 / len(z)))) if len(z) < 16000 * 9.1 else z
    want = arabic.letters(lines[name.rsplit('-', 1)[0]]['say'])
    heard[name] = dict(mtime=os.path.getmtime(f), text=text, wrong=round(jiwer.cer(want, arabic.letters(text) or '-'), 3),
                       natural=round(float(dnsmos.run(z, 16000)['p808_mos']), 2), words=words)
    json.dump(heard, open(store, 'w', encoding='utf8'), ensure_ascii=False, indent=1)
    n += 1
print(f'{n} takes heard in {time.time() - t0:.0f} s')
