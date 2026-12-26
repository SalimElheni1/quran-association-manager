/** Writes lines.json: every sentence of the video, in order, for the voice. */
const fs = require('fs');
const { order } = require('../order');
const { work } = require('../paths');

const lines = order.map((e) => ({ id: e.id, say: e.say, text: e.text || e.title }));
const empty = lines.filter((l) => !l.say);
if (empty.length) throw new Error(`No narration: ${empty.map((l) => l.id).join(' ')}`);
fs.mkdirSync(work('voice'), { recursive: true });
fs.writeFileSync(work('voice', 'lines.json'), JSON.stringify(lines, null, 1));
console.log(
  lines.length,
  'sentences,',
  lines.reduce((n, l) => n + l.say.length, 0),
  'characters with vowels',
);
