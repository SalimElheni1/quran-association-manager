/**
 * Films the real app as a list of steps. A step has a caption, its narration, and what happens on
 * screen: pictures of the app's real states (PNG, double size) with the pointer path, clicks,
 * typing, scrolls and camera moves between them. The editor (edit.js) gives it all a time, so the
 * same film makes the version without voice and the one with voice, each at its own pace.
 */
const fs = require('fs');
const path = require('path');

const SIZE = { width: 1366, height: 768 }; // a common laptop screen

// Everything settles at once, so a picture never shows a half-open window. Toasts keep their own
// animation: their progress bar is what closes them.
const STILL_CSS = `
  *:not([class*="Toastify"]), *:not([class*="Toastify"])::before, *:not([class*="Toastify"])::after {
    transition-duration: 0s !important; transition-delay: 0s !important;
    animation-duration: 0.001s !important; animation-delay: 0s !important;
  }
  #film-select { position: fixed; z-index: 2147483000; direction: rtl; background: #fff;
    border: 1px solid #aeb9b1; border-radius: 6px; box-shadow: 0 10px 24px rgba(20,40,30,.28);
    padding: 4px 0; overflow: hidden; font-size: 15px; color: #2d3748; }
  #film-select div { padding: 5px 14px; line-height: 1.55; white-space: nowrap; }
  #film-select div.on { background: #dfe9e2; font-weight: 600; }
`;

class Film {
  constructor(out, { scale = 2 } = {}) {
    this.out = out;
    this.scale = scale;
    this.steps = [];
    this.count = 0;
    this.page = null;
    fs.rmSync(path.join(out, 'shots'), { recursive: true, force: true });
    fs.mkdirSync(path.join(out, 'shots'), { recursive: true });
  }

  /** Films this page from now on. */
  async use(app, page) {
    this.app = app;
    this.page = page;
    await app.evaluate(({ BrowserWindow }, size) => {
      const w = BrowserWindow.getAllWindows()[0];
      w.unmaximize();
      w.setContentSize(size.width, size.height);
      w.setPosition(0, 0);
    }, SIZE);
    await page.addStyleTag({ content: STILL_CSS });
    await page.waitForFunction(
      (s) => window.innerWidth === s.width && window.innerHeight === s.height,
      SIZE,
    );
    this.mouse = null;
  }

  // ------------------------------------------------------------------ steps
  /** A full-screen card (drawn by the editor): title, chapter, tiles... */
  card(id, card, { text = '', say = '' } = {}) {
    this.steps.push({ id, kind: 'card', card, text, say, events: [] });
  }

  /**
   * A step on the app. `run` acts through this film's methods; everything it does is recorded.
   * @param {string} id
   * @param {{ text: string, say: string, lead?: number, tail?: number }} words
   */
  async step(id, words, run) {
    this.current = { id, kind: 'screen', ...words, events: [] };
    this.steps.push(this.current);
    const from = Date.now();
    await this.clearToasts();
    await this.shot({ ms: 260 });
    try {
      if (run) await run(this);
    } catch (e) {
      await this.page.screenshot({ path: path.join(this.out, `FAILED-${id}.png`) }).catch(() => {});
      throw new Error(`Step ${id}: ${e.message}`);
    }
    console.log(
      `  ${id}: ${this.current.events.length} events, ${((Date.now() - from) / 1000).toFixed(1)} s`,
    );
    this.current = null;
  }

  event(ev) {
    if (!this.current) throw new Error('No step is being filmed');
    this.current.events.push(ev);
  }

  // ------------------------------------------------------------------ pictures
  async picture() {
    if (this.before) await this.before();
    this.count += 1;
    const name = `${String(this.count).padStart(4, '0')}.png`;
    await this.page.screenshot({ path: path.join(this.out, 'shots', name), caret: 'initial' });
    return name;
  }

  /** The app as it is now, faded in over `ms`. */
  async shot({ ms = 180, settle = 90 } = {}) {
    await this.page.waitForTimeout(settle);
    this.event({ t: 'shot', img: await this.picture(), ms });
  }

  /** The message the app shows after an action, once it has settled in its place. */
  async toast(text) {
    const message = this.page.locator('.Toastify__toast', { hasText: text }).last();
    await message.waitFor({ state: 'visible', timeout: 12000 });
    await this.page.waitForTimeout(800);
    await this.shot({ ms: 160 });
    return message;
  }

  /** Closes the messages still on screen, so they don't cover what comes next. */
  async clearToasts() {
    const open = () => this.page.locator('.Toastify__toast').count();
    if (!(await open())) return;
    await this.page.evaluate(() =>
      document.querySelectorAll('.Toastify__close-button').forEach((b) => b.click()),
    );
    await this.page.waitForFunction(() => !document.querySelector('.Toastify__toast'), null, {
      timeout: 10000,
    });
  }

