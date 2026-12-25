"""Says the lines: python make.py <takes, e.g. 1,2,3> <how many at a time> [id,id...]
Writes voice/takes/<id>-<take>.wav, with a .txt that tells which text the take says."""
import json
import os
import sys
import time
from multiprocessing import get_context

import arabic
from paths import LINES, TAKES


def work(job):
    n, of, takes, ids = job
    import soundfile as sf
    from narrator import Narrator
    lines = [l for l in json.load(open(LINES, encoding='utf8')) if not ids or l['id'] in ids]
    jobs = sorted(((l, k) for l in lines for k in takes), key=lambda j: -len(j[0]['say']))[n::of]
    narrator, t0, said = Narrator(), time.time(), 0
    for l, k in jobs:
        name = os.path.join(TAKES, f"{l['id']}-{k}.wav")
        text, note = arabic.spoken(l['say']), name[:-4] + '.txt'
        if os.path.exists(name) and os.path.exists(note) and open(note, encoding='utf8').read() == text:
            continue
        x = narrator.say(text, seed=1000 + k * 17)
        sf.write(name, x, narrator.sr)
        open(note, 'w', encoding='utf8').write(text)
        said += len(x) / narrator.sr
    return f'worker {n}: {said:.0f} s of voice in {time.time() - t0:.0f} s'


if __name__ == '__main__':
    takes, workers = [int(k) for k in sys.argv[1].split(',')], int(sys.argv[2])
    ids = set(sys.argv[3].split(',')) if len(sys.argv) > 3 else None
    os.makedirs(TAKES, exist_ok=True)
    with get_context('spawn').Pool(workers) as pool:
        for line in pool.imap_unordered(work, [(n, workers, takes, ids) for n in range(workers)]):
            print(line, flush=True)
