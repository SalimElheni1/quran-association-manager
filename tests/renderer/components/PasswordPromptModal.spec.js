import React from 'react';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import '@testing-library/jest-dom';
import PasswordPromptModal from '@renderer/components/PasswordPromptModal';

jest.mock('react-bootstrap', () => jest.requireActual('react-bootstrap'));

const onConfirm = jest.fn();
const onHide = jest.fn();
const onOuterSubmit = jest.fn((e) => e.preventDefault());
const user = userEvent.setup();
const button = (name) => screen.getByRole('button', { name });
const password = () => screen.getByPlaceholderText('أدخل كلمة المرور الخاصة بك');
const key = () => screen.getByPlaceholderText(/^رمز النسخة الاحتياطية/);

// The restore and the backup key windows open from inside the settings form.
beforeEach(() => {
  jest.clearAllMocks();
  render(
    <form onSubmit={onOuterSubmit}>
      <PasswordPromptModal
        show
        onHide={onHide}
        onConfirm={onConfirm}
        title="استعادة نسخة"
        body=""
        showBackupKeyField
      />
    </form>,
  );
});

it('Enter in a box confirms with the password and the key of the backup', async () => {
  await user.type(password(), 'secret');
  await user.type(key(), 'branch-key{Enter}');

  expect(onConfirm.mock.calls).toEqual([['secret', 'branch-key']]);
  expect(password()).toHaveValue('');
  expect(onOuterSubmit).not.toHaveBeenCalled();
});

it('Enter on «إلغاء» cancels', async () => {
  await user.type(password(), 'secret');
  button('إلغاء').focus();
  await user.keyboard('{Enter}');

  expect(onHide).toHaveBeenCalledTimes(1);
  expect(onConfirm).not.toHaveBeenCalled();
});

it('Enter on the eye button shows the password', async () => {
  await user.type(password(), 'secret');
  button('إظهار كلمة المرور').focus();
  await user.keyboard('{Enter}');

  expect(password()).toHaveAttribute('type', 'text');
  expect(onConfirm).not.toHaveBeenCalled();
});

it('nothing is confirmed without a password', async () => {
  await user.type(key(), 'branch-key{Enter}');

  expect(button('تأكيد')).toBeDisabled();
  expect(onConfirm).not.toHaveBeenCalled();
});
