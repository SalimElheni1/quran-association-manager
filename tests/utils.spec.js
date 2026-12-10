const {
  processArabicText,
  toMillimes,
  fromMillimes,
  isWholeMillimes,
} = require('../src/main/utils');
const arabicReshaper = require('arabic-reshaper');
const rtl = require('rtl-arabic');

// Mock the external libraries
jest.mock('arabic-reshaper', () => ({
  convertArabic: jest.fn((text) => `reshaped(${text})`),
}));

jest.mock('rtl-arabic', () => {
  return jest.fn().mockImplementation((text) => ({
    convert: () => `rtl(${text})`,
  }));
});

describe('Utils', () => {
  afterEach(() => {
    jest.clearAllMocks();
  });

  describe('processArabicText', () => {
    it('should reshape and convert RTL for valid Arabic text', () => {
      const inputText = 'مرحبا';
      const expectedReshaped = 'reshaped(مرحبا)';
      const expectedRTL = 'rtl(reshaped(مرحبا))';

      const result = processArabicText(inputText);

      expect(arabicReshaper.convertArabic).toHaveBeenCalledWith(inputText);
      expect(rtl).toHaveBeenCalledWith(expectedReshaped);
      expect(result).toBe(expectedRTL);
    });

    it('should return an empty string for null input', () => {
      const result = processArabicText(null);
      expect(result).toBe('');
      expect(arabicReshaper.convertArabic).not.toHaveBeenCalled();
      expect(rtl).not.toHaveBeenCalled();
    });

    it('should return an empty string for undefined input', () => {
      const result = processArabicText(undefined);
      expect(result).toBe('');
      expect(arabicReshaper.convertArabic).not.toHaveBeenCalled();
      expect(rtl).not.toHaveBeenCalled();
    });

    it('should handle empty string input', () => {
      const inputText = '';
      const result = processArabicText(inputText);
      expect(arabicReshaper.convertArabic).toHaveBeenCalledWith('');
      expect(rtl).toHaveBeenCalledWith('reshaped()');
      expect(result).toBe('rtl(reshaped())');
    });

    it('should handle non-Arabic text', () => {
      const inputText = 'Hello World';
      const expectedReshaped = 'reshaped(Hello World)';
      const expectedRTL = 'rtl(reshaped(Hello World))';

      const result = processArabicText(inputText);

      expect(arabicReshaper.convertArabic).toHaveBeenCalledWith(inputText);
      expect(rtl).toHaveBeenCalledWith(expectedReshaped);
      expect(result).toBe(expectedRTL);
    });

    it('should convert numbers to string before processing', () => {
      const inputText = 12345;
      const expectedReshaped = 'reshaped(12345)';
      const expectedRTL = 'rtl(reshaped(12345))';

      const result = processArabicText(inputText);

      expect(arabicReshaper.convertArabic).toHaveBeenCalledWith('12345');
      expect(rtl).toHaveBeenCalledWith(expectedReshaped);
      expect(result).toBe(expectedRTL);
    });
  });

  describe('millimes', () => {
    it('counts an amount in whole millimes, without floating-point residue', () => {
      expect(toMillimes(45.5)).toBe(45500);
      expect(toMillimes(15.15) + toMillimes(15.15) + toMillimes(15.2)).toBe(toMillimes(45.5));
      expect(toMillimes(0.1 + 0.2)).toBe(300);
      expect(toMillimes('12.345')).toBe(12345);
      expect(toMillimes(1.7763568394002505e-15)).toBe(0);
      expect(Object.is(toMillimes(-1.7763568394002505e-15), 0)).toBe(true);
      expect(toMillimes(null)).toBe(0);
      expect(toMillimes('abc')).toBe(0);
    });

    it('turns millimes back into an amount with at most 3 decimals', () => {
      expect(fromMillimes(45500 - 15150 - 15150 - 15200)).toBe(0);
      expect(fromMillimes(13400)).toBe(13.4);
      expect(fromMillimes(1)).toBe(0.001);
    });

    it('tells whether an amount is a whole number of millimes', () => {
      [45.5, 12.345, 0.001, 0.1 + 0.2, 1000000.125].forEach((amount) =>
        expect(isWholeMillimes(amount)).toBe(true),
      );
      [0.0001, 12.3456, 30.0005, NaN, Infinity].forEach((amount) =>
        expect(isWholeMillimes(amount)).toBe(false),
      );
    });
  });
});
