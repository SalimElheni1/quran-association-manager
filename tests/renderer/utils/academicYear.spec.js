import {
  getAcademicYearString,
  getAcademicYearStringFor,
  isValidAcademicYear,
} from '../../../src/renderer/utils/academicYear';

describe('academicYear util', () => {
  describe('getAcademicYearStringFor(date)', () => {
    it('starts a new academic year in September (month >= 9)', () => {
      expect(getAcademicYearStringFor(new Date(2026, 8, 10))).toBe('2026-2027'); // Sep
      expect(getAcademicYearStringFor(new Date(2026, 11, 31))).toBe('2026-2027'); // Dec
    });

    it('uses the previous year for months 1–8', () => {
      expect(getAcademicYearStringFor(new Date(2026, 1, 15))).toBe('2025-2026'); // Feb
      expect(getAcademicYearStringFor(new Date(2026, 7, 20))).toBe('2025-2026'); // Aug
    });

    it('crosses the boundary correctly at month 8 vs 9', () => {
      expect(getAcademicYearStringFor(new Date(2026, 7, 31))).toBe('2025-2026'); // Aug 31
      expect(getAcademicYearStringFor(new Date(2026, 8, 1))).toBe('2026-2027'); // Sep 1
    });
  });

  describe('with a configured start month', () => {
    it('starts the academic year in the given month', () => {
      expect(getAcademicYearStringFor(new Date(2026, 8, 15), 10)).toBe('2025-2026'); // Sep
      expect(getAcademicYearStringFor(new Date(2026, 9, 1), 10)).toBe('2026-2027'); // Oct
      expect(getAcademicYearStringFor(new Date(2026, 0, 1), 1)).toBe('2026-2027'); // Jan
    });
  });

  describe('isValidAcademicYear(value)', () => {
    it('accepts two consecutive years', () => {
      expect(isValidAcademicYear('2026-2027')).toBe(true);
      expect(isValidAcademicYear('1999-2000')).toBe(true);
    });

    it('refuses any other form', () => {
      ['', '2026', '2026-2028', '2027-2026', '2026/2027', ' 2026-2027', 'ALL', '26-27'].forEach(
        (value) => expect(isValidAcademicYear(value)).toBe(false),
      );
    });
  });

  describe('getAcademicYearString()', () => {
    it('uses the current date with the same month rule', () => {
      const now = new Date();
      const expected = getAcademicYearStringFor(now);
      expect(getAcademicYearString()).toBe(expected);
    });
  });
});
