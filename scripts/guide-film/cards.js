/**
 * Draws everything around the app's window: the background, the cards (title, chapters, lists,
 * end), the captions and the chapter marks. HTML pages in the app's own font and colours, turned
 * into PNG by Chromium. A card can have several states, so its parts appear as they are named.
 */
const fs = require('fs');
const path = require('path');
const { pathToFileURL } = require('url');
const { chromium } = require('@playwright/test');
const { chapters } = require('./script');
const { order } = require('./order');
const { REPO, work } = require('./paths');

const OUT = work('cards');
const W = 1920;
const H = 1080;

const url = (file) => pathToFileURL(file).href;
const cairo = (weight, name) => `@font-face { font-family: Cairo; font-weight: ${weight};
  src: url('${url(path.join(REPO, 'src/renderer/assets/fonts', `cairo-v30-arabic_latin-${name}.woff2`))}'); }`;
const amiri = (weight) => `@font-face { font-family: Amiri; font-weight: ${weight};
  src: url('${url(path.join(__dirname, `node_modules/@fontsource/amiri/files/amiri-arabic-${weight}-normal.woff2`))}'); }`;
const icon = (name, size = 64) =>
  fs
    .readFileSync(path.join(__dirname, 'node_modules/lucide-static/icons', `${name}.svg`), 'utf8')
    .replace(/<!--.*?-->/s, '')
    .replace(/width="24"/, `width="${size}"`)
    .replace(/height="24"/, `height="${size}"`)
    .replace(/stroke-width="2"/, 'stroke-width="1.6"');

// The eight-pointed star: two squares, one turned by 45 degrees.
const star = (
  size,
  inner,
  extra = '',
) => `<div class="star" style="width:${size}px;height:${size}px;${extra}">
  <svg viewBox="-50 -50 100 100" width="${size}" height="${size}"><g fill="#c5a059">
  <rect x="-33" y="-33" width="66" height="66" rx="5"/><rect x="-33" y="-33" width="66" height="66" rx="5" transform="rotate(45)"/></g>
  <g fill="#2b4236"><rect x="-29" y="-29" width="58" height="58" rx="4"/><rect x="-29" y="-29" width="58" height="58" rx="4" transform="rotate(45)"/></g></svg>
  <span>${inner}</span></div>`;

const pattern =
  encodeURIComponent(`<svg xmlns="http://www.w3.org/2000/svg" width="180" height="180" viewBox="-90 -90 180 180">
  <g fill="none" stroke="#e9dcb8" stroke-width="1.2"><rect x="-38" y="-38" width="76" height="76"/><rect x="-38" y="-38" width="76" height="76" transform="rotate(45)"/>
  <path d="M-90 0H-54M54 0H90M0 -90V-54M0 54V90"/></g></svg>`);

const CSS = `
  ${cairo(400, 'regular')} ${cairo(600, '600')} ${cairo(700, '700')} ${cairo(300, '300')} ${amiri(400)} ${amiri(700)}
  * { box-sizing: border-box; margin: 0; padding: 0; }
  html, body { width: ${W}px; height: ${H}px; overflow: hidden; }
  body { font-family: Cairo; direction: rtl; color: #f7f3e7; -webkit-font-smoothing: antialiased; }
  body.scene { background:
    radial-gradient(1100px 700px at 88% -8%, rgba(197,160,89,.17), transparent 62%),
    radial-gradient(1100px 800px at -4% 108%, rgba(125,165,145,.24), transparent 60%),
    linear-gradient(158deg, #2f483b 0%, #1c2f26 100%); }
  body.scene::before { content: ''; position: fixed; inset: 0; opacity: .05; background: url("data:image/svg+xml,${pattern}"); background-size: 180px; }
  .stage { position: absolute; inset: 0 0 150px 0; display: flex; flex-direction: column; align-items: center; justify-content: center; }
  .full { inset: 0; }
  .gold { color: #e6c987; }
  .hidden { visibility: hidden; }
  .dim { opacity: .3; }
  .star { position: relative; display: inline-flex; align-items: center; justify-content: center; }
  .star svg { position: absolute; inset: 0; }
  .star span { position: relative; font-weight: 700; color: #f3e3bb; }
  .rule { width: 340px; height: 3px; margin: 34px auto; border-radius: 3px;
    background: linear-gradient(90deg, transparent, #c5a059, transparent); }
  .tile { background: rgba(249,248,243,.07); border: 1.5px solid rgba(230,201,135,.34); border-radius: 26px;
    display: flex; flex-direction: column; align-items: center; justify-content: center; text-align: center; }
  .tile svg { color: #e6c987; }
`;

