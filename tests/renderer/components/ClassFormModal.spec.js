import React from 'react';
import { act, fireEvent, render, screen } from '@testing-library/react';
import '@testing-library/jest-dom';
import ClassFormModal from '@renderer/components/ClassFormModal';

jest.mock('react-bootstrap', () => jest.requireActual('react-bootstrap'));

const api = window.electronAPI;
const onSave = jest.fn();

beforeEach(() => {
  jest.clearAllMocks();
  api.getAgeGroups = jest.fn().mockResolvedValue({ success: true, ageGroups: [] });
  api.getTeachers = jest.fn().mockResolvedValue({ teachers: [] });
});

/** Opens the form on a class with this schedule and saves it as it is. */
async function editAndSave(schedule) {
  const classData = { id: 7, name: 'فصل أ', status: 'active', schedule };
  render(<ClassFormModal show handleClose={jest.fn()} onSave={onSave} classData={classData} />);
  await act(async () => {});
  expect(screen.getByDisplayValue('فصل أ')).toBeInTheDocument();
  fireEvent.submit(document.querySelector('form'));
  const [saved, id] = onSave.mock.calls[0];
  expect(id).toBe(7);
  return JSON.parse(saved.schedule);
}

it.each([
  ['its schedule in words (an older import)', 'السبت من 8 إلى 10'],
  ['no schedule', null],
  ['an empty one', '[]'],
])('a class with %s opens, with no session', async (_what, schedule) => {
  expect(await editAndSave(schedule)).toEqual([]);
});

it('the sessions of an imported class are kept when it is edited', async () => {
  const sessions = [
    { day: 'Monday', time: '08:00-10:00' },
    { day: 'Saturday', time: 'بعد صلاة العصر' },
  ];
  expect(await editAndSave(JSON.stringify(sessions))).toEqual(sessions);
});
