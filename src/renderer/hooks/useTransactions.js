import { useState, useEffect, useCallback } from 'react';
import { error as logError } from '@renderer/utils/logger';

/**
 * Custom hook for managing transactions with pagination support
 * @param {Object} filters - Filter criteria for transactions
 * @param {number} filters.page - Page number (optional, enables pagination)
 * @param {number} filters.limit - Items per page (optional, enables pagination)
 * @returns {Object} - transactions, loading, error (true when the list could not be loaded),
 *   refresh function, pagination data, kinds (what the list can be filtered by)
 */
export function useTransactions(filters = {}) {
  const [transactions, setTransactions] = useState([]);
  const [pagination, setPagination] = useState(null);
  const [kinds, setKinds] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(false);

  const fetchTransactions = useCallback(async () => {
    setLoading(true);
    try {
      const data = await window.electronAPI.getTransactions(filters);
      setError(false);

      // Check if pagination is enabled
      if (data && typeof data === 'object' && data.transactions) {
        setTransactions(data.transactions);
        setPagination({
          total: data.total,
          page: data.page,
          limit: data.limit,
          totalPages: data.totalPages,
        });
        setKinds(data.kinds || []);
      } else {
        // Fallback for simple array response (backwards compatibility)
        setTransactions(Array.isArray(data) ? data : []);
        setPagination(null);
      }
    } catch (err) {
      logError('Error fetching transactions:', err);
      setTransactions([]);
      setPagination(null);
      setError(true);
    } finally {
      setLoading(false);
    }
  }, [
    filters.type,
    filters.category,
    filters.incomeType,
    filters.startDate,
    filters.endDate,
    filters.accountId,
    filters.searchTerm,
    filters.page,
    filters.limit,
    filters.showVoided,
  ]);

  useEffect(() => {
    fetchTransactions();
  }, [fetchTransactions]);

  return {
    transactions,
    pagination,
    kinds,
    loading,
    error,
    refresh: fetchTransactions,
  };
}