const page = (body, cls = 'scene') =>
  `<!doctype html><html lang="ar"><head><meta charset="utf-8"><style>${CSS}</style></head><body class="${cls}">${body}</body></html>`;

/** `show(k)` hides what comes later than state k; `dim(k)` only darkens it. */
const show = (state) => (k) => (k <= state ? '' : ' hidden');
const dim = (state) => (k) => (k <= state ? '' : ' dim');

const CARDS = {
  'intro-hello': {
    states: [''],
    html: () => `<div class="stage full"><div style="font-family:Amiri;font-weight:700;font-size:118px;line-height:1.7" class="gold">بِسْمِ اللهِ الرَّحْمٰنِ الرَّحِيمِ</div>
      <div class="rule"></div>
      <div style="font-size:54px;font-weight:600">السلام عليكم ورحمة الله وبركاته</div></div>`,
  },
  'intro-title': {
    states: [''],
    html: () => `<div class="stage">
      <div style="background:#fcfbf7;border-radius:40px;padding:34px 40px;box-shadow:0 30px 70px -30px rgba(0,0,0,.65)"><img src="${url(path.join(REPO, 'build/icon.png'))}" style="height:290px;display:block"></div>
      <div style="font-size:124px;font-weight:700;line-height:1.35;margin-top:44px">مدير الفروع القرآنية</div>
      <div class="gold" style="font-size:46px;font-weight:400">برنامج حاسوب لإدارة فروع الجمعيات القرآنية</div></div>`,
  },
  'intro-paper': {
    states: ['', 'الدفاتر', 'وقوائم الحضور', 'ودفاتر الوصولات'],
    html: (state) => {
      const at = dim(state);
      const tile = (k, i, label, turn) =>
        `<div class="tile${at(k)}" style="width:440px;height:440px;gap:34px;transform:rotate(${turn}deg)">${icon(i, 170)}<div style="font-size:48px;font-weight:600">${label}</div></div>`;
      return `<div class="stage"><div style="display:flex;gap:70px">${tile(1, 'notebook-text', 'الدفاتر', 2.2)}${tile(2, 'clipboard-check', 'قوائم الحضور', -1.6)}${tile(3, 'receipt-text', 'دفاتر الوصولات', 1.8)}</div></div>`;
    },
  },
  'intro-qualities': {
    states: ['', 'يعمل البرنامج', 'وتُحفظ البيانات', 'ولكل مستخدم', 'ويمكن أخذ'],
    html: (state) => {
      const at = show(state);
      const tile = (
        k,
        i,
        title,
        more,
      ) => `<div class="tile${at(k)}" style="width:790px;height:340px;flex-direction:row;justify-content:flex-start;gap:44px;padding:0 54px;text-align:right">${icon(i, 128)}
        <div><div style="font-size:52px;font-weight:700;line-height:1.5">${title}</div><div style="font-size:36px;color:#dfe6df;line-height:1.55">${more}</div></div></div>`;
      return `<div class="stage"><div style="display:grid;grid-template-columns:790px 790px;gap:46px 56px">
        ${tile(1, 'wifi-off', 'دون إنترنت', 'يعمل على حاسوب الفرع')}
        ${tile(2, 'lock-keyhole', 'بيانات مشفّرة', 'محفوظة على جهاز الفرع')}
        ${tile(3, 'users', 'حساب لكل مستخدم', 'بصلاحيات تناسب دوره')}
        ${tile(4, 'hard-drive-download', 'نسخ احتياطية', 'يدوية أو تلقائية')}</div></div>`;
    },
  },
  'intro-plan': {
    states: [''],
    html: () => `<div class="stage"><div style="font-size:66px;font-weight:700;margin-bottom:44px">دليل الاستخدام</div>
      <div style="display:grid;grid-template-columns:repeat(2, 720px);grid-auto-flow:column;grid-template-rows:repeat(6,auto);gap:20px 70px">
      ${chapters.map((c, i) => `<div style="display:flex;align-items:center;gap:26px;font-size:40px;font-weight:600">${star(76, i + 1, 'font-size:32px')}<span>${c.title}</span></div>`).join('')}
      </div></div>`,
  },
  'start-install': {
    states: ['', 'قد يظهر تحذير', 'فاتبع الخطوتين'],
    html: (state) => {
      const at = show(state);
      const mark = (n) =>
        `<span class="${state >= 2 ? '' : 'hidden'}" style="position:absolute;left:-86px;top:50%;transform:translateY(-50%)">${star(72, n, 'font-size:32px')}</span>`;
      const line =
        'position:relative;border-radius:10px;padding:10px 26px;font-size:36px;font-weight:600;direction:ltr;display:inline-block';
      return `<div class="stage"><div style="display:flex;align-items:center;gap:90px">
        <div class="tile" style="width:470px;height:560px;gap:26px">${icon('file-down', 190)}<div style="font-size:50px;font-weight:700">ملف التثبيت</div><div style="font-size:36px;color:#dfe6df;direction:ltr">.exe</div></div>
        <div class="${at(1)}" style="width:960px;height:560px;background:#1b5fae;border-radius:22px;padding:56px 70px;direction:ltr;text-align:left;box-shadow:0 30px 70px -30px rgba(0,0,0,.6)">
          <div style="font-size:50px;font-weight:600">Windows protected your PC</div>
          <div style="font-size:30px;opacity:.9;margin-top:8px">Windows a protégé votre ordinateur</div>
          <div style="margin-top:70px"><span style="${line};text-decoration:underline;padding-left:0">More info&nbsp; / &nbsp;Informations complémentaires${mark(1)}</span></div>
          <div style="margin-top:72px"><span style="${line};border:3px solid #fff">Run anyway&nbsp; / &nbsp;Exécuter quand même${mark(2)}</span></div>
        </div></div>
        <div style="margin-top:44px;font-size:36px;font-weight:600;direction:ltr;color:#e6c987">github.com/SalimElheni1/quran-association-manager</div></div>`;
    },
  },
  'end-where': {
    states: [''],
    html: () => `<div class="stage"><div style="font-size:96px;font-weight:700">مدير الفروع القرآنية</div><div class="rule" style="margin:26px auto 44px"></div>
      <div style="display:flex;gap:44px">
        <div class="tile" style="width:560px;height:230px;gap:14px">${icon('heart-handshake', 84)}<div style="font-size:42px;font-weight:600">مجاني للاستعمال غير التجاري</div></div>
        <div class="tile" style="width:560px;height:230px;gap:14px">${icon('code-xml', 84)}<div style="font-size:42px;font-weight:600">شيفرته متاحة للجميع</div></div>
      </div>
      <div style="margin-top:58px;font-size:46px;font-weight:600;direction:ltr;background:#fcfbf7;color:#2e4637;border-radius:18px;padding:16px 44px">github.com/SalimElheni1/quran-association-manager</div></div>`,
  },
  'end-bye': {
    states: [''],
    html: () => `<div class="stage full"><div style="font-family:Amiri;font-weight:700;font-size:92px;line-height:1.7" class="gold">والسلام عليكم ورحمة الله وبركاته</div>
      <div class="rule"></div><div style="font-size:52px;font-weight:600">مدير الفروع القرآنية</div></div>`,
  },
  // The version with voice says that its voice is not a person's.
  'end-bye-voice': {
    states: [''],
    html: () => `<div class="stage full"><div style="font-family:Amiri;font-weight:700;font-size:92px;line-height:1.7" class="gold">والسلام عليكم ورحمة الله وبركاته</div>
      <div class="rule"></div><div style="font-size:52px;font-weight:600">مدير الفروع القرآنية</div>
      <div style="position:absolute;bottom:64px;left:0;right:0;text-align:center;font-size:36px;color:#dfe6df">التعليق الصوتي مولَّد آليًّا بالحاسوب</div></div>`,
  },
};
for (const [i, c] of chapters.entries()) {
  CARDS[`chapter-${c.id}`] = {
    states: [''],
    html: () => `<div class="stage full">${star(250, i + 1, 'font-size:104px')}
      <div style="font-size:112px;font-weight:700;line-height:1.4;margin-top:40px">${c.title}</div>
      <div class="rule" style="margin:22px auto 26px"></div>
      <div class="gold" style="font-size:48px">${c.subtitle}</div></div>`,
  };
}

