const { cellValue, importDay, importAmount } = require('../src/main/utils/importValues');

describe('importValues', () => {
  describe('cellValue', () => {
    it('reads the text of rich text and hyperlinks, the result of a formula, an error code', () => {
      expect(cellValue({ richText: [{ text: '12' }, { text: ',5' }] })).toBe('12,5');
      expect(cellValue({ text: 'R-1', hyperlink: 'https://example.org' })).toBe('R-1');
      expect(cellValue({ formula: 'A1*2', result: 40 })).toBe(40);
      expect(cellValue({ error: '#N/A' })).toBe('#N/A');
      expect(cellValue(undefined)).toBeNull();
      expect(cellValue(7)).toBe(7);
    });
  });

  describe('importDay', () => {
    it('reads a date cell as the day it shows', () => {
      // ExcelJS reads a date cell as midnight UTC of that day.
      expect(importDay(new Date(Date.UTC(2026, 9, 5)))).toBe('2026-10-05');
    });

    it('reads year-month-day and day/month/year text, a time after it being ignored', () => {
      expect(importDay('2026-10-05')).toBe('2026-10-05');
      expect(importDay('2026/1/9')).toBe('2026-01-09');
      expect(importDay('31/10/2026')).toBe('2026-10-31');
      expect(importDay('5.10.2026')).toBe('2026-10-05');
      expect(importDay('05/10/2026 14:30')).toBe('2026-10-05');
      expect(importDay({ formula: 'TODAY()', result: '2026-10-05' })).toBe('2026-10-05');
    });

    it('refuses a day that is not in the calendar and anything that is not a date', () => {
      expect(importDay('2026-13-40')).toBeNull();
      expect(importDay('2026-02-30')).toBeNull();
      expect(importDay('31/04/2026')).toBeNull();
      expect(importDay('10/2026')).toBeNull();
      expect(importDay('غدا')).toBeNull();
      expect(importDay(45000)).toBeNull();
      expect(importDay(new Date('nonsense'))).toBeNull();
    });
  });

  describe('importAmount', () => {
    it('reads numbers, rounded to the millime', () => {
      expect(importAmount(12.5)).toBe(12.5);
      expect(importAmount(1.23456)).toBe(1.235);
      expect(importAmount(-5)).toBe(-5);
      expect(importAmount({ formula: 'B2*2', result: 25 })).toBe(25);
    });

    it('reads a decimal comma or point, and spaces or the other separator between thousands', () => {
      expect(importAmount('12,500')).toBe(12.5);
      expect(importAmount('12.5')).toBe(12.5);
      expect(importAmount(' 600 ')).toBe(600);
      expect(importAmount('1 234,500')).toBe(1234.5);
      expect(importAmount('1 234,5')).toBe(1234.5);
      expect(importAmount('1.234,500')).toBe(1234.5);
      expect(importAmount('1,234.500')).toBe(1234.5);
      expect(importAmount('-20')).toBe(-20);
    });

    it('refuses what is not a single number', () => {
      expect(importAmount('1.234.567')).toBeNull();
      expect(importAmount('12,5,0')).toBeNull();
      expect(importAmount('abc')).toBeNull();
      expect(importAmount('12 د.ت')).toBeNull();
      expect(importAmount('')).toBeNull();
      expect(importAmount(null)).toBeNull();
      expect(importAmount(NaN)).toBeNull();
      expect(importAmount(Infinity)).toBeNull();
    });
  });
});
