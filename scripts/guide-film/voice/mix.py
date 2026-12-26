"""Lays the clips on the film's clock: python mix.py
Reads timeline-voice.json (made by `node edit.js voice`), writes audio-voice.wav at -17 LUFS."""
import json
import os
import numpy as np
import pyloudnorm
import soundfile as sf
from scipy.ndimage import minimum_filter1d, uniform_filter1d
from scipy.signal import resample_poly

from paths import WORK

SR, LUFS, TOP, HOLD = 48000, -17, 10 ** (-1.6 / 20), 1921
timeline = json.load(open(os.path.join(WORK, 'timeline-voice.json'), encoding='utf8'))
out, last = np.zeros(int(timeline['duration'] / 1000 * SR) + SR // 10), 0
for clip in timeline['audio']:
    x, _ = sf.read(os.path.join(WORK, clip['file']))
    x = x[int(clip['from'] / 1000 * SR):int(clip['to'] / 1000 * SR)]
    at = int(clip['t'] / 1000 * SR)
    if at < last:
        raise SystemExit(f"{clip['file']} starts before the end of the one before")
    out[at:at + len(x)] += x
    last = at + len(x)
meter, dry, gain = pyloudnorm.Meter(SR), out, 1
for _ in range(4):  # the ceiling takes a little loudness away, so it is given back
    gain *= 10 ** ((LUFS - meter.integrated_loudness(out)) / 20)
    out, peak = dry * gain, np.zeros(len(dry))
    for i in range(0, len(out), SR * 20):  # the peaks, looked for between the samples too
        before = min(i, 200)
        up = np.abs(resample_poly(out[i - before:i + SR * 20 + 200], 4, 1))
        top = up[:len(up) // 4 * 4].reshape(-1, 4).max(axis=1)
        n = min(SR * 20, len(out) - i)
        peak[i:i + n] = top[before:before + n]
    # The ceiling moves slowly (some 40 ms), never inside one vibration of the voice, or it would sound rough.
    ceiling = minimum_filter1d(np.minimum(1, TOP / np.maximum(peak, 1e-9)), HOLD)
    out = out * np.minimum(1, uniform_filter1d(ceiling, HOLD // 2 + 1))
sf.write(os.path.join(WORK, 'audio-voice.wav'), np.stack([out, out], 1), SR, subtype='PCM_16')
print(f"{len(timeline['audio'])} clips, {len(out) / SR:.1f} s, {meter.integrated_loudness(out):.1f} LUFS")
