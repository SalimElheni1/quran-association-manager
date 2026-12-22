import { useCallback, useEffect, useRef, useState } from 'react';
import { toast } from 'react-toastify';
import { error as logError } from '@renderer/utils/logger';

// How long typing must pause before the list is searched.
const SEARCH_DELAY_MS = 300;

const DEFAULT_PAGE_SIZE = 25;

const isSet = (value) =>
  Array.isArray(value) ? value.length > 0 : value !== '' && value !== 'all' && value !== false;

/**
 * A list the main process searches, filters and cuts into pages (students, teachers, users,
 * classes).
 * @param {object} options
 * @param {Function} options.load - asks for one page: ({searchTerm, ...filters, page, limit})
 * @param {string} options.itemsKey - where the answer holds the rows, next to total and totalPages
 * @param {object} options.initialFilters - the list's own filters; '', 'all', false and [] mean
 *   not set. The search box is always there, as `searchTerm`.
 * @param {string} options.errorMessage - shown when the list cannot be loaded
 */
export function usePagedList({ load, itemsKey, initialFilters, errorMessage }) {
  const [items, setItems] = useState([]);
  const [loading, setLoading] = useState(true);
  const [searchTerm, setSearchTerm] = useState('');
  // The search sent to the database: the box's text once typing pauses, so a name typed letter by
  // letter is one request, not one per letter.
  const [searchQuery, setSearchQuery] = useState('');
  const [listFilters, setListFilters] = useState(initialFilters);
  const [currentPage, setCurrentPage] = useState(1);
  const [pageSize, setPageSize] = useState(DEFAULT_PAGE_SIZE);
  const [totalItems, setTotalItems] = useState(0);
  const [totalPages, setTotalPages] = useState(0);
  const source = useRef();
  source.current = { load, itemsKey, errorMessage };

  // A new search or filter shows its first page.
  useEffect(() => {
    const query = searchTerm.trim();
    if (query === searchQuery) return undefined;
    const timer = setTimeout(() => {
      setSearchQuery(query);
      setCurrentPage(1);
    }, SEARCH_DELAY_MS);
    return () => clearTimeout(timer);
  }, [searchTerm, searchQuery]);

  const setFilter = (name, value) => {
    if (name === 'searchTerm') {
      setSearchTerm(value);
      return;
    }
    setListFilters((prev) => ({ ...prev, [name]: value }));
    setCurrentPage(1);
  };

  // Only the latest request's answer is shown: an earlier one that comes back later is dropped.
  const latestRequest = useRef(0);

  const reload = useCallback(async () => {
    const request = ++latestRequest.current;
    setLoading(true);
    try {
      const result = await source.current.load({
        searchTerm: searchQuery,
        ...listFilters,
        page: currentPage,
        limit: pageSize,
      });
      if (request !== latestRequest.current) return;
      setItems(result[source.current.itemsKey]);
      setTotalItems(result.total);
      setTotalPages(result.totalPages);
      // The last row of the last page is gone (deleted): show the last page there is.
      if (result.totalPages > 0 && currentPage > result.totalPages) {
        setCurrentPage(result.totalPages);
      }
    } catch (err) {
      if (request !== latestRequest.current) return;
      logError(`Error fetching ${source.current.itemsKey}:`, err);
      toast.error(source.current.errorMessage);
    } finally {
      if (request === latestRequest.current) setLoading(false);
    }
  }, [searchQuery, listFilters, currentPage, pageSize]);

  useEffect(() => {
    reload();
  }, [reload]);

  const { showDeleted = false, ...others } = listFilters;

  return {
    items,
    loading,
    reload,
    filters: { searchTerm, ...listFilters },
    setFilter,
    showDeleted,
    isFiltered: !!searchTerm || Object.values(others).some(isSet),
    // The number of the first row shown.
    firstNumber: (currentPage - 1) * pageSize + 1,
    // TablePagination's props.
    pagination: {
      currentPage,
      totalPages,
      totalItems,
      pageSize,
      onPageChange: setCurrentPage,
      onPageSizeChange: (newPageSize, newPage) => {
        setPageSize(newPageSize);
        setCurrentPage(newPage);
      },
    },
  };
}
