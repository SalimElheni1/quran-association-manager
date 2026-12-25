/** Where the film's files go: all outside the repository's tracked files. */
const path = require('path');

const REPO = path.resolve(__dirname, '..', '..');
const WORK = path.resolve(process.env.QBM_FILM_DIR || path.join(REPO, 'guide-output', 'film'));
const work = (...parts) => path.join(WORK, ...parts);

module.exports = { REPO, WORK, work };
