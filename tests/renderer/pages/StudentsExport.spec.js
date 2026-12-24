import React from 'react';
import { render, screen, fireEvent, waitFor, within } from '@testing-library/react';
import '@testing-library/jest-dom';
import StudentsPage from '@renderer/pages/StudentsPage';

jest.mock('react-bootstrap', () => jest.requireActual('react-bootstrap'));
jest.mock('@renderer/hooks/usePermissions', () => ({
  usePermissions: () => ({ hasPermission: () => true }),
}));
// Only the export window is what these tests are about.
jest.mock('@renderer/components/StudentFormModal', () => () => null);
jest.mock('@renderer/components/StudentDetailsModal', () => () => null);
jest.mock('@renderer/components/modals/ImportModal', () => () => null);

// The columns of a child's record, and the ones every student or an adult has.
const CHILD_COLUMNS = {
  parent_name: 'اسم ولي الأمر (طفل)',
  guardian_relation: 'صلة القرابة (طفل)',
  parent_contact: 'هاتف ولي الأمر (طفل)',
  guardian_email: 'البريد الإلكتروني للولي (طفل)',
  emergency_contact_name: 'جهة الاتصال في حالات الطوارئ (طفل)',
  emergency_contact_phone: 'هاتف الطوارئ (طفل)',
  health_conditions: 'الحالة الصحية (طفل)',
  school_name: 'اسم المدرسة (طفل)',
  grade_level: 'المستوى الدراسي (طفل)',
};
const OTHER_COLUMNS = ['matricule', 'name', 'national_id', 'occupation', 'fee_category'];

const openExport = async () => {
  render(<StudentsPage />);
  fireEvent.click(await screen.findByRole('button', { name: /تصدير البيانات/ }));
  return screen.findByRole('dialog');
};
const exportedKeys = () =>
  window.electronAPI.generateExport.mock.calls[0][0].columns.map(({ key }) => key);

beforeEach(() => {
  jest.clearAllMocks();
  window.electronAPI.getStudents = jest
    .fn()
    .mockResolvedValue({ students: [], total: 0, totalPages: 1 });
  window.electronAPI.onImportCompleted = jest.fn(() => () => {});
  window.electronAPI.getSurahs = jest.fn().mockResolvedValue([]);
  window.electronAPI.getHizbs = jest.fn().mockResolvedValue([]);
  window.electronAPI.getGroups = jest.fn().mockResolvedValue({ success: true, data: [] });
  window.electronAPI.generateExport = jest.fn().mockResolvedValue({ success: true });
});

it("exports a child's guardian, emergency contact, health and school with the other columns", async () => {
  const dialog = await openExport();
  for (const label of Object.values(CHILD_COLUMNS)) {
    expect(within(dialog).getByRole('checkbox', { name: label })).toBeChecked();
  }

  fireEvent.click(within(dialog).getByRole('button', { name: 'تصدير إلى Excel' }));

  await waitFor(() => expect(window.electronAPI.generateExport).toHaveBeenCalledTimes(1));
  expect(window.electronAPI.generateExport.mock.calls[0][0]).toMatchObject({
    exportType: 'students',
    format: 'xlsx',
  });
  expect(exportedKeys()).toEqual(
    expect.arrayContaining([...OTHER_COLUMNS, ...Object.keys(CHILD_COLUMNS)]),
  );
  expect(new Set(exportedKeys()).size).toBe(exportedKeys().length);
});

it('leaves out a column that is unticked, such as the health of the children', async () => {
  const dialog = await openExport();
  fireEvent.click(within(dialog).getByRole('checkbox', { name: CHILD_COLUMNS.health_conditions }));

  fireEvent.click(within(dialog).getByRole('button', { name: 'تصدير إلى DOCX' }));

  await waitFor(() => expect(window.electronAPI.generateExport).toHaveBeenCalledTimes(1));
  expect(exportedKeys()).toContain('parent_contact');
  expect(exportedKeys()).not.toContain('health_conditions');
});
