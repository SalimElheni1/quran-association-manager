import React from 'react';
import { act, fireEvent, render } from '@testing-library/react';
import '@testing-library/jest-dom';
import { toast } from 'react-toastify';
import UserFormModal from '@renderer/components/UserFormModal';

jest.mock('react-bootstrap', () => jest.requireActual('react-bootstrap'));

const api = window.electronAPI;
const onSaveSuccess = jest.fn();
const mouna = {
  id: 3,
  username: 'mouna',
  first_name: 'منى',
  last_name: 'التونسي',
  roles: ['SessionSupervisor'],
  employment_type: 'volunteer',
  status: 'active',
};

beforeEach(() => {
  jest.clearAllMocks();
  api.addUser = jest.fn().mockResolvedValue({ success: true });
  api.updateUser = jest.fn().mockResolvedValue({ success: true });
});

/** Opens the form, ticks or unticks the roles and saves. */
async function saveWith(user, ...roles) {
  render(<UserFormModal show handleClose={jest.fn()} onSaveSuccess={onSaveSuccess} user={user} />);
  roles.forEach((role) => fireEvent.click(document.querySelector(`#role-${role}`)));
  fireEvent.submit(document.querySelector('form'));
  await act(async () => {});
}

// It used to be saved as Administrator, without a word.
it.each([
  ['edited', mouna, 'SessionSupervisor'],
  ['new', null, 'Administrator'],
])('an account left without a role is not saved (%s)', async (_which, user, role) => {
  await saveWith(user, role);

  expect(toast.error).toHaveBeenCalledWith('اختر دوراً واحداً على الأقل.');
  expect(api.addUser).not.toHaveBeenCalled();
  expect(api.updateUser).not.toHaveBeenCalled();
  expect(onSaveSuccess).not.toHaveBeenCalled();
});

it('the roles ticked are the ones saved', async () => {
  await saveWith(mouna, 'SessionSupervisor', 'FinanceManager');

  expect(api.updateUser).toHaveBeenCalledWith(
    3,
    expect.objectContaining({ roles: ['FinanceManager'] }),
  );
  expect(onSaveSuccess).toHaveBeenCalled();
});
