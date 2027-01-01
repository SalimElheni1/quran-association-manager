import React from 'react';
import { MemoryRouter } from 'react-router-dom';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import '@testing-library/jest-dom';
import { toast } from 'react-toastify';
import Joi from 'joi';
import SettingsPage from '@renderer/pages/SettingsPage';
import buildSettingsValidationSchema from '../../../src/main/settingsValidation';

jest.mock('react-bootstrap', () => jest.requireActual('react-bootstrap'));
jest.mock('@renderer/hooks/usePermissions', () => ({
  usePermissions: () => ({ hasPermission: () => true }),
}));
jest.mock('@renderer/contexts/AuthContext', () => ({
  useAuth: () => ({ user: { id: 1, roles: ['Superadmin'] } }),
}));

const api = window.electronAPI;
const settings = {
  annual_fee: 60,
  standard_monthly_fee: 40,
  charge_generation_day: 25,
  academic_year_start_month: 9,
  backup_frequency: 'daily',
  has_transfer_key: true,
};

beforeEach(async () => {
  jest.clearAllMocks();
  api.getSettings = jest.fn().mockResolvedValue({ success: true, settings });
  api.updateSettings = jest.fn().mockResolvedValue({ success: true });
  api.getAgeGroups = jest.fn().mockResolvedValue({ success: true, ageGroups: [] });
  api.createAgeGroup = jest.fn().mockResolvedValue({ success: true });
  api.getBackupStatus = jest.fn().mockResolvedValue({ success: true, status: null });
  render(
    <MemoryRouter>
      <SettingsPage />
    </MemoryRouter>,
  );
  await screen.findByRole('tab', { name: 'إعدادات الرسوم' });
});

const button = (name) => screen.getByRole('button', { name });
const box = (name) => document.querySelector(`.tab-pane input[name="${name}"]`);

it('saving an age group leaves the other settings alone', async () => {
  fireEvent.click(button('إضافة فئة جديدة'));
  const dialog = await screen.findByRole('dialog');
  const fill = (name, value) =>
    fireEvent.change(dialog.querySelector(`[name="${name}"]`), { target: { name, value } });
  fill('name', 'ناشئة');
  fill('min_age', '13');
  fireEvent.click(within(dialog).getByRole('button', { name: 'حفظ' }));
  await waitFor(() => expect(api.createAgeGroup).toHaveBeenCalled());

  expect(api.updateSettings).not.toHaveBeenCalled();
});

it.each([
  ['annual_fee', 0],
  ['standard_monthly_fee', 0],
  ['charge_generation_day', 25],
])('with %s left empty, %s is saved and shown', async (name, saved) => {
  fireEvent.change(box(name), { target: { name, value: '' } });
  fireEvent.click(button('حفظ جميع التغييرات'));
  await waitFor(() => expect(box(name)).toHaveValue(saved));

  const [sent] = api.updateSettings.mock.calls[0];
  expect(sent).toMatchObject({ ...settings, [name]: saved });
  // What the main process does with it.
  const { error } = buildSettingsValidationSchema(Joi).validate(sent, { stripUnknown: true });
  expect(error).toBeUndefined();
});

it.each([
  ['everything is billed', undefined],
  ['some fees could not be billed', 'تعذر توليد بعض الرسوم: السبب.'],
])('confirms the save, and warns only when asked to: %s', async (_case, warning) => {
  api.updateSettings.mockResolvedValue({ success: true, message: 'تم التحديث.', warning });
  fireEvent.click(button('حفظ جميع التغييرات'));
  await waitFor(() => expect(toast.success).toHaveBeenCalledWith('تم التحديث.'));

  expect(toast.warn.mock.calls).toEqual(warning ? [[warning]] : []);
  expect(toast.error).not.toHaveBeenCalled();
});
