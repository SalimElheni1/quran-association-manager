/**
 * Draws the video of a timeline, frame by frame, and encodes it.
 *   node render.js <silent|voice> all <out.mp4>          the whole video, in parallel parts
 *   node render.js <silent|voice> part <f0> <f1> <file>  some frames (used by `all`)
 *   node render.js <silent|voice> still <seconds> <png>  one frame, to look at
 */
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawn } = require('child_process');
const { once } = require('events');
const { createCanvas, loadImage } = require('@napi-rs/canvas');
const { work } = require('./paths');

const W = 1920;
const H = 1080;
const FPS = 30;
const WIN = { x: 40, y: 22, w: 1600, h: 900, r: 16 };
const CAPTION_Y = 923;
const MARK = { x: 1660, y: 34 };
const SCREEN = { w: 1366, h: 768 };
const CUT = 420; // crossfade between a card and the window
const [version, mode, ...rest] = process.argv.slice(2);
const T = JSON.parse(fs.readFileSync(work(`timeline-${version}.json`), 'utf8'));
const FRAMES = Math.ceil((T.duration / 1000) * FPS);

const clamp01 = (v) => Math.min(1, Math.max(0, v));
const easeCubic = (p) => (p < 0.5 ? 4 * p * p * p : 1 - (-2 * p + 2) ** 3 / 2);
const easeOut = (p) => 1 - (1 - p) ** 3;
const mix = (a, b, p) => a + (b - a) * p;

// ------------------------------------------------------------------ pictures
const cache = new Map();
async function picture(file) {
  const known = cache.get(file);
  if (known) {
    cache.delete(file);
    cache.set(file, known);
    return known;
  }
  const img = await loadImage(work(file));
  cache.set(file, img);
  if (cache.size > 26) cache.delete(cache.keys().next().value);
  return img;
}

// ------------------------------------------------------------------ what is on screen at a time
const pictures = T.scenes.flatMap((s, i) =>
  s.pictures.map((p) => ({ ...p, kind: s.kind, scene: i })),
);
const lastAt = (list, key, t) => {
  let lo = 0;
  let hi = list.length - 1;
  let found = -1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    if (list[mid][key] <= t) {
      found = mid;
      lo = mid + 1;
    } else hi = mid - 1;
  }
  return found;
};

function cameraAt(scene, t) {
  const i = lastAt(scene.camera, 't0', t);
  if (i < 0) return scene.cam0;
  const c = scene.camera[i];
  const p = easeCubic(clamp01((t - c.t0) / (c.t1 - c.t0)));
  return { x: mix(c.from.x, c.to.x, p), y: mix(c.from.y, c.to.y, p), z: mix(c.from.z, c.to.z, p) };
}
function pointerAt(scene, t) {
  const i = lastAt(scene.pointer, 't0', t);
  if (i < 0) return scene.hand0;
  const m = scene.pointer[i];
  const p = easeCubic(clamp01((t - m.t0) / (m.t1 - m.t0)));
  const bend =
    Math.sin(Math.PI * p) * Math.min(26, Math.hypot(m.to.x - m.from.x, m.to.y - m.from.y) * 0.05);
  return { x: mix(m.from.x, m.to.x, p), y: mix(m.from.y, m.to.y, p) - bend };
}

// ------------------------------------------------------------------ drawing
const POINTER = [
  [0, 0],
  [0, 17],
  [4, 13.3],
  [6.7, 19.6],
  [9.4, 18.4],
  [6.7, 12.3],
  [12.2, 12.3],
];
function drawPointer(ctx, x, y, size) {
  ctx.save();
  ctx.translate(x, y);
  ctx.scale(size, size);
  ctx.beginPath();
  POINTER.forEach(([a, b], i) => (i ? ctx.lineTo(a, b) : ctx.moveTo(a, b)));
  ctx.closePath();
  ctx.shadowColor = 'rgba(0,0,0,.45)';
  ctx.shadowBlur = 7;
  ctx.shadowOffsetY = 3;
  ctx.fillStyle = '#fff';
  ctx.fill();
  ctx.shadowColor = 'transparent';
  ctx.lineWidth = 1.25;
  ctx.lineJoin = 'round';
  ctx.strokeStyle = '#1b2620';
  ctx.stroke();
  ctx.restore();
}

