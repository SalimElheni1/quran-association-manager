import { useState } from 'react';
import { toast } from 'react-toastify';

/**
 * «توليد الرسوم» and «إعادة ضبط الرسوم», each behind its confirmation.
 * @param {object} options
 * @param {string} options.configuredYear - the current academic year, the only one billed
 * @param {Function} options.onDone - reloads the list
 */
export function useFeeTools({ configuredYear, onDone }) {
  const [showGenerateFeesModal, setShowGenerateFeesModal] = useState(false);
  const [forceGeneration, setForceGeneration] = useState(false);
  const [isGeneratingFees, setIsGeneratingFees] = useState(false);
  const [showResetConfirmModal, setShowResetConfirmModal] = useState(false);
  const [isResettingFees, setIsResettingFees] = useState(false);

  const handleConfirmGenerateFees = async () => {
    try {
      setIsGeneratingFees(true);
      setShowGenerateFeesModal(false);

      // Only the current academic year is billed; the main process refuses any other.
      const result = await window.electronAPI.studentFeesGenerateAllCharges(
        configuredYear,
        forceGeneration,
      );

      if (result.success) {
        toast.success(result.message);
        onDone();
      } else {
        toast.error(result.message);
      }
    } catch (err) {
      const errorMessage = err.message || 'فشل في توليد الرسوم.';
      toast.error(errorMessage);
    } finally {
      setIsGeneratingFees(false);
    }
  };

  const handleResetFees = async () => {
    try {
      setIsResettingFees(true);
      setShowResetConfirmModal(false);

      const result = await window.electronAPI.studentFeesResetCharges();

      if (result.success) {
        toast.success(result.message);
        onDone();
      } else {
        toast.error(result.message);
      }
    } catch (err) {
      const errorMessage = err.message || 'فشل في إعادة ضبط الرسوم.';
      toast.error(errorMessage);
    } finally {
      setIsResettingFees(false);
    }
  };

  return {
    configuredYear,
    generation: {
      show: showGenerateFeesModal,
      open: () => setShowGenerateFeesModal(true),
      close: () => setShowGenerateFeesModal(false),
      force: forceGeneration,
      setForce: setForceGeneration,
      confirm: handleConfirmGenerateFees,
      isRunning: isGeneratingFees,
    },
    reset: {
      show: showResetConfirmModal,
      open: () => setShowResetConfirmModal(true),
      close: () => setShowResetConfirmModal(false),
      confirm: handleResetFees,
      isRunning: isResettingFees,
    },
  };
}
