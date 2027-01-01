import React from 'react';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import LoginPage from '@renderer/pages/LoginPage';
import '@testing-library/jest-dom';

// Mock dependencies
jest.mock('@renderer/utils/logger', () => ({
  error: jest.fn(),
}));

const mockLogin = jest.fn();
const mockClearPasswordChangeRequired = jest.fn();
jest.mock('@renderer/contexts/AuthContext', () => ({
  useAuth: () => ({
    login: mockLogin,
    clearPasswordChangeRequired: mockClearPasswordChangeRequired,
  }),
}));

jest.mock('@renderer/components/PasswordInput', () => {
  return function MockPasswordInput({ value, onChange, ...props }) {
    return (
      <input
        data-testid="password-input"
        type="password"
        value={value}
        onChange={onChange}
        {...props}
      />
    );
  };
});

const mockNavigate = jest.fn();
jest.mock('react-router-dom', () => ({
  ...jest.requireActual('react-router-dom'),
  useNavigate: () => mockNavigate,
}));

const TRANSFER_KEY = 'branch-transfer-key';

// Fills the backup protection key of the first-run setup form (both fields).
function fillTransferKey(key = TRANSFER_KEY, confirmKey = key) {
  fireEvent.change(screen.getByPlaceholderText('8 أحرف على الأقل'), { target: { value: key } });
  fireEvent.change(screen.getByPlaceholderText('أعد إدخال الرمز'), {
    target: { value: confirmKey },
  });
}

