import React from 'react';
import { fireEvent, render, screen } from '@testing-library/react';
import '@testing-library/jest-dom';
import SelectionModal from '@renderer/components/SelectionModal';

jest.mock('react-bootstrap', () => jest.requireActual('react-bootstrap'));

it('finds a surah typed without its hamza or ta marbuta', () => {
  const items = [
    { id: 1, label: 'الفاتحة' },
    { id: 6, label: 'الأنعام' },
    { id: 9, label: 'التوبة' },
  ];
  render(<SelectionModal show title="السور" items={items} handleClose={jest.fn()} />);
  const found = (typed) => {
    fireEvent.change(screen.getByPlaceholderText('البحث...'), { target: { value: typed } });
    return items.map(({ label }) => label).filter((label) => screen.queryByText(label));
  };

  expect(found('الفاتحه')).toEqual(['الفاتحة']);
  expect(found('الانعام ')).toEqual(['الأنعام']);
  expect(found('')).toEqual(['الفاتحة', 'الأنعام', 'التوبة']);
});
