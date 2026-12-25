# The guide film (Arabic)

Makes the two finished videos of the app, an introduction followed by a step-by-step guide:

- **without voice**: the explanations are written on screen;
- **with voice**: the same film with a spoken narration in فصحى, at the pace of the voice. When
  the picture is not ready for the next words, the narrator waits at a comma.

Both come from one filming of the real app. `shoot.js` takes a picture of every state of the
windows, at double size, with the path of the pointer, the clicks and the typing. `edit.js` gives
these pictures their time, once for each version. `render.js` draws the frames.

`npm run docs:guide` (see the main README) is something else: a raw recording of a longer tour.

## The files

| File         | What it does                                                                          |
| ------------ | ------------------------------------------------------------------------------------- |
| `script.js`  | The words: `text` is the caption, `say` the same sentence with its vowels, to be read |
| `order.js`   | The order of the cards, chapters and steps                                            |
| `seed.js`    | Makes a branch with three months of fictional data, through the app itself            |
| `shoot.js`   | Films the steps, in five parts (`a` to `e`) that can run at the same time             |
| `cards.js`   | Draws the title and chapter cards, and the captions                                   |
| `edit.js`    | Makes the timeline of a version                                                       |
| `render.js`  | Draws and encodes the video                                                           |
| `voice/*.py` | Say the narration, check it and mix the soundtrack                                    |

Everything they make goes to `guide-output/film/` (set `QBM_FILM_DIR` to change it).

## The version without voice

Needs ffmpeg with libx264 and, on Linux without a screen, `xvfb-run`.

```bash
npm run build
npm install --prefix scripts/guide-film
cd scripts/guide-film
node seed.js                                      # xvfb-run -a node seed.js
for part in a b c d e; do node shoot.js $part; done
node cards.js
node edit.js silent
CRF=21 node render.js silent all guide-silent.mp4 # about 5 minutes on 4 cores
```

After a change of words only, start again from `cards.js`. After a change of a screen, film the
part that shows it again.

## The version with voice

Python 3.12 with `pip install -r voice/requirements.txt`, and three models in
`guide-output/film/voice/models/`:

- `supertonic/`: [Supertonic 3](https://huggingface.co/Supertone/supertonic-3), which says the
  narration (voice M2);
- `whisper/`: [faster-whisper large-v3-turbo](https://huggingface.co/mobiuslabsgmbh/faster-whisper-large-v3-turbo),
  which finds when each word is said;
- `pcd/`: [an Arabic FastConformer](https://huggingface.co/OpenVoiceOS-Model-Exports/stt_ar_fastconformer_hybrid_large_pcd_v1.0_onnx),
  which compares every take with the script.

```bash
node voice/lines.js                # the sentences to say
python voice/make.py 1,2,3 4       # three takes of each, four at a time
python voice/letters.py            # the wrong letters of each take
python voice/hear.py               # the time of each word
python voice/pick.py               # the best takes, cleaned
node edit.js voice
python voice/mix.py                # the soundtrack
CRF=21 node render.js voice all guide-voice.mp4
python voice/check-film.py guide-voice.mp4
```

When a word is said wrong in every take, give the narrator another spelling of it in `EASIER`
(`voice/arabic.py`), then record new takes of its sentences: `python voice/make.py 4,5,6 3 fees-pay`.
To choose a take by ear, write it in `voice/choice.json`: `{"fees-pay": 5}`.

The licence of Supertonic 3 (OpenRAIL-M) asks to say clearly that the voice is made by a machine:
the last card of this version does. Listen to the film before publishing it: the checks compare
letters, not vowels.