const escape = (s) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;');
/** A caption; names of buttons and pages, between « », are in gold. */
const caption = (
  text,
) => `<div id="caption" style="position:absolute;top:0;left:0;width:${W}px;height:156px;display:flex;align-items:center;justify-content:center">
  <div style="max-width:1720px;text-align:center;text-wrap:balance;font-size:39px;font-weight:600;line-height:1.52;text-shadow:0 2px 6px rgba(0,0,0,.35)">${escape(text).replace(/«[^»]+»/g, (m) => `<span class="gold">${m.replace(/ /g, '&nbsp;')}</span>`)}</div></div>`;
const markHtml = (
  mark,
) => `<div style="position:absolute;top:0;left:0;width:240px;height:460px;display:flex;flex-direction:column;align-items:center;gap:20px;padding-top:6px">
  ${mark ? star(118, mark.number, 'font-size:48px') : star(118, '', '')}
  <div style="font-size:31px;font-weight:700;line-height:1.42;text-align:center;max-width:226px">${mark ? mark.title : 'التعريف بالبرنامج'}</div></div>`;

async function main() {
  fs.rmSync(OUT, { recursive: true, force: true });
  fs.mkdirSync(OUT, { recursive: true });
  const browser = await chromium.launch();
  const index = { cards: {}, captions: {}, marks: {} };
  const jobs = [];
  jobs.push({ file: 'bg.png', html: page('') });
  for (const [id, c] of Object.entries(CARDS)) {
    index.cards[id] = c.states.map((at, k) => ({ at, img: `card-${id}-${k}.png` }));
    c.states.forEach((_, k) => jobs.push({ file: `card-${id}-${k}.png`, html: page(c.html(k)) }));
  }
  const withoutCaption = new Set(['intro-hello', 'end-bye']); // the card already shows the words
  for (const e of order) {
    if (!e.text || withoutCaption.has(e.id)) continue;
    index.captions[e.id] = `caption-${e.id}.png`;
    jobs.push({
      file: index.captions[e.id],
      html: page(caption(e.text), ''),
      clip: { x: 0, y: 0, width: W, height: 156 },
      clear: true,
      check: '#caption > div',
    });
  }
  for (const mark of [
    null,
    ...chapters.map((c, i) => ({ id: c.id, number: i + 1, title: c.title })),
  ]) {
    const id = mark ? mark.id : 'intro';
    index.marks[id] = `mark-${id}.png`;
    jobs.push({
      file: index.marks[id],
      html: page(markHtml(mark), ''),
      clip: { x: 0, y: 0, width: 240, height: 460 },
      clear: true,
    });
  }
  const tall = [];
  await Promise.all(
    [0, 1, 2].map(async (w) => {
      const p = await browser.newPage({ viewport: { width: W, height: H } });
      for (let i = w; i < jobs.length; i += 3) {
        const j = jobs[i];
        const file = path.join(OUT, `${j.file}.html`);
        fs.writeFileSync(file, j.html);
        await p.goto(url(file));
        await p.evaluate(() => document.fonts.ready);
        if (j.check) {
          const h = await p.locator(j.check).evaluate((e) => e.getBoundingClientRect().height);
          if (h > 125) tall.push(`${j.file}: ${Math.round(h)} px`);
        }
        await p.screenshot({
          path: path.join(OUT, j.file),
          clip: j.clip,
          omitBackground: !!j.clear,
        });
        fs.rmSync(file);
      }
      await p.close();
    }),
  );
  await browser.close();
  fs.writeFileSync(path.join(OUT, 'index.json'), JSON.stringify(index, null, 1));
  console.log(jobs.length, 'pictures; captions over two lines:', tall.join(', ') || 'none');
}
main().catch((e) => {
  console.error(e);
  process.exit(1);
});
