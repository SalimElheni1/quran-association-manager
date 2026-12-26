"""Chooses the best take of every sentence and prepares it for the film: python pick.py
Writes voice/clips/<id>.wav (48 kHz, trimmed, even loudness) and voice/index.json: the length of
each clip and the moment each word of its caption is said. A take chosen by ear wins when it is in
voice/choice.json: {"<id>": <take>}."""
import json
import os
import librosa
import numpy as np
import pyloudnorm
import soundfile as sf
from rapidfuzz.distance import Levenshtein
from scipy.signal import butter, sosfiltfilt

import arabic
from paths import LINES, TAKES, VOICE

SR, LUFS = 48000, -18.0


def read(name, default=None):
    file = os.path.join(VOICE, name)
    return json.load(open(file, encoding='utf8')) if default is None or os.path.exists(file) else default


def edges(x, sr):
    """The first and the last moment (s) when something is said."""
    hop, n = int(sr * 0.005), int(sr * 0.02)
    e = np.sqrt(np.convolve(x ** 2, np.ones(n) / n, 'same')[::hop] + 1e-12)
    loud = np.nonzero(e > max(10 ** (-46 / 20), e.max() * 10 ** (-38 / 20)))[0]
    return loud[0] * hop / sr, loud[-1] * hop / sr


def clock(caption, words, offset, length):
    """When each word of the caption starts (ms in the trimmed clip), from the words that were heard."""
    want = [arabic.letters(w) for w in caption.split()]
    got = [(arabic.letters(w), s - offset) for w, s, _ in words]
    n, m = len(want), len(got)
    cost = lambda a, b: 1.6 * Levenshtein.normalized_distance(a, b) if a and b else 2
    d = np.zeros((n + 1, m + 1))
    d[:, 0], d[0] = np.arange(n + 1), np.arange(m + 1)
    for i in range(1, n + 1):
        for j in range(1, m + 1):
            d[i, j] = min(d[i - 1, j] + 1, d[i, j - 1] + 1, d[i - 1, j - 1] + cost(want[i - 1], got[j - 1][0]))
    at, i, j = [None] * n, n, m
    while i and j:
        c = cost(want[i - 1], got[j - 1][0])
        if abs(d[i, j] - d[i - 1, j - 1] - c) < 1e-9:
            if c < 0.9:
                at[i - 1] = got[j - 1][1]
            i, j = i - 1, j - 1
        elif d[i, j] == d[i - 1, j] + 1:
            i -= 1
        else:
            j -= 1
    # The words that were not recognised take their share of the time between the others.
    if at[0] is None:
        at[0] = 0
    size = np.cumsum([0] + [max(1, len(w)) for w in want])
    have = [k for k in range(n) if at[k] is not None]
    for k in range(n):
        if at[k] is None:
            a = max(h for h in have if h < k)
            later = [h for h in have if h > k]
            b, end = (later[0], at[later[0]]) if later else (n, length)
            at[k] = at[a] + (end - at[a]) * (size[k] - size[a]) / (size[b] - size[a])
    return [{'at': int(max(0, min(length, a)))} for a in at]


def pauses(y, words, caption):
    """Where the narrator can wait for the picture: the middle of the silence after a comma or a stop."""
    hop = SR // 200  # 5 ms
    e = np.sqrt(np.convolve(y ** 2, np.ones(2 * hop) / (2 * hop), 'same')[::hop])
    quiet = e < e.max() * 10 ** (-32 / 20)
    for k, word in enumerate(caption.split()[:-1]):
        if word.rstrip('»')[-1:] not in tuple(arabic.STOPS):
            continue
        a, b = max(words[k]['at'] + 80, words[k + 1]['at'] - 700) // 5, (words[k + 1]['at'] + 250) // 5
        best, run = (0, 0), 0
        for i in range(a, min(b, len(quiet))):
            run = run + 1 if quiet[i] else 0
            best = max(best, (run, i))
        if best[0] >= 8:
            words[k + 1]['pause'] = (best[1] - best[0] // 2) * 5
            # The recogniser counts a part of the silence with the next word, which really starts here.
            after = words[k + 2]['at'] - 60 if k + 2 < len(words) else len(quiet) * 5
            words[k + 1]['at'] = max(words[k + 1]['pause'], min(best[1] * 5, after))
    return words


def prepare(x, sr):
    a, b = edges(x, sr)
    a, b = max(0, a - 0.05), min(len(x) / sr, b + 0.14)
    y = librosa.resample(x[int(a * sr):int(b * sr)].astype('float64'), orig_sr=sr, target_sr=SR)
    y = sosfiltfilt(butter(2, 65, 'highpass', fs=SR, output='sos'), y)
    long = np.tile(y, int(np.ceil(SR * 3 / len(y)))) if len(y) < SR * 3 else y
    y = y * 10 ** ((LUFS - pyloudnorm.Meter(SR).integrated_loudness(long)) / 20)
    fade_in, fade_out = int(SR * 0.012), int(SR * 0.09)
    y[:fade_in] *= np.linspace(0, 1, fade_in)
    y[-fade_out:] *= np.linspace(1, 0, fade_out) ** 1.5
    return y, a


letters, heard, chosen = read('letters.json'), read('heard.json'), read('choice.json', {})
os.makedirs(os.path.join(VOICE, 'clips'), exist_ok=True)
index = {}
for line in json.load(open(LINES, encoding='utf8')):
    i = line['id']
    # Only what was heard after the take was last recorded counts.
    takes = [n for n, h in heard.items() if n.rsplit('-', 1)[0] == i and h['mtime'] == os.path.getmtime(os.path.join(TAKES, n))]
    if not takes:
        raise SystemExit(f'No take was heard for {i}')
    score = lambda n: (heard[n]['wrong'] + letters[n]['wrong']) * 100 - 4 * heard[n]['natural']
    name = f'{i}-{chosen[i]}.wav' if i in chosen else min(takes, key=score)
    y, start = prepare(*sf.read(os.path.join(TAKES, name)))
    sf.write(os.path.join(VOICE, 'clips', f'{i}.wav'), y, SR, subtype='FLOAT')
    ms = round(len(y) / SR * 1000)
    words = pauses(y, clock(line['text'], heard[name]['words'], start * 1000, ms), line['text'])
    index[i] = dict(file=f'voice/clips/{i}.wav', ms=ms, words=words, take=name)
json.dump(index, open(os.path.join(VOICE, 'index.json'), 'w', encoding='utf8'), ensure_ascii=False, indent=1)
print(f"{len(index)} sentences, {sum(v['ms'] for v in index.values()) / 60000:.1f} min of voice")
