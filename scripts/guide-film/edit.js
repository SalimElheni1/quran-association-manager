/**
 * Gives the film its time: `node edit.js silent|voice` writes timeline-<version>.json.
 * In the silent version a step lasts as long as its caption takes to read; with the voice, as long
 * as its narration. What happens on screen follows the words (the `at` marks of the scenario).
 */
const fs = require('fs');
const { order } = require('./order');
const { work } = require('./paths');

const VERSION = process.argv[2];
if (!['silent', 'voice'].includes(VERSION)) throw new Error('Usage: node edit.js silent|voice');
const VOICE = VERSION === 'voice';

const film = {};
for (const part of ['a', 'b', 'c', 'd', 'e']) {
  const file = work('film', part, 'film.json');
  for (const s of JSON.parse(fs.readFileSync(file, 'utf8')).steps)
    film[s.id] = { ...s, dir: `film/${part}/shots` };
}
const cards = JSON.parse(fs.readFileSync(work('cards', 'index.json'), 'utf8'));
const speech = VOICE ? JSON.parse(fs.readFileSync(work('voice', 'index.json'), 'utf8')) : {};

const SCREEN = { w: 1366, h: 768 };
const readingMs = (text) => Math.max(3000, 1500 + 70 * text.length);

/** Tells when each word of the caption is said (or read), in ms from the start of the words. */
function wordClock(entry, length) {
  const spoken = speech[entry.id];
  if (!spoken || !spoken.words || !spoken.words.length)
    return (words) => (entry.text.indexOf(words) / entry.text.length) * length;
  const count = (s) => s.split(/\s+/).filter(Boolean).length;
  const total = count(entry.text);
  return (words) => {
    // Same words in the same order on both sides, so the n-th word of one is the n-th of the other;
    // where a number is said in several words, the share of the sentence keeps it close.
    const before = count(entry.text.slice(0, entry.text.indexOf(words)));
    const n =
      spoken.words.length === total ? before : Math.round((before / total) * spoken.words.length);
    return spoken.words[Math.min(n, spoken.words.length - 1)].at;
  };
}

const LEAD = VOICE ? 380 : 0; // the picture first, then the voice
const TAIL = VOICE ? 520 : 450;
const PRE = VOICE ? 160 : 220; // an action starts just before its words

const out = { version: VERSION, scenes: [], audio: [] };
let clock = 0;
let camera = { x: SCREEN.w / 2, y: SCREEN.h / 2, z: 1 };
let pointer = { x: SCREEN.w * 0.52, y: SCREEN.h * 0.72 };

/** Puts a narration on the clock, in pieces where the narrator waits for the picture. */
function say(spoken, t, holds) {
  let from = 0;
  let waited = 0;
  for (const h of holds) {
    out.audio.push({ t: t + from + waited, file: spoken.file, from, to: h.at });
    from = h.at;
    waited += h.ms;
  }
  out.audio.push({ t: t + from + waited, file: spoken.file, from, to: spoken.ms });
}

function playCard(entry) {
  const spoken = speech[entry.id];
  const words = VOICE ? spoken.ms : entry.text ? readingMs(entry.text) : 0;
  const start = clock;
  const lead = VOICE ? (entry.kind === 'chapter' ? 520 : 450) : 0;
  const least = entry.kind === 'chapter' ? 2700 : entry.id === 'intro-hello' ? 4200 : 3200;
  const at = entry.text ? wordClock(entry, words) : null;
  const pictures = ((VOICE && cards.cards[`${entry.card}-voice`]) || cards.cards[entry.card]).map(
    (state, k) => ({
      t: k === 0 ? start : start + lead + Math.max(0, at(state.at) - PRE),
      img: `cards/${state.img}`,
      fade: k === 0 ? 0 : 420,
    }),
  );
  if (VOICE) say(spoken, start + lead, []);
  const end = Math.max(
    start + least,
    start + lead + words + (entry.kind === 'chapter' ? 420 : 650),
    pictures.at(-1).t + 1500,
  );
  clock = end;
  return { id: entry.id, kind: 'card', start, end, pictures };
}