  // ------------------------------------------------------------------ time
  wait(ms) {
    this.event({ t: 'wait', ms });
  }

  /** Waits until the narration (or the reader) reaches these words of the caption. */
  at(words) {
    const { text, id } = this.current;
    const index = text.indexOf(words);
    if (index < 0) throw new Error(`Step ${id}: "${words}" is not in its caption`);
    this.event({ t: 'at', share: index / text.length });
  }

  // ------------------------------------------------------------------ camera, ring
  async box(target) {
    if (target && typeof target.boundingBox === 'function') {
      await target.waitFor({ state: 'visible' });
      const b = await target.boundingBox();
      if (!b) throw new Error('No box for the target');
      return b;
    }
    return target;
  }

  /** Brings the camera to a part of the window; without a target, back to the whole window. */
  async look(target, { zoom = 1.5, dx = 0, dy = 0, ms = 850, wait = false } = {}) {
    if (!target) {
      this.event({ t: 'look', x: SIZE.width / 2, y: SIZE.height / 2, zoom: 1, ms, wait });
      return;
    }
    const b = await this.box(target);
    this.event({
      t: 'look',
      x: b.x + b.width / 2 + dx,
      y: b.y + b.height / 2 + dy,
      zoom,
      ms,
      wait,
    });
  }

  /** Brings the camera as close as it can with all of these targets in the picture, uncut. */
  async frame(targets, { pad = 26, max = 1.5, ms = 850, wait = false } = {}) {
    const boxes = [];
    for (const t of [].concat(targets)) boxes.push(await this.box(t));
    const x0 = Math.max(0, Math.min(...boxes.map((b) => b.x)) - pad);
    const x1 = Math.min(SIZE.width, Math.max(...boxes.map((b) => b.x + b.width)) + pad);
    const y0 = Math.max(0, Math.min(...boxes.map((b) => b.y)) - pad);
    const y1 = Math.min(SIZE.height, Math.max(...boxes.map((b) => b.y + b.height)) + pad);
    const zoom = Math.max(1, Math.min(max, SIZE.width / (x1 - x0), SIZE.height / (y1 - y0)));
    this.event({ t: 'look', x: (x0 + x1) / 2, y: (y0 + y1) / 2, zoom, ms, wait });
  }

  /** The page without the side menu, from its top or from `y`. */
  async content({ y = 0, ...options } = {}) {
    const menu = await this.page.locator('.sidebar').boundingBox();
    await this.frame({ x: 0, y, width: menu.x, height: 10 }, { pad: 0, ...options });
  }

  /** Frames something and leaves it framed for `ms`, or until the next ring. */
  async ring(target, { pad = 6, ms } = {}) {
    const b = await this.box(target);
    this.event({
      t: 'ring',
      x: b.x - pad,
      y: b.y - pad,
      w: b.width + pad * 2,
      h: b.height + pad * 2,
    });
    if (ms) {
      this.wait(ms);
      this.event({ t: 'ring', off: true });
    }
  }

  ringOff() {
    this.event({ t: 'ring', off: true });
  }

  // ------------------------------------------------------------------ actions
  async move(target, { fx = 0.5, fy = 0.5, hover = true } = {}) {
    const b = await this.box(target);
    const x = b.x + b.width * fx;
    const y = b.y + b.height * fy;
    if (x < 0 || y < 0 || x > SIZE.width || y > SIZE.height) {
      throw new Error(`Step ${this.current.id}: the target is outside the window (${x}, ${y})`);
    }
    this.event({ t: 'move', x, y });
    if (hover) {
      await this.page.mouse.move(x, y);
      await this.shot({ ms: 70, settle: 60 });
    }
    return { x, y };
  }

  /** Scrolls the target into the window in small steps, as a wheel would. */
  async reveal(target, { block = 'center', frames = 13 } = {}) {
    await target.waitFor({ state: 'attached' });
    const plan = await target.evaluate(
      (el, { block }) => {
        const scrolls = (n) =>
          /(auto|scroll)/.test(getComputedStyle(n).overflowY) &&
          n.scrollHeight > n.clientHeight + 4;
        let box = el.parentElement;
        while (box && !scrolls(box)) box = box.parentElement;
        const root = document.scrollingElement;
        if (!box && root.scrollHeight > root.clientHeight + 4) box = root; // the page itself scrolls
        if (!box) return null;
        const b =
          box === root ? { top: 0, bottom: window.innerHeight } : box.getBoundingClientRect();
        const r = el.getBoundingClientRect();
        const top = Math.max(b.top, 0);
        const height = Math.min(b.bottom, window.innerHeight) - top;
        const offset = r.top - top;
        const wanted =
          block === 'start'
            ? 24
            : block === 'end'
              ? height - r.height - 24
              : (height - r.height) / 2;
        const from = box.scrollTop;
        const to = Math.max(
          0,
          Math.min(box.scrollHeight - box.clientHeight, from + offset - Math.max(12, wanted)),
        );
        window.__filmBox = box;
        return { from, to };
      },
      { block },
    );
    if (!plan || Math.abs(plan.to - plan.from) < 6) return;
    const imgs = [];
    for (let i = 1; i <= frames; i += 1) {
      const p = i / frames;
      const eased = p < 0.5 ? 2 * p * p : 1 - (-2 * p + 2) ** 2 / 2;
      await this.page.evaluate(
        (y) => {
          window.__filmBox.scrollTop = y;
        },
        plan.from + (plan.to - plan.from) * eased,
      );
      await this.page.waitForTimeout(16);
      imgs.push(await this.picture());
    }
    this.event({ t: 'frames', imgs, ms: 34 });
  }

