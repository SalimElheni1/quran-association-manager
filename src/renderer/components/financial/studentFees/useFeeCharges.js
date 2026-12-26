import { useState } from 'react';
import { toast } from 'react-toastify';

/**
 * The details dialog of the student fees tab: a student's charges of the year, earlier years'
 * arrears, and the choice of fee group for a student in several age groups.
 * @param {string} academicYear - the current academic year
 */
export function useFeeCharges(academicYear) {
  const [showChargesModal, setShowChargesModal] = useState(false);
  const [selectedStudent, setSelectedStudent] = useState(null);
  // Fee group of the student in the details dialog, for students in several age groups.
  const [feeGroup, setFeeGroup] = useState(null);
  const [feeGroupChoice, setFeeGroupChoice] = useState('');
  const [isSavingFeeGroup, setIsSavingFeeGroup] = useState(false);

  const openChargesModal = async (student) => {
    const [balanceSummary, group] = await Promise.all([
      window.electronAPI.studentFeesGetBalanceSummary(student.id, academicYear),
      window.electronAPI.studentFeesGetFeeGroup(student.id),
    ]);
    setSelectedStudent({ ...student, balanceSummary });
    setFeeGroup(group);
    setFeeGroupChoice(group?.group?.id ? String(group.group.id) : '');
    setShowChargesModal(true);
  };

  const handleSaveFeeGroup = async () => {
    if (!selectedStudent || !feeGroupChoice || isSavingFeeGroup) return;
    try {
      setIsSavingFeeGroup(true);
      await window.electronAPI.studentFeesSetFeeGroup(
        selectedStudent.id,
        Number.parseInt(feeGroupChoice, 10),
      );
      toast.success('تم حفظ فئة الرسوم وتحديث رسوم السنة غير المدفوعة');
      // The list reloads on this event.
      window.dispatchEvent(new Event('financial-data-changed'));
      await openChargesModal(selectedStudent);
    } catch (err) {
      toast.error(err.message || 'فشل في حفظ فئة الرسوم');
    } finally {
      setIsSavingFeeGroup(false);
    }
  };

  return {
    show: showChargesModal,
    student: selectedStudent,
    open: openChargesModal,
    close: () => setShowChargesModal(false),
    feeGroup,
    feeGroupChoice,
    setFeeGroupChoice,
    saveFeeGroup: handleSaveFeeGroup,
    isSavingFeeGroup,
  };
}
