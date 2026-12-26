/**
 * The whole video in order: cards drawn by cards.js and steps filmed by shoot.js.
 * `chapter` entries make a chapter card; everything after them carries the chapter's mark.
 */
const { chapters, steps } = require('./script');

const chapter = (id) => {
  const index = chapters.findIndex((c) => c.id === id);
  const c = chapters[index];
  return {
    ...c,
    id: `chapter-${id}`,
    kind: 'chapter',
    card: `chapter-${id}`,
    chapter: id,
    number: index + 1,
    text: '',
  };
};
const card = (id) => ({ id, kind: 'card', card: id, ...steps[id] });
const film = (part, ...ids) => ids.map((id) => ({ id, kind: 'screen', part, ...steps[id] }));

const order = [
  card('intro-hello'),
  card('intro-title'),
  card('intro-paper'),
  ...film(
    'b',
    'intro-home',
    'intro-students',
    'intro-classes',
    'intro-attendance',
    'intro-fees',
    'intro-money',
  ),
  card('intro-qualities'),
  card('intro-plan'),

  chapter('start'),
  card('start-install'),
  ...film(
    'a',
    'start-admin',
    'start-password',
    'start-key',
    'start-login',
    'start-tour',
    'start-menu',
  ),
  chapter('setup'),
  ...film('a', 'setup-names', 'setup-fees', 'setup-save', 'setup-ages', 'setup-yearly'),
  chapter('users'),
  ...film('a', 'users-open', 'users-form', 'users-role', 'users-save'),
  chapter('teachers'),
  ...film('b', 'teachers-later', 'teachers-open', 'teachers-form'),
  chapter('students'),
  ...film(
    'b',
    'students-open',
    'students-form',
    'students-optional',
    'students-fee',
    'students-save',
    'students-search',
    'students-import',
  ),
  chapter('classes'),
  ...film(
    'c',
    'classes-open',
    'classes-age',
    'classes-time',
    'classes-enrol-open',
    'classes-enrol',
  ),
  chapter('attendance'),
  ...film('c', 'attendance-open', 'attendance-mark', 'attendance-save'),
  chapter('fees'),
  ...film('d', 'fees-open', 'fees-table', 'fees-find', 'fees-pay', 'fees-details', 'fees-history'),
  chapter('money'),
  ...film('d', 'money-open', 'money-form', 'money-expense', 'money-rule', 'money-stock'),
  chapter('reports'),
  ...film('e', 'reports-board', 'reports-word'),
  chapter('backup'),
  ...film('e', 'backup-open', 'backup-now', 'backup-auto', 'backup-restore'),

  card('end-where'),
  card('end-bye'),
];

// Every entry knows its chapter, for the mark beside the window.
let current = null;
for (const entry of order) {
  if (entry.kind === 'chapter')
    current = { id: entry.chapter, number: entry.number, title: entry.title };
  if (entry.id === 'end-where') current = null;
  entry.mark = entry.kind === 'chapter' ? null : current;
}

module.exports = { order };

if (require.main === module) {
  const missing = Object.keys(steps).filter((id) => !order.some((e) => e.id === id));
  console.log(order.length, 'entries; words not used:', missing.join(' ') || 'none');
}
