import React from 'react';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import '@testing-library/jest-dom';
import StudentFormModal from '@renderer/components/StudentFormModal';
import { toLocalISODate } from '@renderer/utils/dates';

jest.mock('react-bootstrap', () => jest.requireActual('react-bootstrap'));
jest.mock('react-toastify', () => ({ toast: { error: jest.fn(), success: jest.fn() } }));

const CIN_LABEL = 'رقم الهوية الوطنية (CIN)';

/** A date of birth that makes the student `years` old today. */
const bornYearsAgo = (years) => {
  const d = new Date();
  d.setFullYear(d.getFullYear() - years);
  d.setDate(d.getDate() - 1);
  return toLocalISODate(d);
};

const renderForm = (student, onSave = jest.fn()) => {
  render(<StudentFormModal show handleClose={jest.fn()} onSave={onSave} student={student} />);
  return onSave;
};

const submit = () => fireEvent.submit(document.querySelector('form'));

beforeEach(() => {
  window.electronAPI.getSurahs = jest.fn().mockResolvedValue([]);
  window.electronAPI.getHizbs = jest.fn().mockResolvedValue([]);
  window.electronAPI.getClassesForStudent = jest.fn().mockResolvedValue([]);
});

describe('StudentFormModal: national ID (CIN)', () => {
  const existing = (years, national_id) => ({
    id: 7,
    name: 'طالب',
    gender: 'Male',
    status: 'active',
    date_of_birth: bornYearsAgo(years),
    national_id,
  });

  it('asks for the CIN of an adult and saves what was typed', async () => {
    const onSave = renderForm(existing(25, ''));
    const field = await screen.findByLabelText(CIN_LABEL);
    fireEvent.change(field, { target: { name: 'national_id', value: '01234567' } });
    submit();
    await waitFor(() => expect(onSave).toHaveBeenCalled());
    expect(onSave.mock.calls[0][0].national_id).toBe('01234567');
    expect(onSave.mock.calls[0][1]).toBe(7);
  });

  it.each([
    ['teen', 15],
    ['kid', 8],
  ])('hides the CIN field for a %s', async (_label, years) => {
    renderForm(existing(years, ''));
    await screen.findByDisplayValue(bornYearsAgo(years));
    expect(screen.queryByLabelText(CIN_LABEL)).not.toBeInTheDocument();
  });

  it('keeps the CIN already stored for a minor when the form is saved', async () => {
    const onSave = renderForm(existing(16, '09876543'));
    await screen.findByDisplayValue(bornYearsAgo(16));
    expect(screen.queryByLabelText(CIN_LABEL)).not.toBeInTheDocument();
    submit();
    await waitFor(() => expect(onSave).toHaveBeenCalled());
    expect(onSave.mock.calls[0][0].national_id).toBe('09876543');
  });
});
