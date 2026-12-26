import React from 'react';
import { render, screen } from '@testing-library/react';
import '@testing-library/jest-dom';
import TechnicalDetailsTab from '@renderer/components/about/TechnicalDetailsTab';

jest.mock('react-bootstrap', () => jest.requireActual('react-bootstrap'));

const projectInfo = { github: 'https://example.org' };

/** The text of the line that starts with the given label, or null. */
const line = (label) => screen.queryByText(label)?.closest('p').textContent ?? null;

describe('TechnicalDetailsTab', () => {
  it('shows the date of the installed version', () => {
    render(<TechnicalDetailsTab appVersion="1.4.3" projectInfo={projectInfo} />);
    expect(line('النسخة الحالية:')).toBe('النسخة الحالية: 1.4.3');
    expect(line('تاريخ الإصدار:')).toBe('تاريخ الإصدار: 12 ديسمبر 2026');
  });

  it('shows no date for a version without release notes', () => {
    render(<TechnicalDetailsTab appVersion="9.9.9" projectInfo={projectInfo} />);
    expect(line('النسخة الحالية:')).toBe('النسخة الحالية: 9.9.9');
    expect(line('تاريخ الإصدار:')).toBeNull();
  });
});
