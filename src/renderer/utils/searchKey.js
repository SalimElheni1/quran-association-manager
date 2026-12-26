const VOWELS_AND_TATWEEL = /[\u064B-\u065F\u0670\u0640]/g;

/**
 * What two spellings of an Arabic name have in common, so that a search finds a name typed
 * without its hamza, vowels or final ta marbuta («احمد» for «أحمد», «فاطمه» for «فاطمة»).
 * Keep in step with src/main/utils/searchKey.js, for the lists searched in the database
 * (tests/renderer/utils/searchKey.spec.js checks both give the same key).
 * @param {*} text
 * @returns {string} the text to compare: '' for a missing value
 */
export const searchKey = (text) =>
  String(text ?? '')
    .normalize('NFKC')
    .replace(VOWELS_AND_TATWEEL, '')
    .replace(/[أإآٱ]/g, 'ا')
    .replaceAll('ى', 'ي')
    .replaceAll('ة', 'ه')
    .replace(/\s+/g, ' ')
    .trim()
    .toLowerCase();