let base; // the background with the window's shadow
async function prepare() {
  const bg = await picture('cards/bg.png');
  base = createCanvas(W, H);
  const c = base.getContext('2d');
  c.drawImage(bg, 0, 0);
  c.save();
  c.shadowColor = 'rgba(0,0,0,.5)';
  c.shadowBlur = 38;
  c.shadowOffsetY = 12;
  c.fillStyle = '#f9f8f3';
  c.beginPath();
  c.roundRect(WIN.x, WIN.y, WIN.w, WIN.h, WIN.r);
  c.fill();
  c.restore();
}

/** What a frame depends on, so that equal frames are drawn once. */
function stateAt(t) {
  const si = lastAt(T.scenes, 'start', t);
  const scene = T.scenes[si];
  const before = T.scenes[si - 1];
  const pi = lastAt(pictures, 't', t);
  const pic = pictures[pi];
  const prev = pictures[pi - 1];
  const s = { si, pi, t, scene, before, pic, prev, cut: 1, fade: 1 };
  const sameWorld = prev && prev.kind === 'screen' && pic.kind === 'screen';
  if (prev && !sameWorld) s.cut = clamp01((t - pic.t) / (pic.fade || CUT));
  if (sameWorld && pic.fade) s.fade = clamp01((t - pic.t) / pic.fade);
  s.caption = clamp01((t - scene.start) / 240);
  if (scene.kind === 'screen') {
    s.cam = cameraAt(scene, t);
    s.hand = scene.hidePointer ? null : pointerAt(scene, t);
    s.click = scene.clicks.filter((c) => t >= c.t && t < c.t + 520).pop();
    s.clickAge = s.click ? (t - s.click.t) / 520 : 0;
    s.rings = scene.rings
      .filter((r) => t >= r.start && t < r.end + (r.morph ? 0 : 200))
      .map((r) => {
        const p = r.from ? easeCubic(clamp01((t - r.start) / 340)) : 1;
        const alpha = Math.min(
          r.from ? 1 : clamp01((t - r.start) / 240),
          1 - clamp01((t - r.end) / 200),
        );
        const grow = r.from ? 0 : (1 - easeOut(clamp01((t - r.start) / 300))) * 9;
        const from = r.from || r;
        return {
          x: mix(from.x, r.x, p) - grow,
          y: mix(from.y, r.y, p) - grow,
          w: mix(from.w, r.w, p) + 2 * grow,
          h: mix(from.h, r.h, p) + 2 * grow,
          alpha,
        };
      });
  }
  const n = (v) => (v === undefined || v === null ? '-' : Math.round(v * 1000) / 1000);
  s.key = [
    pi,
    si,
    n(s.cut),
    n(s.fade),
    n(s.caption),
    s.cam && [n(s.cam.x), n(s.cam.y), n(s.cam.z)],
    s.hand && [n(s.hand.x), n(s.hand.y)],
    n(s.clickAge),
    s.rings && s.rings.map((r) => [n(r.x), n(r.y), n(r.w), n(r.h), n(r.alpha)]),
  ].join('|');
  return s;
}

