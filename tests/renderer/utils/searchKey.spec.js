import { searchKey } from '@renderer/utils/searchKey';
import { searchKey as mainSearchKey } from '../../../src/main/utils/searchKey';

// The main process searches the database with one copy, the window its own lists with the other.
describe.each([
  ['window', searchKey],
  ['main process', mainSearchKey],
])('searchKey (%s)', (_where, key) => {
  it.each([
    ['احمد', 'أحمد'],
    ['ايمان', 'إيمان'],
    ['ادم', 'آدم'],
    ['فاطمه', 'فاطمة'],
    ['هدي', 'هدى'],
    ['محمد', 'مُحمّد'],
    ['محمد', 'محـــمد'],
    ['  سالم   بن علي ', 'سالم بن علي'],
    ['s-0001', 'S-0001'],
  ])('«%s» is «%s»', (typed, name) => {
    expect(key(typed)).toBe(key(name));
  });

  it('keeps other names apart', () => {
    const names = ['حسن', 'حسين', 'حسان', 'محسن', 'سالم', 'سليم', 'S-0001', 'S-0010'];
    expect(new Set(names.map(key)).size).toBe(names.length);
  });

  it('is empty for a missing or blank value', () => {
    expect([null, undefined, '', '   '].map(key)).toEqual(['', '', '', '']);
  });
});