  /** Moves to the target and clicks it; `until` waits for what the click opens. */
  async click(target, { until, settle = 220, ms = 200, reveal = true, fx, fy } = {}) {
    if (reveal) await this.revealIfHidden(target);
    await this.move(target, { fx, fy });
    this.event({ t: 'click' });
    await target.click();
    if (until) await until();
    await this.shot({ ms, settle });
  }

  async revealIfHidden(target) {
    await target.waitFor({ state: 'attached' });
    const b = await target.boundingBox();
    if (!b || b.y < 70 || b.y + b.height > SIZE.height - 12) await this.reveal(target);
  }

  /** Clicks a field, then types in it, a few letters per picture. */
  async type(target, value, { pictures = 12, ms = 62 } = {}) {
    await this.revealIfHidden(target);
    await this.move(target, { hover: false });
    this.event({ t: 'click' });
    await target.click();
    const text = String(value);
    const step = Math.max(1, Math.ceil(text.length / pictures));
    const imgs = [];
    for (let i = step; i < text.length + step; i += step) {
      await target.fill(text.slice(0, i));
      await this.page.waitForTimeout(24);
      imgs.push(await this.picture());
    }
    this.event({ t: 'frames', imgs, ms: ms * step > 130 ? 130 : Math.max(55, ms * step) });
  }

  /** Clicks a field and gives it its value at once (dates, times). */
  async set(target, value) {
    await this.revealIfHidden(target);
    await this.move(target, { hover: false });
    this.event({ t: 'click' });
    await target.click();
    await target.fill(String(value));
    await this.shot({ ms: 120 });
  }

  /**
   * Picks an option of a list. The system draws the open list outside the page, where a picture
   * cannot see it, so the same options are drawn under the field while it is open.
   */
  async choose(target, label) {
    await this.revealIfHidden(target);
    await this.move(target);
    this.event({ t: 'click' });
    const option = await target.evaluate((sel, wanted) => {
      const r = sel.getBoundingClientRect();
      const all = [...sel.options];
      const at = all.findIndex((o) => o.label.trim() === wanted);
      if (at < 0) return { missing: all.map((o) => o.label) };
      const rows = 9;
      const first = Math.max(0, Math.min(all.length - rows, at - rows + 2));
      const box = document.createElement('div');
      box.id = 'film-select';
      all.slice(first, first + rows).forEach((o, i) => {
        const row = document.createElement('div');
        row.textContent = o.label;
        if (first + i === at) row.className = 'on';
        box.append(row);
      });
      box.style.minWidth = `${r.width}px`;
      box.style.right = `${window.innerWidth - r.right}px`;
      (sel.closest('.modal') || document.body).append(box);
      const h = box.offsetHeight;
      box.style.top = `${r.bottom + 2 + h > window.innerHeight - 8 ? Math.max(6, r.top - h - 2) : r.bottom + 2}px`;
      const o = box.querySelector('.on').getBoundingClientRect();
      return { x: o.x, y: o.y, width: o.width, height: o.height, value: all[at].value };
    }, label);
    if (option.missing) throw new Error(`No option "${label}" in: ${option.missing.join(' | ')}`);
    await this.shot({ ms: 110, settle: 30 });
    this.event({ t: 'wait', ms: 260 });
    await this.move(option, { hover: false, fx: 0.7 });
    this.event({ t: 'click' });
    await this.page.evaluate(() => document.getElementById('film-select').remove());
    await target.selectOption(option.value);
    await this.shot({ ms: 120 });
  }

  /** Picks an option without showing the list. */
  async pick(target, option) {
    await this.revealIfHidden(target);
    await this.move(target);
    this.event({ t: 'click' });
    await target.selectOption(option);
    await this.shot({ ms: 140 });
  }

  save(meta = {}) {
    fs.writeFileSync(
      path.join(this.out, 'film.json'),
      JSON.stringify({ size: SIZE, scale: this.scale, ...meta, steps: this.steps }, null, 1),
    );
    return this.steps.length;
  }
}

module.exports = { Film, SIZE };