async function drawWindow(ctx, s) {
  const { scene, pic, prev, cam } = s;
  ctx.drawImage(base, 0, 0);
  const k = (WIN.w / SCREEN.w) * cam.z;
  const left = cam.x - SCREEN.w / cam.z / 2;
  const top = cam.y - SCREEN.h / cam.z / 2;
  const at = (x, y) => [WIN.x + (x - left) * k, WIN.y + (y - top) * k];
  ctx.save();
  ctx.beginPath();
  ctx.roundRect(WIN.x, WIN.y, WIN.w, WIN.h, WIN.r);
  ctx.clip();
  const put = async (file, alpha) => {
    const img = await picture(file);
    const px = img.width / SCREEN.w;
    ctx.globalAlpha = alpha;
    ctx.drawImage(
      img,
      left * px,
      top * px,
      (SCREEN.w / cam.z) * px,
      (SCREEN.h / cam.z) * px,
      WIN.x,
      WIN.y,
      WIN.w,
      WIN.h,
    );
    ctx.globalAlpha = 1;
  };
  if (s.fade < 1 && prev && prev.kind === 'screen') await put(prev.img, 1);
  await put(pic.img, s.fade);
  for (const r of s.rings) {
    const [x, y] = at(r.x, r.y);
    const w = r.w * k;
    const h = r.h * k;
    ctx.globalAlpha = r.alpha;
    ctx.fillStyle = 'rgba(14,26,20,.26)';
    ctx.beginPath();
    ctx.rect(WIN.x, WIN.y, WIN.w, WIN.h);
    ctx.roundRect(x, y, w, h, 12);
    ctx.fill('evenodd');
    ctx.lineWidth = 9;
    ctx.strokeStyle = 'rgba(226,178,72,.32)';
    ctx.beginPath();
    ctx.roundRect(x, y, w, h, 12);
    ctx.stroke();
    ctx.lineWidth = 4.5;
    ctx.strokeStyle = '#dba53a';
    ctx.stroke();
    ctx.globalAlpha = 1;
  }
  if (s.hand) {
    const [x, y] = at(s.hand.x, s.hand.y);
    if (s.click) {
      const [cx, cy] = at(s.click.x, s.click.y);
      const p = easeOut(s.clickAge);
      ctx.globalAlpha = (1 - s.clickAge) * 0.95;
      ctx.lineWidth = 6 * (1 - p) + 2;
      ctx.strokeStyle = '#dba53a';
      ctx.beginPath();
      ctx.arc(cx, cy, 8 + 40 * p, 0, Math.PI * 2);
      ctx.stroke();
      ctx.globalAlpha = (1 - s.clickAge) * 0.28;
      ctx.fillStyle = '#dba53a';
      ctx.fill();
      ctx.globalAlpha = 1;
    }
    drawPointer(ctx, x, y, s.click && s.clickAge < 0.25 ? 1.75 : 1.95);
  }
  ctx.restore();
  ctx.lineWidth = 1.5;
  ctx.strokeStyle = 'rgba(230,201,135,.5)';
  ctx.beginPath();
  ctx.roundRect(WIN.x - 0.5, WIN.y - 0.5, WIN.w + 1, WIN.h + 1, WIN.r);
  ctx.stroke();
  if (scene.mark) ctx.drawImage(await picture(scene.mark), MARK.x, MARK.y);
}

async function drawWorld(ctx, s) {
  if (s.pic.kind === 'screen') await drawWindow(ctx, s);
  else ctx.drawImage(await picture(s.pic.img), 0, 0);
}

const second = createCanvas(W, H);
async function drawFrame(ctx, t) {
  const s = stateAt(t);
  if (s.cut < 1) {
    await drawWorld(ctx, stateAt(s.pic.t - 0.5));
    const c2 = second.getContext('2d');
    await drawWorld(c2, { ...s, cut: 1 });
    ctx.globalAlpha = easeCubic(s.cut);
    ctx.drawImage(second, 0, 0);
    ctx.globalAlpha = 1;
  } else await drawWorld(ctx, s);
  // The words: the old caption leaves while the new one comes.
  if (s.before && s.before.caption && s.caption < 1 && s.before.caption !== s.scene.caption) {
    ctx.globalAlpha = 1 - clamp01(s.caption * 1.7);
    ctx.drawImage(await picture(s.before.caption), 0, CAPTION_Y);
  }
  if (s.scene.caption) {
    ctx.globalAlpha = s.caption;
    ctx.drawImage(await picture(s.scene.caption), 0, CAPTION_Y);
  }
  ctx.globalAlpha = 1;
  // The video opens from, and closes to, the plain colour.
  const veil = Math.max(1 - t / 600, 1 - (T.duration - t) / 900);
  if (veil > 0) {
    ctx.globalAlpha = clamp01(veil);
    ctx.fillStyle = '#14211a';
    ctx.fillRect(0, 0, W, H);
    ctx.globalAlpha = 1;
  }
  return s.key + (veil > 0 ? veil : '');
}

function newCanvas() {
  const canvas = createCanvas(W, H);
  const ctx = canvas.getContext('2d');
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';
  return { canvas, ctx };
}

