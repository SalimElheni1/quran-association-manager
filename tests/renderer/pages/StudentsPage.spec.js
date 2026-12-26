import React from 'react';
import { render, screen, fireEvent, waitFor, act } from '@testing-library/react';
import '@testing-library/jest-dom';
import StudentsPage from '@renderer/pages/StudentsPage';

jest.mock('react-bootstrap', () => jest.requireActual('react-bootstrap'));
jest.mock('@renderer/hooks/usePermissions', () => ({
  usePermissions: () => ({ hasPermission: () => true }),
}));
// The page's dialogs are not what these tests are about.
jest.mock('@renderer/components/StudentFormModal', () => () => null);
jest.mock('@renderer/components/StudentDetailsModal', () => () => null);
jest.mock('@renderer/components/modals/ExportModal', () => () => null);
jest.mock('@renderer/components/modals/ImportModal', () => () => null);

const page = (names) => ({
  students: names.map((name, i) => ({
    id: i + 1,
    name,
    matricule: `S-${i + 1}`,
    status: 'active',
  })),
  total: names.length,
  totalPages: 1,
});

const searches = () =>
  window.electronAPI.getStudents.mock.calls.map(([filters]) => filters.searchTerm);

beforeEach(() => {
  window.electronAPI.getStudents = jest.fn().mockResolvedValue(page([]));
  window.electronAPI.onImportCompleted = jest.fn(() => () => {});
  window.electronAPI.getSurahs = jest.fn().mockResolvedValue([]);
  window.electronAPI.getHizbs = jest.fn().mockResolvedValue([]);
});

it('searches once typing pauses, and loads the filter lists once', async () => {
  render(<StudentsPage />);
  await waitFor(() => expect(searches()).toEqual(['']));

  const box = screen.getByPlaceholderText('البحث بالاسم أو الرقم التعريفي...');
  for (const text of ['أ', 'أح', 'أحم', 'أحمد']) {
    fireEvent.change(box, { target: { value: text } });
  }

  await waitFor(() => expect(searches()).toEqual(['', 'أحمد']));
  await new Promise((resolve) => setTimeout(resolve, 400));
  expect(searches()).toEqual(['', 'أحمد']);
  expect(window.electronAPI.getSurahs).toHaveBeenCalledTimes(1);
  expect(window.electronAPI.getHizbs).toHaveBeenCalledTimes(1);
});

it('shows the answer to the latest search, even when an earlier one comes back later', async () => {
  render(<StudentsPage />);
  await waitFor(() => expect(searches()).toEqual(['']));

  let answerFirstSearch;
  window.electronAPI.getStudents
    .mockImplementationOnce(() => new Promise((resolve) => (answerFirstSearch = resolve)))
    .mockResolvedValueOnce(page(['أحمد']));
  const box = screen.getByPlaceholderText('البحث بالاسم أو الرقم التعريفي...');

  fireEvent.change(box, { target: { value: 'أ' } });
  await waitFor(() => expect(searches()).toEqual(['', 'أ']));
  fireEvent.change(box, { target: { value: 'أحمد' } });
  expect(await screen.findByText('أحمد')).toBeInTheDocument();

  await act(async () => answerFirstSearch(page(['أسامة'])));
  expect(screen.queryByText('أسامة')).not.toBeInTheDocument();
  expect(screen.getByText('أحمد')).toBeInTheDocument();
});

it('says nothing matches, not that there are no students, when only a surah filter is set', async () => {
  window.electronAPI.getSurahs.mockResolvedValue([{ id: 1, name_ar: 'الفاتحة' }]);
  render(<StudentsPage />);
  expect(await screen.findByText('لا يوجد طلاب مسجلون حالياً.')).toBeInTheDocument();

  fireEvent.click(screen.getByRole('button', { name: 'اختر السور...' }));
  fireEvent.click(await screen.findByRole('checkbox', { name: /الفاتحة/ }));
  fireEvent.click(screen.getByRole('button', { name: /حفظ/ }));

  expect(await screen.findByText('لا توجد نتائج تطابق معايير البحث.')).toBeInTheDocument();
  expect(window.electronAPI.getStudents).toHaveBeenLastCalledWith(
    expect.objectContaining({ surahIds: [1], page: 1 }),
  );
});
