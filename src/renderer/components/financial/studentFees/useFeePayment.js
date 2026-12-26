import { useEffect, useState } from 'react';
import { toast } from 'react-toastify';
import { getAcademicYearString } from '@renderer/utils/academicYear';
import { toLocalISODate } from '@renderer/utils/dates';

/**
 * The payment dialog of the student fees tab: its form, the student's payments of the year, and
 * voiding or refunding one of them.
 * @param {object} options
 * @param {string} options.academicYear - the current academic year
 * @param {Function} options.reloadAcademicYear - reads it again (see useAcademicYear)
 */
export function useFeePayment({ academicYear, reloadAcademicYear }) {
  const [selectedStudent, setSelectedStudent] = useState(null);
  const [paymentAmount, setPaymentAmount] = useState('');
  const [paymentMethod, setPaymentMethod] = useState('CASH');
  const [receiptNumber, setReceiptNumber] = useState('');
  const [checkNumber, setCheckNumber] = useState('');
  // The day the money was received: today, or the day of a receipt written earlier.
  const [paymentDate, setPaymentDate] = useState(() => toLocalISODate(new Date()));
  const [paymentHistory, setPaymentHistory] = useState([]);
  const [notes, setNotes] = useState('');
  const [accounts, setAccounts] = useState([]);
  const [selectedAccountId, setSelectedAccountId] = useState('');
  const [isSavingPayment, setIsSavingPayment] = useState(false);
  const [paymentAction, setPaymentAction] = useState(null);
  // The academic year a payment is recorded for (the current one, or an earlier year's arrears)
  // and the amount still owed for it.
  const [paymentYear, setPaymentYear] = useState(getAcademicYearString());
  const [paymentBalance, setPaymentBalance] = useState(0);
  // Whether the payment dialog was opened for the current year (not an earlier year's arrears).
  const [paymentForCurrentYear, setPaymentForCurrentYear] = useState(true);
  const [showPaymentModal, setShowPaymentModal] = useState(false);

  const loadAccounts = async () => {
    try {
      const accs = await window.electronAPI.getAccounts();
      if (Array.isArray(accs) && accs.length > 0) {
        setAccounts(accs);
        setSelectedAccountId(accs[0].id.toString());
      }
    } catch (err) {
      console.error('[useFeePayment] Error loading accounts:', err);
    }
  };

  useEffect(() => {
    void loadAccounts();
  }, []);

  const openPaymentModal = async (student, year = academicYear, balance = student.balance) => {
    setSelectedStudent(student);
    setPaymentYear(year);
    setPaymentForCurrentYear(year === academicYear);
    setPaymentBalance(balance);
    setPaymentDate(toLocalISODate(new Date()));
    // A new form for each student: nothing typed for a previous one (then cancelled) is kept.
    setPaymentAmount('');
    setPaymentMethod('CASH');
    setReceiptNumber('');
    setCheckNumber('');
    setNotes('');
    const history = await window.electronAPI.studentFeesGetPaymentHistory(student.id, year);
    setPaymentHistory(history);
    setShowPaymentModal(true);
  };

  const handleRecordPayment = async () => {
    if (!selectedStudent || !paymentAmount || !receiptNumber || !paymentDate) {
      toast.error('يرجى ملء جميع الحقول الإلزامية.');
      return;
    }
    if (isSavingPayment) return;

    try {
      setIsSavingPayment(true);
      // The academic year may have changed since the dialog opened (1 September passed): a
      // payment for the current year then goes to the new one, after the user saw its balance.
      if (paymentForCurrentYear) {
        const latest = await reloadAcademicYear();
        if (latest && latest.academicYear !== paymentYear) {
          setPaymentYear(latest.academicYear);
          await refreshPaymentHistory(selectedStudent, latest.academicYear);
          toast.warn(
            `بدأت سنة دراسية جديدة (${latest.academicYear}). راجع المبلغ المستحق ثم أعد تسجيل الدفعة.`,
          );
          return;
        }
      }
      const paymentDetails = {
        student_id: selectedStudent.id,
        amount: Number.parseFloat(paymentAmount),
        payment_method: paymentMethod,
        payment_type: 'CUSTOM', // Payment type is now automatic
        notes: notes,
        academic_year: paymentYear,
        receipt_number: receiptNumber,
        payment_date: paymentDate,
        ...(selectedAccountId && { account_id: Number.parseInt(selectedAccountId, 10) }),
        ...(paymentMethod === 'CHECK' && checkNumber && { check_number: checkNumber }),
        ...(selectedStudent.fee_category === 'SPONSORED' && {
          sponsor_name: selectedStudent.sponsor_name,
          sponsor_phone: selectedStudent.sponsor_phone,
        }),
      };

      await window.electronAPI.studentFeesRecordPayment(paymentDetails);

      toast.success('تم تسجيل الدفعة بنجاح');
      window.dispatchEvent(new Event('financial-data-changed'));
      setShowPaymentModal(false);
      // Reset all form fields
      setPaymentAmount('');
      setPaymentMethod('CASH');
      setReceiptNumber('');
      setCheckNumber('');
      setNotes('');
      // The list reloads on the financial-data-changed event.
    } catch (err) {
      const errorMessage = err.message || 'فشل في تسجيل الدفعة. يرجى المحاولة مرة أخرى.';
      toast.error(errorMessage);
    } finally {
      setIsSavingPayment(false);
    }
  };

  // Reloads the payment dialog's history and balance for the year the dialog shows (the current
  // year, or an earlier year whose arrears are being paid).
  const refreshPaymentHistory = async (student, year = paymentYear) => {
    try {
      const [history, summary] = await Promise.all([
        window.electronAPI.studentFeesGetPaymentHistory(student.id, year),
        window.electronAPI.studentFeesGetBalanceSummary(student.id, year),
      ]);
      setPaymentHistory(history || []);
      if (summary && typeof summary.balance === 'number') setPaymentBalance(summary.balance);
    } catch (err) {
      toast.error('فشل في تحميل سجل الدفعات');
    }
  };

  const handleDeletePayment = (payment) => {
    setPaymentAction({ kind: 'delete', payment });
  };

  const handleRefundPayment = (payment) => {
    setPaymentAction({ kind: 'refund', payment });
  };

  const confirmPaymentAction = async () => {
    if (!paymentAction) return;
    const { kind, payment } = paymentAction;

    try {
      if (kind === 'delete') {
        await window.electronAPI.studentFeesDeletePayment(payment.id);
        toast.success('تم إلغاء الدفعة بنجاح');
      } else {
        await window.electronAPI.studentFeesRefundPayment(payment.id);
        toast.success('تم استرجاع الدفعة بنجاح');
      }
      // The list reloads on this event.
      window.dispatchEvent(new Event('financial-data-changed'));
      if (selectedStudent) {
        await refreshPaymentHistory(selectedStudent);
      }
    } catch (err) {
      toast.error(err.message || 'فشلت العملية. يرجى المحاولة مرة أخرى.');
    } finally {
      setPaymentAction(null);
    }
  };

  return {
    show: showPaymentModal,
    student: selectedStudent,
    open: openPaymentModal,
    close: () => setShowPaymentModal(false),
    year: paymentYear,
    balance: paymentBalance,
    history: paymentHistory,
    accounts,
    form: {
      paymentAmount,
      setPaymentAmount,
      paymentMethod,
      setPaymentMethod,
      paymentDate,
      setPaymentDate,
      checkNumber,
      setCheckNumber,
      receiptNumber,
      setReceiptNumber,
      selectedAccountId,
      setSelectedAccountId,
      notes,
      setNotes,
    },
    record: handleRecordPayment,
    isSaving: isSavingPayment,
    action: paymentAction,
    askToVoid: handleDeletePayment,
    askToRefund: handleRefundPayment,
    cancelAction: () => setPaymentAction(null),
    confirmAction: confirmPaymentAction,
  };
}