// ------------------------------------------------------------------ modes
const COLOR = [
  '-colorspace',
  'bt709',
  '-color_primaries',
  'bt709',
  '-color_trc',
  'bt709',
  '-color_range',
  'tv',
];
async function renderPart(f0, f1, file) {
  await prepare();
  const { canvas, ctx } = newCanvas();
  const ff = spawn(
    'ffmpeg',
    [
      '-v',
      'error',
      '-y',
      '-f',
      'rawvideo',
      '-pix_fmt',
      'rgba',
      '-s',
      `${W}x${H}`,
      '-r',
      String(FPS),
      '-i',
      '-',
      '-vf',
      'scale=out_color_matrix=bt709:out_range=tv,format=yuv420p',
      '-c:v',
      'libx264',
      '-preset',
      process.env.PRESET || 'medium',
      '-crf',
      process.env.CRF || '19',
      '-tune',
      'animation',
      '-profile:v',
      'high',
      '-level',
      '4.1',
      '-g',
      '90',
      '-threads',
      '2',
      ...COLOR,
      file,
    ],
    { stdio: ['pipe', 'inherit', 'inherit'] },
  );
  let key = null;
  let frame = null;
  let drawn = 0;
  for (let f = f0; f < f1; f += 1) {
    const t = (f * 1000) / FPS;
    const next = stateAt(t).key;
    const nearEdge = t < 700 || t > T.duration - 1000;
    if (nearEdge || next !== key) {
      await drawFrame(ctx, t);
      frame = Buffer.from(canvas.data());
      key = next;
      drawn += 1;
    }
    if (!ff.stdin.write(frame)) await once(ff.stdin, 'drain');
  }
  ff.stdin.end();
  const [code] = await once(ff, 'close');
  if (code) throw new Error(`ffmpeg ended with ${code}`);
  console.log(`frames ${f0}-${f1}: ${drawn} drawn of ${f1 - f0}`);
}

async function renderAll(out) {
  const from = Date.now();
  const jobs = Math.min(4, os.cpus().length);
  const pieces = jobs * 3;
  const cuts = Array.from({ length: pieces + 1 }, (_, i) => Math.round((FRAMES * i) / pieces));
  const dir = work(`parts-${version}`);
  fs.rmSync(dir, { recursive: true, force: true });
  fs.mkdirSync(dir, { recursive: true });
  let next = 0;
  const run = async () => {
    while (next < pieces) {
      const i = next;
      next += 1;
      const file = path.join(dir, `${String(i).padStart(2, '0')}.mp4`);
      const p = spawn(
        process.execPath,
        [__filename, version, 'part', String(cuts[i]), String(cuts[i + 1]), file],
        { stdio: ['ignore', 'inherit', 'inherit'] },
      );
      const [code] = await once(p, 'close');
      if (code) throw new Error(`Part ${i} failed`);
    }
  };
  await Promise.all(Array.from({ length: jobs }, run));
  const list = path.join(dir, 'list.txt');
  fs.writeFileSync(
    list,
    fs
      .readdirSync(dir)
      .filter((f) => f.endsWith('.mp4'))
      .sort()
      .map((f) => `file '${path.join(dir, f)}'`)
      .join('\n'),
  );
  const wav = work(`audio-${version}.wav`);
  const audio = fs.existsSync(wav)
    ? ['-i', wav]
    : ['-f', 'lavfi', '-t', String(T.duration / 1000), '-i', 'anullsrc=r=48000:cl=stereo'];
  const ff = spawn(
    'ffmpeg',
    [
      '-v',
      'error',
      '-y',
      '-f',
      'concat',
      '-safe',
      '0',
      '-i',
      list,
      ...audio,
      '-map',
      '0:v',
      '-map',
      '1:a',
      '-c:v',
      'copy',
      '-c:a',
      'aac',
      '-b:a',
      '160k',
      '-ar',
      '48000',
      '-ac',
      '2',
      '-movflags',
      '+faststart',
      '-metadata',
      'title=مدير الفروع القرآنية: تعريف ودليل استخدام',
      '-metadata:s:a:0',
      'language=ara',
      '-shortest',
      out,
    ],
    { stdio: 'inherit' },
  );
  const [code] = await once(ff, 'close');
  if (code) throw new Error('The parts could not be joined');
  fs.rmSync(dir, { recursive: true, force: true });
  console.log(
    `${out}: ${(fs.statSync(out).size / 1e6).toFixed(1)} MB in ${((Date.now() - from) / 1000).toFixed(0)} s`,
  );
}

(async () => {
  if (mode === 'all') await renderAll(path.resolve(rest[0]));
  else if (mode === 'part') await renderPart(Number(rest[0]), Number(rest[1]), rest[2]);
  else if (mode === 'still') {
    await prepare();
    for (let i = 0; i < rest.length; i += 2) {
      const { canvas, ctx } = newCanvas();
      await drawFrame(ctx, Number(rest[i]) * 1000);
      fs.writeFileSync(rest[i + 1], canvas.toBuffer('image/png'));
    }
  } else throw new Error('Unknown mode');
})().catch((e) => {
  console.error(e);
  process.exit(1);
});
