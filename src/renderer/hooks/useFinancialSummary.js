import { useState, useEffect, useCallback } from 'react';
import { error as logError } from '@renderer/utils/logger';

/**
 * Custom hook for financial summary data
 * @param {Object} period - Period with startDate and endDate
 * @returns {Object} - summary, loading, error (true when the summary could not be loaded),
 *   refresh function
 */
export function useFinancialSummary(period) {
  const [summary, setSummary] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(false);

  const fetchSummary = useCallback(async () => {
    if (!period || !period.startDate || !period.endDate) {
      setLoading(false);
      return;
    }

    setLoading(true);
    try {
      const data = await window.electronAPI.getFinancialSummary(period);

      // Filter out specific payment type categories that shouldn't appear in "المداخيل حسب نوع المدخول"
      // These are covered under "رسوم الطلاب" category
      const filteredIncomeByCategory =
        data.incomeByCategory?.filter((cat) => !['ANNUAL', 'MONTHLY'].includes(cat.category)) || [];

      setSummary({
        ...data,
        incomeByCategory: filteredIncomeByCategory,
      });
      setError(false);
    } catch (err) {
      logError('Failed to fetch financial summary:', err);
      // Zero totals would read as a period without money.
      setSummary(null);
      setError(true);
    } finally {
      setLoading(false);
    }
  }, [period?.startDate, period?.endDate]);

  useEffect(() => {
    fetchSummary();
  }, [fetchSummary]);

  return {
    summary,
    loading,
    error,
    refresh: fetchSummary,
  };
}