describe('LoginPage', () => {
  let mockElectronAPI;

  beforeEach(() => {
    mockElectronAPI = {
      getLogo: jest.fn().mockResolvedValue({ success: true, path: 'test-logo.png' }),
      setupSuperadmin: jest.fn().mockResolvedValue({ success: true, username: 'branch_admin' }),
      updatePassword: jest.fn().mockResolvedValue({ success: true }),
    };
    global.window.electronAPI = mockElectronAPI;

    jest.clearAllMocks();
  });

  const renderLoginPage = (props = {}) => {
    return render(
      <MemoryRouter>
        <LoginPage {...props} />
      </MemoryRouter>,
    );
  };

  it('should show an error message for empty fields', async () => {
    renderLoginPage();
    await screen.findByAltText('الشعار');

    // The inputs are `required`; submitting the form directly checks the handler's own guard.
    fireEvent.submit(screen.getByRole('button', { name: 'تسجيل الدخول' }).closest('form'));

    expect(await screen.findByText('اسم المستخدم وكلمة المرور مطلوبان.')).toBeInTheDocument();
    expect(mockLogin).not.toHaveBeenCalled();
  });

  it('should show the reason a login failed and stay on the page', async () => {
    mockLogin.mockResolvedValue({
      success: false,
      message: 'اسم المستخدم أو كلمة المرور غير صحيحة',
    });
    renderLoginPage();

    fireEvent.change(screen.getByLabelText('اسم المستخدم'), { target: { value: 'admin' } });
    fireEvent.change(screen.getByTestId('password-input'), { target: { value: 'wrong' } });
    fireEvent.click(screen.getByRole('button', { name: 'تسجيل الدخول' }));

    expect(await screen.findByText('اسم المستخدم أو كلمة المرور غير صحيحة')).toBeInTheDocument();
    expect(mockNavigate).not.toHaveBeenCalled();
  });

  it('should handle successful login', async () => {
    mockLogin.mockResolvedValue({ success: true });
    renderLoginPage();

    fireEvent.change(screen.getByLabelText('اسم المستخدم'), { target: { value: 'testuser' } });
    fireEvent.change(screen.getByTestId('password-input'), { target: { value: 'testpass' } });
    fireEvent.click(screen.getByRole('button', { name: 'تسجيل الدخول' }));

    await waitFor(() => {
      expect(mockLogin).toHaveBeenCalledWith('testuser', 'testpass');
    });
  });

  it('should show the superadmin setup form when needsSetup is true', async () => {
    renderLoginPage({ needsSetup: true });

    expect(screen.getByRole('heading', { name: 'إنشاء مدير النظام' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'تسجيل الدخول' })).not.toBeInTheDocument();
  });

  it('should create the superadmin via the setup form and switch to login', async () => {
    renderLoginPage({ needsSetup: true });

    fireEvent.change(screen.getByLabelText('اسم المستخدم'), {
      target: { value: 'branch_admin' },
    });
    fireEvent.change(screen.getByPlaceholderText('6 أحرف على الأقل'), {
      target: { value: 'Zitouna#Fes2026' },
    });
    fireEvent.change(screen.getByPlaceholderText('أعد إدخال كلمة المرور'), {
      target: { value: 'Zitouna#Fes2026' },
    });
    fillTransferKey();
    fireEvent.click(screen.getByRole('button', { name: 'إنشاء مدير النظام' }));

    await waitFor(() => {
      expect(mockElectronAPI.setupSuperadmin).toHaveBeenCalledWith({
        username: 'branch_admin',
        password: 'Zitouna#Fes2026',
        confirm_password: 'Zitouna#Fes2026',
        transfer_key: TRANSFER_KEY,
        confirm_transfer_key: TRANSFER_KEY,
      });
    });

    expect(screen.getByRole('button', { name: 'تسجيل الدخول' })).toBeInTheDocument();
    expect(screen.getByLabelText('اسم المستخدم').value).toBe('branch_admin');
  });

  it('should show the setup error message when creation fails', async () => {
    mockElectronAPI.setupSuperadmin.mockResolvedValue({
      success: false,
      message: 'تم إنشاء مدير النظام مسبقاً.',
    });
    renderLoginPage({ needsSetup: true });

    fireEvent.change(screen.getByLabelText('اسم المستخدم'), {
      target: { value: 'branch_admin' },
    });
    fireEvent.change(screen.getByPlaceholderText('6 أحرف على الأقل'), {
      target: { value: 'Zitouna#Fes2026' },
    });
    fireEvent.change(screen.getByPlaceholderText('أعد إدخال كلمة المرور'), {
      target: { value: 'Zitouna#Fes2026' },
    });
    fillTransferKey();
    fireEvent.click(screen.getByRole('button', { name: 'إنشاء مدير النظام' }));

    await waitFor(() => {
      expect(screen.getByText('تم إنشاء مدير النظام مسبقاً.')).toBeInTheDocument();
    });
  });

  it('should force a password change when login reports mustChangePassword', async () => {
    mockLogin.mockResolvedValue({ success: true, mustChangePassword: true });
    renderLoginPage();

    fireEvent.change(screen.getByLabelText('اسم المستخدم'), { target: { value: 'superadmin' } });
    fireEvent.change(screen.getByTestId('password-input'), { target: { value: '123456' } });
    fireEvent.click(screen.getByRole('button', { name: 'تسجيل الدخول' }));

    await waitFor(() => {
      expect(screen.getByText('تغيير كلمة المرور')).toBeInTheDocument();
    });

    fireEvent.change(screen.getByPlaceholderText('أدخل كلمة المرور الحالية'), {
      target: { value: '123456' },
    });
    fireEvent.change(screen.getByPlaceholderText('6 أحرف على الأقل'), {
      target: { value: 'Qalam#Sousse2026' },
    });
    fireEvent.change(screen.getByPlaceholderText('أعد إدخال كلمة المرور الجديدة'), {
      target: { value: 'Qalam#Sousse2026' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'حفظ كلمة المرور' }));

    await waitFor(() => {
      expect(mockElectronAPI.updatePassword).toHaveBeenCalledWith({
        passwordData: {
          current_password: '123456',
          new_password: 'Qalam#Sousse2026',
          confirm_new_password: 'Qalam#Sousse2026',
        },
      });
    });
    expect(mockNavigate).toHaveBeenCalledWith('/');
  });

  it('refuses a backup key that is short or not confirmed before calling the main process', async () => {
    renderLoginPage({ needsSetup: true });

    fireEvent.change(screen.getByLabelText('اسم المستخدم'), {
      target: { value: 'branch_admin' },
    });
    fireEvent.change(screen.getByPlaceholderText('6 أحرف على الأقل'), {
      target: { value: 'Zitouna#Fes2026' },
    });
    fireEvent.change(screen.getByPlaceholderText('أعد إدخال كلمة المرور'), {
      target: { value: 'Zitouna#Fes2026' },
    });
    fillTransferKey('short', 'short');
    fireEvent.click(screen.getByRole('button', { name: 'إنشاء مدير النظام' }));
    expect(
      await screen.findByText('يجب أن يتكون رمز حماية النسخ الاحتياطية من 8 أحرف على الأقل.'),
    ).toBeInTheDocument();

    fillTransferKey(TRANSFER_KEY, 'another-transfer-key');
    fireEvent.click(screen.getByRole('button', { name: 'إنشاء مدير النظام' }));
    expect(
      await screen.findByText('رمزا حماية النسخ الاحتياطية غير متطابقين.'),
    ).toBeInTheDocument();
    expect(mockElectronAPI.setupSuperadmin).not.toHaveBeenCalled();
  });

  it('refuses a superadmin password shorter than 6 characters before calling the main process', async () => {
    renderLoginPage({ needsSetup: true });

    fireEvent.change(screen.getByLabelText('اسم المستخدم'), {
      target: { value: 'branch_admin' },
    });
    fireEvent.change(screen.getByPlaceholderText('6 أحرف على الأقل'), {
      target: { value: 'abc12' },
    });
    fireEvent.change(screen.getByPlaceholderText('أعد إدخال كلمة المرور'), {
      target: { value: 'abc12' },
    });
    fillTransferKey();
    fireEvent.click(screen.getByRole('button', { name: 'إنشاء مدير النظام' }));

    expect(
      await screen.findByText('يجب أن تتكون كلمة المرور من 6 أحرف على الأقل.'),
    ).toBeInTheDocument();
    expect(mockElectronAPI.setupSuperadmin).not.toHaveBeenCalled();
  });

  it('should navigate normally when login does not require a password change', async () => {
    mockLogin.mockResolvedValue({ success: true, mustChangePassword: false });
    renderLoginPage();

    fireEvent.change(screen.getByLabelText('اسم المستخدم'), { target: { value: 'admin' } });
    fireEvent.change(screen.getByTestId('password-input'), { target: { value: 'realPass123' } });
    fireEvent.click(screen.getByRole('button', { name: 'تسجيل الدخول' }));

    await waitFor(() => {
      expect(mockNavigate).toHaveBeenCalledWith('/');
    });
  });
});
