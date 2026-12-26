// What two spellings of an Arabic name have in common, so that a search finds a name typed
// without its hamza, vowels or final ta marbuta («احمد» for «أحمد», «فاطمه» for «فاطمة»).
// Keep in step with src/renderer/utils/searchKey.js, for the lists filtered in the window
// (tests/renderer/utils/searchKey.spec.js checks both give the same key).

const VOWELS_AND_TATWEEL = /[\u064B-\u065F\u0670\u0640]/g;

/**
 * @param {*} text
 * @returns {string} the text to compare: '' for a missing value
 */
function searchKey(text) {
  return String(text ?? '')
    .normalize('NFKC')
    .replace(VOWELS_AND_TATWEEL, '')
    .replace(/[أإآٱ]/g, 'ا')
    .replaceAll('ى', 'ي')
    .replaceAll('ة', 'ه')
    .replace(/\s+/g, ' ')
    .trim()
    .toLowerCase();
}

/**
 * The SQL condition of a search box: one of the columns holds the text typed. `search_key` is
 * searchKey, which db.js gives to the database connection. It is called once for each row, on the
 * columns joined by a character nobody types: calls are what a search of many rows costs.
 * @param {string[]} columns - trusted column names
 * @param {string} text
 * @returns {{sql: string, params: string[]}}
 */
function searchCondition(columns, text) {
  return {
    sql: `instr(search_key(concat_ws(char(31), ${columns.join(', ')})), ?) > 0`,
    params: [searchKey(text)],
  };
}

module.exports = { searchKey, searchCondition };