/** Lays the events of a filmed step on the clock, `speed` times faster than natural. */
function play(entry, step, speed) {
  const start = clock;
  const spoken = speech[entry.id];
  const words = VOICE ? spoken.ms : readingMs(entry.text);
  const when = wordClock(entry, words);
  // When the picture is not ready for the next words, the narrator waits at a comma or a stop.
  const pauses = VOICE ? spoken.words.filter((w) => w.pause).map((w) => w.pause) : [];
  const holds = [];
  const waited = (word) => holds.reduce((sum, h) => sum + (h.at <= word ? h.ms : 0), 0);
  let tied = 0; // the last word that something on screen went with
  let late = 0; // how long after its words something came, at most
  const scene = {
    id: entry.id,
    kind: 'screen',
    start,
    pictures: [],
    camera: [],
    pointer: [],
    clicks: [],
    rings: [],
    cam0: { ...camera },
    hand0: { ...pointer },
  };
  let t = start;
  let cam = { ...camera };
  let camFreeAt = start;
  let hand = { ...pointer };
  let ring = null;
  let clicked = false;
  const f = (ms) => ms / speed;
  const endRing = (at) => {
    if (ring) ring.end = Math.max(at, ring.start + 300);
    ring = null;
  };
  for (const e of step.events) {
    if (e.t === 'shot') {
      scene.pictures.push({ t, img: `${step.dir}/${e.img}`, fade: Math.round(f(e.ms)) });
      if (t > start) t += f(e.ms) + (clicked ? f(430) : 0);
      clicked = false;
    } else if (e.t === 'frames') {
      e.imgs.forEach((img, i) =>
        scene.pictures.push({ t: t + f(i * e.ms), img: `${step.dir}/${img}`, fade: 0 }),
      );
      t += f(e.imgs.length * e.ms) + f(260);
      clicked = false;
    } else if (e.t === 'wait') {
      t += f(e.ms);
    } else if (e.t === 'at') {
      const word = when(entry.text.slice(Math.round(e.share * entry.text.length)));
      const lag = t - (start + LEAD + word + waited(word) - PRE);
      const pause = pauses.filter((p) => p > tied && p <= word).at(-1);
      if (lag > 250 && pause) holds.push({ at: pause, ms: lag });
      else late = Math.max(late, lag);
      t = Math.max(t, start + LEAD + word + waited(word) - PRE);
      tied = word;
    } else if (e.t === 'move') {
      const far = Math.hypot(e.x - hand.x, e.y - hand.y);
      if (far > 2) {
        const ms = f(Math.min(950, 340 + far * 0.8));
        scene.pointer.push({ t0: t, t1: t + ms, from: hand, to: { x: e.x, y: e.y } });
        hand = { x: e.x, y: e.y };
        t += ms + f(90);
      }
    } else if (e.t === 'click') {
      scene.clicks.push({ t, x: hand.x, y: hand.y });
      t += f(120);
      clicked = true;
    } else if (e.t === 'look') {
      const to = clampCamera({ x: e.x, y: e.y, z: e.zoom });
      const far = Math.hypot(to.x - cam.x, to.y - cam.y) + Math.abs(to.z - cam.z) * 600;
      if (far > 12) {
        const from = Math.max(t, camFreeAt);
        const ms = f(e.ms);
        scene.camera.push({ t0: from, t1: from + ms, from: cam, to });
        camFreeAt = from + ms;
        cam = to;
        t = e.wait ? from + ms : Math.max(t, from) + f(260);
      }
    } else if (e.t === 'ring') {
      if (e.off) endRing(t);
      else {
        const before = ring;
        endRing(t);
        ring = {
          start: Math.max(t, camFreeAt - f(250)),
          x: e.x,
          y: e.y,
          w: e.w,
          h: e.h,
          from: before && { x: before.x, y: before.y, w: before.w, h: before.h },
        };
        if (before) Object.assign(before, { end: ring.start, morph: true });
        scene.rings.push(ring);
        t = Math.max(t, ring.start) + f(520);
      }
    } else throw new Error(`Unknown event ${e.t}`);
  }
  const done = Math.max(t, camFreeAt) + f(350);
  const least = start + LEAD + words + waited(words) + TAIL;
  scene.end = Math.max(done, least);
  endRing(scene.end);
  const wait = Math.max(0, ...holds.map((h) => h.ms));
  return { scene, over: done - least, after: { cam, hand }, holds, wait, late };
}

function clampCamera({ x, y, z }) {
  const w = SCREEN.w / z / 2;
  const h = SCREEN.h / z / 2;
  return {
    x: Math.min(SCREEN.w - w, Math.max(w, x)),
    y: Math.min(SCREEN.h - h, Math.max(h, y)),
    z,
  };
}

const report = [];
order.forEach((entry) => {
  let scene;
  if (entry.kind !== 'screen') {
    scene = playCard(entry);
    camera = { x: SCREEN.w / 2, y: SCREEN.h / 2, z: 1 };
    pointer = { x: SCREEN.w * 0.52, y: SCREEN.h * 0.72 };
  } else {
    const step = film[entry.id];
    if (!step) throw new Error(`Step ${entry.id} is not filmed`);
    if (step.text !== entry.text) report.push(`${entry.id}: the caption changed after the filming`);
    let speed = 1;
    let r = play(entry, step, speed);
    // When the actions last longer than the words, they go a little faster. Without a voice there
    // is no silence to avoid, and the viewer reads and watches at once: they keep their pace.
    const slow = () => (VOICE ? r.over > 900 || r.wait > 900 || r.late > 900 : r.over > 3200);
    while (slow() && speed < (VOICE ? 1.35 : 1.15)) {
      speed += 0.05;
      r = play(entry, step, speed);
    }
    scene = r.scene;
    camera = r.after.cam;
    pointer = r.after.hand;
    clock = scene.end;
    scene.hidePointer = entry.id.startsWith('intro-');
    if (VOICE) say(speech[entry.id], scene.start + LEAD, r.holds);
    if (VOICE && r.late > 900)
      report.push(`${entry.id}: something comes ${(r.late / 1000).toFixed(1)} s after its words`);
    if (r.over > (VOICE ? 1200 : 3500) || speed > 1.3)
      report.push(
        `${entry.id}: speed ${speed.toFixed(2)}, ${(r.over / 1000).toFixed(1)} s longer than its words`,
      );
  }
  scene.caption = cards.captions[entry.id] ? `cards/${cards.captions[entry.id]}` : null;
  scene.mark =
    entry.kind === 'screen' ? `cards/${cards.marks[entry.mark ? entry.mark.id : 'intro']}` : null;
  out.scenes.push(scene);
});
out.duration = clock;
fs.writeFileSync(work(`timeline-${VERSION}.json`), JSON.stringify(out, null, 1));
const mmss = (ms) =>
  `${Math.floor(ms / 60000)}:${String(Math.round((ms % 60000) / 1000)).padStart(2, '0')}`;
console.log(
  `${VERSION}: ${out.scenes.length} scenes, ${mmss(clock)}; guide starts at ${mmss(out.scenes.find((s) => s.id === 'chapter-start').start)}`,
);
console.log(report.join('\n') || 'every step fits its words');
if (process.argv[3] === 'list')
  out.scenes.forEach((s) =>
    console.log(mmss(s.start).padStart(6), ((s.end - s.start) / 1000).toFixed(1).padStart(6), s.id),
  );
