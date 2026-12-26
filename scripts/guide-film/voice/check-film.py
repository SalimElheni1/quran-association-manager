"""Listens to the finished film: python check-film.py <film.mp4>
Cuts its sound by the timeline, one piece for each scene, and compares it with the script."""
import json
import os
import subprocess
import sys
import jiwer
import numpy as np
import onnx_asr

import arabic
from paths import LINES, MODELS, WORK

SR = 16000
timeline = json.load(open(os.path.join(WORK, 'timeline-voice.json'), encoding='utf8'))
lines = {l['id']: l for l in json.load(open(LINES, encoding='utf8'))}
raw = subprocess.run(['ffmpeg', '-v', 'error', '-i', sys.argv[1], '-vn', '-af', 'pan=mono|c0=FL', '-ar', str(SR), '-f', 'f32le', '-'], capture_output=True, check=True).stdout
x = np.frombuffer(raw, 'float32')
print(f"sound {len(x) / SR:.2f} s, timeline {timeline['duration'] / 1000:.2f} s, highest sample {np.abs(x).max():.2f}")
model = onnx_asr.load_model('nemo-conformer-ctc', os.path.join(MODELS, 'pcd'), providers=['CPUExecutionProvider'])
rows = []
for scene in timeline['scenes']:
    y = x[int(scene['start'] / 1000 * SR):int(scene['end'] / 1000 * SR)]
    text = model.recognize(y, sample_rate=SR)
    rows.append((jiwer.cer(arabic.letters(lines[scene['id']]['say']), arabic.letters(text) or '-'), scene['id'], text))
print(f'{len(rows)} scenes; wrong letters: {100 * np.mean([r[0] for r in rows]):.1f} %')
for wrong, i, text in sorted(rows, reverse=True)[:12]:
    print(f'  {wrong * 100:4.1f} %  {i}  {text}')
