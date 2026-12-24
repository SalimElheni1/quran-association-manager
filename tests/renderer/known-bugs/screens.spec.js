// Bugs found by the release 1.5.0 review (docs/dev/review-2026-12-release-1.5.0.md), not fixed
// yet. Each test describes the right behaviour and is marked `test.failing`: Jest reports it as
// failed once the bug is fixed. Then change `test.failing` to `test` and move it to the spec of
// its screen.
import React from 'react';
import { MemoryRouter } from 'react-router-dom';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import '@testing-library/jest-dom';
import Joi from 'joi';
import ClassFormModal from '@renderer/components/ClassFormModal';
import EnrollmentModal from '@renderer/components/EnrollmentModal';
import PasswordPromptModal from '@renderer/components/PasswordPromptModal';
import UserFormModal from '@renderer/components/UserFormModal';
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
const button = (name) => screen.getByRole('button', { name });

test.failing(
  'finding 5: Enter on «إلغاء» in the restore password window does not start the restore',
  async () => {
    const user = userEvent.setup();
    const onConfirm = jest.fn();
    render(<PasswordPromptModal show onHide={jest.fn()} onConfirm={onConfirm} title="" body="" />);
    await user.type(screen.getByPlaceholderText('أدخل كلمة المرور الخاصة بك'), 'secret');

    button('إلغاء').focus();
    await user.keyboard('{Enter}');

    expect(onConfirm).not.toHaveBeenCalled();
  },
);

test.failing(
  'finding 9: a class imported with its schedule in words can be opened for editing',
  async () => {
    jest.spyOn(console, 'error').mockImplementation(() => {});
    api.getAgeGroups = jest.fn().mockResolvedValue({ success: true, ageGroups: [] });
    api.getTeachers = jest.fn().mockResolvedValue({ teachers: [] });
    const imported = { id: 1, name: 'فصل أ', status: 'active', schedule: 'السبت من 8 إلى 10' };

    render(<ClassFormModal show handleClose={jest.fn()} onSave={jest.fn()} classData={imported} />);
    await act(async () => {});

    expect(screen.getByDisplayValue('فصل أ')).toBeInTheDocument();
  },
);

test.failing(
  'finding 10: a user whose last role is unticked does not become Administrator',
  async () => {
    api.updateUser = jest.fn().mockResolvedValue({ success: true });
    const user = {
      id: 3,
      username: 'mouna',
      first_name: 'منى',
      last_name: 'التونسي',
      roles: ['SessionSupervisor'],
      employment_type: 'volunteer',
      status: 'active',
    };
    render(<UserFormModal show handleClose={jest.fn()} onSaveSuccess={jest.fn()} user={user} />);

    fireEvent.click(document.querySelector('#role-SessionSupervisor'));
    fireEvent.submit(document.querySelector('form'));
    await act(async () => {});

    const saved = api.updateUser.mock.calls.flatMap(([, data]) => data.roles);
    expect(saved).not.toContain('Administrator');
  },
);

describe('settings page', () => {
  const settings = {
    annual_fee: 60,
    standard_monthly_fee: 40,
    charge_generation_day: 25,
    academic_year_start_month: 9,
    backup_frequency: 'daily',
    has_transfer_key: true,
  };

  beforeEach(async () => {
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

  const field = (name) => document.querySelector(`.tab-pane input[name="${name}"]`);

  test.failing('finding 12: saving an age group leaves the other settings alone', async () => {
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

  test.failing.each([['annual_fee'], ['standard_monthly_fee'], ['charge_generation_day']])(
    'finding 28: the settings can be saved with %s left empty',
    async (name) => {
      fireEvent.change(field(name), { target: { name, value: '' } });
      fireEvent.click(button('حفظ جميع التغييرات'));
      await waitFor(() => expect(api.updateSettings).toHaveBeenCalled());

      // What the main process does with it.
      const [sent] = api.updateSettings.mock.calls[0];
      const { error } = buildSettingsValidationSchema(Joi).validate(sent, { stripUnknown: true });
      expect(error).toBeUndefined();
    },
  );
});

test.failing(
  'finding 29: students ticked for a class, then cancelled, are not ticked for the next one',
  async () => {
    const student = { id: 1, name: 'أحمد', date_of_birth: '2000-01-01', gender: 'Male' };
    api.getEnrollmentData = jest
      .fn()
      .mockResolvedValue({ enrolledStudents: [], notEnrolledStudents: [student] });
    api.getEligibleGroupsForClass = jest.fn().mockResolvedValue({ success: true, data: [] });
    const dialogFor = (show, id) => (
      <EnrollmentModal show={show} handleClose={jest.fn()} classData={{ id, name: `فصل ${id}` }} />
    );

    const { rerender } = render(dialogFor(true, 10));
    await screen.findByText('أحمد');
    fireEvent.click(screen.getAllByRole('checkbox')[0]);
    expect(button(/^تسجيل \(/)).toHaveTextContent('1');
    rerender(dialogFor(false, 10));
    rerender(dialogFor(true, 11));
    await screen.findByText('أحمد');

    expect(screen.getAllByRole('checkbox')[0]).not.toBeChecked();
  },
);
