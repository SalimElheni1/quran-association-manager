import { renderHook, act } from '@testing-library/react';
import { toast } from 'react-toastify';
import { usePagedList } from '@renderer/hooks/usePagedList';

jest.mock('react-toastify', () => ({ toast: { error: jest.fn() } }));
jest.mock('@renderer/utils/logger', () => ({ error: jest.fn() }));

const answer = (names, { total = names.length, totalPages = 1 } = {}) => ({
  rows: names,
  total,
  totalPages,
});

const setup = async (load) => {
  const view = renderHook(() =>
    usePagedList({
      load,
      itemsKey: 'rows',
      initialFilters: { status: 'all', ids: [], showDeleted: false },
      errorMessage: 'فشل التحميل',
    }),
  );
  await act(async () => {});
  return view.result;
};

beforeEach(() => {
  jest.useFakeTimers();
  toast.error.mockClear();
});
afterEach(() => jest.useRealTimers());

it('asks for the first page and exposes what the screen shows', async () => {
  const load = jest.fn().mockResolvedValue(answer(['a', 'b'], { total: 30, totalPages: 2 }));
  const list = await setup(load);

  expect(load.mock.calls).toEqual([
    [{ searchTerm: '', status: 'all', ids: [], showDeleted: false, page: 1, limit: 25 }],
  ]);
  expect(list.current).toMatchObject({
    items: ['a', 'b'],
    loading: false,
    isFiltered: false,
    firstNumber: 1,
    pagination: { currentPage: 1, totalItems: 30, totalPages: 2, pageSize: 25 },
  });
});

it('sends a search once, after typing pauses', async () => {
  const load = jest.fn().mockResolvedValue(answer([]));
  const list = await setup(load);
  for (const text of ['ع', 'عل', 'علي ']) {
    act(() => list.current.setFilter('searchTerm', text));
  }
  expect(list.current.filters.searchTerm).toBe('علي ');
  expect(load).toHaveBeenCalledTimes(1);

  await act(async () => jest.advanceTimersByTime(300));
  expect(load).toHaveBeenCalledTimes(2);
  expect(load).toHaveBeenLastCalledWith(expect.objectContaining({ searchTerm: 'علي' }));
});

it('goes back to the first page with one request when a filter changes', async () => {
  const load = jest.fn().mockResolvedValue(answer(['a'], { total: 60, totalPages: 3 }));
  const list = await setup(load);
  await act(async () => list.current.pagination.onPageChange(3));
  expect(list.current.firstNumber).toBe(51);
  load.mockClear();

  await act(async () => list.current.setFilter('status', 'active'));
  expect(load.mock.calls).toEqual([[expect.objectContaining({ status: 'active', page: 1 })]]);
});

it.each([
  ['status', 'active', true],
  ['ids', [1], true],
  // The deleted rows have their own empty message.
  ['showDeleted', true, false],
])('filter %s set to %s counts as filtering: %s', async (name, value, expected) => {
  const list = await setup(jest.fn().mockResolvedValue(answer([])));
  await act(async () => list.current.setFilter(name, value));
  expect(list.current.isFiltered).toBe(expected);
});

it('drops an answer that arrives after a newer one', async () => {
  const answers = [];
  const load = jest.fn(() => new Promise((resolve) => answers.push(resolve)));
  const list = await setup(load);
  await act(async () => list.current.setFilter('status', 'active'));

  await act(async () => answers[1](answer(['new'])));
  await act(async () => answers[0](answer(['old'])));
  expect(list.current.items).toEqual(['new']);
});

it('shows the last page there is when the current one has emptied', async () => {
  const load = jest.fn().mockResolvedValue(answer(['a'], { total: 26, totalPages: 2 }));
  const list = await setup(load);
  await act(async () => list.current.pagination.onPageChange(2));
  load.mockResolvedValue(answer(['b'], { total: 25, totalPages: 1 }));

  await act(async () => list.current.reload());
  expect(list.current.pagination.currentPage).toBe(1);
  expect(list.current.items).toEqual(['b']);
});

it('says so when the list cannot be loaded, and keeps the rows', async () => {
  const load = jest
    .fn()
    .mockResolvedValueOnce(answer(['a']))
    .mockRejectedValue(new Error('boom'));
  const list = await setup(load);
  await act(async () => list.current.reload());
  expect(toast.error).toHaveBeenCalledWith('فشل التحميل');
  expect(list.current).toMatchObject({ items: ['a'], loading: false });
});
