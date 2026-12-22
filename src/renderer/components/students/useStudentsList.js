import { useCallback, useEffect, useRef, useState } from 'react';
import { toast } from 'react-toastify';
import { error as logError } from '@renderer/utils/logger';

// How long typing must pause before the students list is searched.
const SEARCH_DELAY_MS = 300;

const NO_FILTERS = {
  genderFilter: 'all',
  statusFilter: 'all',
  feeCategoryFilter: 'all',
  minAgeFilter: '',
  maxAgeFilter: '',
  surahIds: [],
  hizbIds: [],
  showDeleted: false,
};

/** The students list: its filters, its page, and the students the database finds for them. */
export function useStudentsList() {
  const [students, setStudents] = useState([]);
  const [loading, setLoading] = useState(true);
  const [searchTerm, setSearchTerm] = useState('');
  // The search sent to the database: the box's text once typing pauses, so a name typed letter by
  // letter is one request, not one per letter.
  const [searchQuery, setSearchQuery] = useState('');
  const [listFilters, setListFilters] = useState(NO_FILTERS);
  const [currentPage, setCurrentPage] = useState(1);
  const [pageSize, setPageSize] = useState(25);
  const [totalStudents, setTotalStudents] = useState(0);
  const [totalPages, setTotalPages] = useState(0);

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

  const fetchStudents = useCallback(async () => {
    const request = ++latestRequest.current;
    setLoading(true);
    try {
      const result = await window.electronAPI.getStudents({
        searchTerm: searchQuery,
        ...listFilters,
        page: currentPage,
        limit: pageSize,
      });
      if (request !== latestRequest.current) return;
      setStudents(result.students);
      setTotalStudents(result.total);
      setTotalPages(result.totalPages);
    } catch (err) {
      if (request !== latestRequest.current) return;
      logError('Error fetching students:', err);
      toast.error('فشل تحميل بيانات الطلاب. يرجى المحاولة مرة أخرى.');
    } finally {
      if (request === latestRequest.current) setLoading(false);
    }
  }, [searchQuery, listFilters, currentPage, pageSize]);

  useEffect(() => {
    fetchStudents();
  }, [fetchStudents]);

  const { showDeleted, surahIds, hizbIds, ...others } = listFilters;
  const isFiltered =
    !!searchTerm ||
    surahIds.length > 0 ||
    hizbIds.length > 0 ||
    Object.values(others).some((value) => value !== '' && value !== 'all');

  return {
    students,
    loading,
    reload: fetchStudents,
    filters: { searchTerm, ...listFilters },
    setFilter,
    isFiltered,
    showDeleted,
    page: { currentPage, pageSize, totalPages, totalItems: totalStudents },
    goToPage: setCurrentPage,
    setPageSize: (newPageSize, newPage) => {
      setPageSize(newPageSize);
      setCurrentPage(newPage);
    },
  };
}
