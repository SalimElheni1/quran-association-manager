import React, { useState, useEffect, useRef } from 'react';
import {
  Table,
  Button,
  Card,
  Row,
  Col,
  Alert,
  Spinner,
  Badge,
  Modal,
  Form,
  InputGroup,
} from 'react-bootstrap';
import { toast } from 'react-toastify';
import SummaryCard from '@renderer/components/financial/SummaryCard';
import TablePagination from '@renderer/components/common/TablePagination';
import ConfirmationModal from '@renderer/components/common/ConfirmationModal';
import ExportModal from '@renderer/components/modals/ExportModal';
import ImportModal from '@renderer/components/modals/ImportModal';
import VoucherPrintModal from '@renderer/components/financial/VoucherPrintModal';
import { usePermissions } from '@renderer/hooks/usePermissions';
import { useAcademicYear } from '@renderer/hooks/useAcademicYear';
import { getAcademicYearString } from '@renderer/utils/academicYear';
import { toLocalISODate } from '@renderer/utils/dates';
import { PERMISSIONS } from '@renderer/utils/permissions';
import ExportIcon from '@renderer/components/icons/ExportIcon';
import SearchIcon from '@renderer/components/icons/SearchIcon';
import PrintIcon from '@renderer/components/icons/PrintIcon';
import EyeIcon from '@renderer/components/icons/EyeIcon';

const studentPaymentFields = [
  { key: 'student_matricule', label: 'رقم التعريفي' },
  { key: 'student_name', label: 'اسم الطالب' },
  { key: 'amount', label: 'المبلغ' },
  { key: 'payment_date', label: 'تاريخ الدفع' },
  { key: 'payment_method', label: 'طريقة الدفع' },
  { key: 'payment_type', label: 'نوع الدفعة' },
  { key: 'class_matricule', label: 'رقم تعريفي الفصل' },
  { key: 'academic_year', label: 'السنة الدراسية' },
  { key: 'receipt_number', label: 'رقم الوصل' },
  { key: 'check_number', label: 'رقم الشيك' },
  { key: 'notes', label: 'ملاحظات' },
  { key: 'sponsor_name', label: 'اسم الكافل' },
  { key: 'sponsor_phone', label: 'هاتف الكافل' },
];

const StudentFeesTab = () => {
  const { hasPermission } = usePermissions();
  const [students, setStudents] = useState([]);
  // `loading` covers the first load only (full spinner); later reloads keep the list, the page
  // and any open dialog on screen and show `refreshing` instead.
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState(null);
  const [feesConfigured, setFeesConfigured] = useState(true);
  const [showChargesModal, setShowChargesModal] = useState(false);
  const [selectedStudent, setSelectedStudent] = useState(null);
  const [showPaymentModal, setShowPaymentModal] = useState(false);
  const [paymentAmount, setPaymentAmount] = useState('');
  const [paymentMethod, setPaymentMethod] = useState('CASH');
  // Payment type removed - system determines automatically
  const [receiptNumber, setReceiptNumber] = useState('');
  const [checkNumber, setCheckNumber] = useState('');
  // The day the money was received: today, or the day of a receipt written earlier.
  const [paymentDate, setPaymentDate] = useState(() => toLocalISODate(new Date()));
  const [paymentHistory, setPaymentHistory] = useState([]);
  const [academicYear, setAcademicYear] = useState(getAcademicYearString());
  const [notes, setNotes] = useState('');
  const [currentPage, setCurrentPage] = useState(1);
  const [itemsPerPage, setItemsPerPage] = useState(10);
  const [paymentStatusFilter, setPaymentStatusFilter] = useState('ALL'); // ALL, PAID, PARTIAL, UNPAID, EXEMPT
  const [searchTerm, setSearchTerm] = useState('');
  const [showExportModal, setShowExportModal] = useState(false);
  const [showImportModal, setShowImportModal] = useState(false);
  const [showGenerateFeesModal, setShowGenerateFeesModal] = useState(false);
  const [forceGeneration, setForceGeneration] = useState(false);
  const [isGeneratingFees, setIsGeneratingFees] = useState(false);
  const [showResetConfirmModal, setShowResetConfirmModal] = useState(false);
  const [isResettingFees, setIsResettingFees] = useState(false);
  const [accounts, setAccounts] = useState([]);
  const [selectedAccountId, setSelectedAccountId] = useState('');
  const [isSavingPayment, setIsSavingPayment] = useState(false);
  const [paymentAction, setPaymentAction] = useState(null);
  const [printReceipt, setPrintReceipt] = useState(null);
  // The academic year a payment is recorded for (the current one, or an earlier year's arrears)
  // and the amount still owed for it.
  const [paymentYear, setPaymentYear] = useState(getAcademicYearString());
  const [paymentBalance, setPaymentBalance] = useState(0);
  // Whether the payment dialog was opened for the current year (not an earlier year's arrears).
  const [paymentForCurrentYear, setPaymentForCurrentYear] = useState(true);
  // Fee group of the student in the details dialog, for students in several age groups.
  const [feeGroup, setFeeGroup] = useState(null);
  const [feeGroupChoice, setFeeGroupChoice] = useState('');
  const [isSavingFeeGroup, setIsSavingFeeGroup] = useState(false);
  // The current academic year as the main process computes it from the configured start month,
  // so the list, balances and payments use the same year as the charges.
  const {
    academicYear: configuredYear,
    loaded: academicYearLoaded,
    reload: reloadAcademicYear,
  } = useAcademicYear();
  const academicYearRef = useRef(academicYear);
  academicYearRef.current = academicYear;

  const loadAccounts = async () => {
    try {
      const accs = await window.electronAPI.getAccounts();
      if (Array.isArray(accs) && accs.length > 0) {
        setAccounts(accs);
        setSelectedAccountId(accs[0].id.toString());
      }
    } catch (err) {
      console.error('[StudentFeesTab] Error loading accounts:', err);
    }
  };

  useEffect(() => {
    if (!academicYearLoaded) return;
    setAcademicYear(configuredYear);
    setCurrentPage(1);
    loadStudents(configuredYear);
  }, [configuredYear, academicYearLoaded]);

  // A tab left open across the start of a new academic year moves on to it: re-check the
  // configured year when the window comes back and every minute (as the financial dashboard does).
  useEffect(() => {
    const recheckYear = () => {
      if (document.visibilityState !== 'hidden') reloadAcademicYear();
    };
    const timer = setInterval(recheckYear, 60 * 1000);
    window.addEventListener('focus', recheckYear);
    document.addEventListener('visibilitychange', recheckYear);
    return () => {
      clearInterval(timer);
      window.removeEventListener('focus', recheckYear);
      document.removeEventListener('visibilitychange', recheckYear);
    };
  }, [reloadAcademicYear]);

  useEffect(() => {
    checkFeesConfiguration();
    loadAccounts();

    // Listen for settings updates to refresh charges
    const handleSettingsUpdated = () => {
      setTimeout(() => {
        loadStudents();
        checkFeesConfiguration();
      }, 1000);
    };

    window.addEventListener('settings-updated', handleSettingsUpdated);

    // Money changed elsewhere (e.g. a fee payment voided from the income list): reload the fees
    const handleFinancialDataChanged = () => loadStudents();
    window.addEventListener('financial-data-changed', handleFinancialDataChanged);

    return () => {
      window.removeEventListener('settings-updated', handleSettingsUpdated);
      window.removeEventListener('financial-data-changed', handleFinancialDataChanged);
    };
  }, []);

  const checkFeesConfiguration = async () => {
    try {
      const res = await window.electronAPI.getSettings();
      const annual = parseFloat(res.settings.annual_fee || 0);
      const monthly = parseFloat(res.settings.standard_monthly_fee || 0);
      setFeesConfigured(annual > 0 || monthly > 0);
    } catch (err) {
      console.error('Failed to check fees configuration:', err);
    }
  };

  // Listen for import completion events to refresh data
  useEffect(() => {
    const handleImportCompleted = (payload) => {
      // Check if student fees data was imported
      if (payload.sheets && payload.sheets.includes('رسوم الطلاب')) {
        loadStudents();
      }
    };

    const unsubscribe = window.electronAPI.onImportCompleted(handleImportCompleted);

    return unsubscribe;
  }, []);

  // Helper functions
  const getStudentPaymentStatus = (student) => {
    const { balance, totalPaid, totalDue, fee_category } = student;

    if (fee_category === 'EXEMPT') {
      return 'EXEMPT';
    }

    if (balance <= 0) {
      return 'PAID';
    }

    if (totalPaid > 0 && totalPaid < totalDue) {
      return 'PARTIAL';
    }

    return 'UNPAID';
  };

  const getStatusBadge = (student) => {
    const status = getStudentPaymentStatus(student);
    const hasCredit = student.totalCredit > 0;

    switch (status) {
      case 'PAID':
        return <Badge bg="success">مدفوع {hasCredit && '+ رصيد'}</Badge>;
      case 'PARTIAL':
        return <Badge bg="warning">جزئياً مدفوع</Badge>;
      case 'UNPAID':
        return <Badge bg="danger">غير مدفوع</Badge>;
      case 'EXEMPT':
        return <Badge bg="secondary">معفى</Badge>;
      default:
        return <Badge bg="secondary">غير محدد</Badge>;
    }
  };

  const isPaymentDisabled = (student) => {
    const status = getStudentPaymentStatus(student);
    return status === 'EXEMPT';
  };

  // Filter students based on search term and payment status filter
  const getFilteredStudents = () => {
    return students.filter((student) => {
      // Search filter - case insensitive search by name
      const matchesSearch =
        searchTerm === '' || student.name.toLowerCase().includes(searchTerm.toLowerCase());

      // Payment status filter
      const status = getStudentPaymentStatus(student);
      let matchesStatus = true;

      switch (paymentStatusFilter) {
        case 'PAID':
          matchesStatus = status === 'PAID';
          break;
        case 'PARTIAL':
          matchesStatus = status === 'PARTIAL';
          break;
        case 'UNPAID':
          matchesStatus = status === 'UNPAID';
          break;
        case 'EXEMPT':
          matchesStatus = status === 'EXEMPT';
          break;
        case 'ARREARS':
          matchesStatus = student.previousYearsBalance > 0;
          break;
        case 'FEE_GROUP':
          matchesStatus = !!student.needsFeeGroupChoice;
          break;
        case 'ALL':
        default:
          matchesStatus = true;
          break;
      }

      return matchesSearch && matchesStatus;
    });
  };

  const loadStudents = async (year = academicYearRef.current) => {
    try {
      setRefreshing(true);
      const studentsWithFees = await window.electronAPI.studentFeesGetAll(year);
      setStudents(studentsWithFees);
      setError(null);
    } catch (err) {
      console.error('[StudentFeesTab] Error loading students:', err);
      setError('تعذر تحميل قائمة رسوم الطلاب. حاول مرة أخرى.');
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  };

  // Get filtered students and pagination
  const filteredStudents = getFilteredStudents();
  const indexOfLastStudent = currentPage * itemsPerPage;
  const indexOfFirstStudent = indexOfLastStudent - itemsPerPage;
  const currentStudents = filteredStudents.slice(indexOfFirstStudent, indexOfLastStudent);
  const totalPages = Math.ceil(filteredStudents.length / itemsPerPage);

  // After a reload the list can be shorter: stay on the same page, or the last one that exists.
  useEffect(() => {
    if (currentPage > Math.max(totalPages, 1)) setCurrentPage(Math.max(totalPages, 1));
  }, [currentPage, totalPages]);

  const handlePageChange = (page) => {
    setCurrentPage(page);
  };

  const handlePageSizeChange = (newPageSize) => {
    setItemsPerPage(newPageSize);
    setCurrentPage(1);
  };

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
        parseInt(feeGroupChoice, 10),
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
        amount: parseFloat(paymentAmount),
        payment_method: paymentMethod,
        payment_type: 'CUSTOM', // Payment type is now automatic
        notes: notes,
        academic_year: paymentYear,
        receipt_number: receiptNumber,
        payment_date: paymentDate,
        ...(selectedAccountId && { account_id: parseInt(selectedAccountId, 10) }),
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

  const handleGenerateFees = () => {
    setShowGenerateFeesModal(true);
  };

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
        loadStudents(); // Refresh the data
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
        loadStudents(); // Refresh the data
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

  if (loading) {
    return (
      <div className="text-center">
        <Spinner animation="border" />
      </div>
    );
  }

  return (
    <>
      {!feesConfigured && (
        <Alert variant="warning" className="mb-3">
          <strong>لم يتم تحديد الرسوم بعد.</strong> يرجى تحديد الرسوم في{' '}
          <Alert.Link href="#/settings">إعدادات الرسوم</Alert.Link>
        </Alert>
      )}
      {error && (
        <Alert variant="danger" onClose={() => setError(null)} dismissible className="mb-3">
          {error}
        </Alert>
      )}
      <Card className="mb-4">
        <Card.Header>
          <Row className="align-items-center">
            <Col>
              <h5 className="mb-0">إدارة رسوم الطلاب</h5>
            </Col>
            <Col xs="auto">
              <div className="d-flex align-items-center gap-2">
                {hasPermission(PERMISSIONS.FINANCIALS_MANAGE) && (
                  <>
                    <Button
                      variant="outline-success"
                      onClick={handleGenerateFees}
                      disabled={isGeneratingFees}
                    >
                      {isGeneratingFees ? 'جاري التوليد...' : '⚡ توليد الرسوم'}
                    </Button>
                    <Button
                      variant="outline-warning"
                      onClick={() => setShowResetConfirmModal(true)}
                      disabled={isResettingFees}
                      title="تحديث رسوم السنة الدراسية الحالية حسب إعدادات الرسوم، دون حذف أي رسم مستحق"
                    >
                      {isResettingFees ? 'جاري إعادة الضبط...' : '🔄 إعادة ضبط الرسوم'}
                    </Button>
                  </>
                )}
                {hasPermission(PERMISSIONS.FINANCIALS_VIEW) && (
                  <Button variant="outline-primary" onClick={() => setShowExportModal(true)}>
                    <ExportIcon className="ms-2" /> تصدير البيانات
                  </Button>
                )}
                <Button variant="primary" onClick={() => loadStudents()} disabled={refreshing}>
                  {refreshing && <Spinner animation="border" size="sm" className="ms-2" />}
                  تحديث
                </Button>
              </div>
            </Col>
          </Row>
        </Card.Header>
        <Card.Body>
          {students.length > 0 && (
            <>
              <Row className="mb-4">
                <SummaryCard
                  title="عدد الطلاب المسددين"
                  value={students.filter((s) => getStudentPaymentStatus(s) === 'PAID').length}
                  variant="success"
                  suffix=""
                />
                <SummaryCard
                  title="الطلاب الذين دفعوا جزئياً"
                  value={students.filter((s) => getStudentPaymentStatus(s) === 'PARTIAL').length}
                  variant="warning"
                  suffix=""
                />
                <SummaryCard
                  title="الطلاب غير المسددين"
                  value={students.filter((s) => getStudentPaymentStatus(s) === 'UNPAID').length}
                  variant="danger"
                  suffix=""
                />
                <SummaryCard
                  title="الطلاب المعفيين"
                  value={students.filter((s) => getStudentPaymentStatus(s) === 'EXEMPT').length}
                  variant="secondary"
                  suffix=""
                />
              </Row>
            </>
          )}
          {students.length === 0 ? (
            <Alert variant="info">لا توجد طلاب لعرضهم.</Alert>
          ) : (
            <>
              {/* Search and Filter Bar */}
              <div className="d-flex gap-3 mb-4 align-items-center">
                <div className="flex-grow-1">
                  <InputGroup className="search-input-group">
                    <InputGroup.Text>
                      <SearchIcon />
                    </InputGroup.Text>
                    <Form.Control
                      type="search"
                      placeholder="البحث بالاسم..."
                      value={searchTerm}
                      onChange={(e) => {
                        setSearchTerm(e.target.value);
                        setCurrentPage(1); // Reset to first page when search changes
                      }}
                    />
                  </InputGroup>
                </div>
                <div style={{ minWidth: '160px' }}>
                  <Form.Select
                    value={paymentStatusFilter}
                    onChange={(e) => {
                      setPaymentStatusFilter(e.target.value);
                      setCurrentPage(1); // Reset to first page when filter changes
                    }}
                    style={{ width: '160px' }}
                    className="filter-select"
                  >
                    <option value="ALL">الجميع</option>
                    <option value="PAID">مدفوع</option>
                    <option value="PARTIAL">جزئياً مدفوع</option>
                    <option value="UNPAID">غير مدفوع</option>
                    <option value="EXEMPT">معفى</option>
                    <option value="ARREARS">عليهم متخلدات سابقة</option>
                    <option value="FEE_GROUP">بحاجة لاختيار فئة الرسوم</option>
                  </Form.Select>
                </div>
              </div>
              <Table responsive striped hover>
                <thead>
                  <tr>
                    <th>الاسم</th>
                    <th>إجمالي المستحق</th>
                    <th>إجمالي المدفوع</th>
                    <th>المبلغ المتبقي</th>
                    <th>الحالة</th>
                    <th>الإجراءات</th>
                  </tr>
                </thead>
                <tbody>
                  {currentStudents.map((student) => (
                    <tr key={student.id}>
                      <td>
                        {student.name}
                        {student.previousYearsBalance > 0 && (
                          <Badge
                            bg="light"
                            text="danger"
                            className="ms-2 border border-danger"
                            title="مبالغ غير مسددة من سنوات دراسية سابقة، غير محتسبة في هذه السنة"
                          >
                            متخلدات سابقة: {student.previousYearsBalance.toFixed(2)} د.ت
                          </Badge>
                        )}
                        {student.needsFeeGroupChoice && (
                          <Badge
                            bg="warning"
                            text="dark"
                            className="ms-2"
                            title="الطالب في فصول من فئات عمرية برسوم مختلفة؛ تطبق الرسوم الأعلى حتى يتم الاختيار من التفاصيل"
                          >
                            اختر فئة الرسوم
                          </Badge>
                        )}
                      </td>
                      <td>{student.totalDue?.toFixed(2) || 0} د.ت</td>
                      <td>{student.totalPaid?.toFixed(2) || 0} د.ت</td>
                      <td>
                        {student.balance >= 0 ? (
                          <span className="text-danger fw-bold">
                            {student.balance?.toFixed(2)} د.ت
                          </span>
                        ) : (
                          <span className="text-success fw-bold">
                            +{Math.abs(student.balance)?.toFixed(2)} د.ت
                          </span>
                        )}
                      </td>
                      <td>{getStatusBadge(student)}</td>
                      <td>
                        <Button
                          size="sm"
                          variant="info"
                          className="me-2"
                          onClick={() => openChargesModal(student)}
                          title="عرض التفاصيل"
                        >
                          <EyeIcon width={16} height={16} />
                        </Button>
                        <Button
                          size="sm"
                          variant="success"
                          disabled={isPaymentDisabled(student)}
                          onClick={() => openPaymentModal(student)}
                        >
                          تسجيل دفعة
                        </Button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </Table>

              <TablePagination
                currentPage={currentPage}
                totalPages={totalPages}
                totalItems={filteredStudents.length}
                pageSize={itemsPerPage}
                onPageChange={handlePageChange}
                onPageSizeChange={handlePageSizeChange}
              />
            </>
          )}
        </Card.Body>
      </Card>

      {/* Payment Modal */}
      <Modal show={showPaymentModal} onHide={() => setShowPaymentModal(false)} size="lg">
        <Modal.Header closeButton>
          <Modal.Title>تسجيل دفعة جديدة</Modal.Title>
        </Modal.Header>
        <Modal.Body>
          {selectedStudent && (
            <div className="mb-4 p-3 bg-light rounded">
              <Row>
                <Col md={6}>
                  <p className="mb-1">
                    <strong>الطالب:</strong> {selectedStudent.name}
                  </p>
                </Col>
                <Col md={6}>
                  <p className="mb-1">
                    <strong>{paymentBalance >= 0 ? 'المبلغ المستحق:' : 'رصيد متاح:'}</strong>{' '}
                    <span
                      className={
                        paymentBalance >= 0 ? 'text-danger fw-bold' : 'text-success fw-bold'
                      }
                    >
                      {Math.abs(paymentBalance || 0).toFixed(2)} د.ت
                    </span>
                  </p>
                </Col>
                <Col md={6}>
                  <p className="mb-1">
                    <strong>السنة الدراسية:</strong> {paymentYear}
                    {paymentYear !== academicYear && (
                      <Badge bg="warning" text="dark" className="ms-2">
                        تسديد متخلدات
                      </Badge>
                    )}
                  </p>
                </Col>
              </Row>
            </div>
          )}

          {selectedStudent && selectedStudent.fee_category === 'SPONSORED' && (
            <Alert variant="info" className="mb-4">
              <h6 className="alert-heading">طالب مكفول</h6>
              <hr />
              <Row>
                <Col md={6}>
                  <strong>اسم الكافل:</strong> {selectedStudent.sponsor_name || 'غير محدد'}
                </Col>
                <Col md={6}>
                  <strong>هاتف الكافل:</strong> {selectedStudent.sponsor_phone || 'غير محدد'}
                </Col>
              </Row>
            </Alert>
          )}

          <Form>
            <Row>
              <Col md={6}>
                <Form.Group className="mb-3">
                  <Form.Label>المبلغ *</Form.Label>
                  <InputGroup>
                    <Form.Control
                      type="number"
                      value={paymentAmount}
                      onChange={(e) => setPaymentAmount(e.target.value)}
                      step="0.01"
                      min="0"
                      required
                    />
                    <InputGroup.Text>د.ت</InputGroup.Text>
                  </InputGroup>
                </Form.Group>
              </Col>
              <Col md={6}>
                <Form.Group className="mb-3">
                  <Form.Label>طريقة الدفع *</Form.Label>
                  <Form.Select
                    value={paymentMethod}
                    onChange={(e) => setPaymentMethod(e.target.value)}
                    required
                  >
                    <option value="CASH">نقدي</option>
                    <option value="CHECK">شيك</option>
                    <option value="TRANSFER">تحويل بنكي</option>
                  </Form.Select>
                </Form.Group>
              </Col>
            </Row>
            <Row>
              <Col md={6}>
                <Form.Group className="mb-3" controlId="fee-payment-date">
                  <Form.Label>تاريخ الدفع *</Form.Label>
                  <Form.Control
                    type="date"
                    value={paymentDate}
                    max={toLocalISODate(new Date())}
                    onChange={(e) => setPaymentDate(e.target.value)}
                    required
                  />
                  <Form.Text className="text-muted">
                    اليوم الذي قُبض فيه المبلغ (تاريخ الوصل)
                  </Form.Text>
                </Form.Group>
              </Col>
            </Row>
            {paymentMethod === 'CHECK' && (
              <Row>
                <Col md={6}>
                  <Form.Group className="mb-3">
                    <Form.Label>رقم الشيك *</Form.Label>
                    <Form.Control
                      type="text"
                      value={checkNumber}
                      onChange={(e) => setCheckNumber(e.target.value)}
                      placeholder="أدخل رقم الشيك"
                      required
                    />
                  </Form.Group>
                </Col>
              </Row>
            )}

            <Row>
              <Col md={6}>
                <Form.Group className="mb-3">
                  <Form.Label>رقم الوصل *</Form.Label>
                  <Form.Control
                    type="text"
                    value={receiptNumber}
                    onChange={(e) => setReceiptNumber(e.target.value)}
                    placeholder="أدخل رقم الوصل"
                    required
                  />
                  <Form.Text className="text-muted">
                    يجب أن يكون رقم الوصل فريداً عبر جميع عمليات الدفع
                  </Form.Text>
                </Form.Group>
              </Col>
              <Col md={6}>
                <Form.Group className="mb-3">
                  <Form.Label>الحساب المالي (الخزينة)</Form.Label>
                  <Form.Select
                    value={selectedAccountId}
                    onChange={(e) => setSelectedAccountId(e.target.value)}
                  >
                    {accounts.map((acc) => (
                      <option key={acc.id} value={acc.id}>
                        {acc.name}
                      </option>
                    ))}
                  </Form.Select>
                </Form.Group>
              </Col>
            </Row>

            <Form.Group className="mb-3">
              <Form.Label>ملاحظات</Form.Label>
              <Form.Control
                as="textarea"
                rows={3}
                value={notes}
                onChange={(e) => setNotes(e.target.value)}
                placeholder="أضف ملاحظات إضافية (اختياري)"
              />
            </Form.Group>
          </Form>

          <hr />
          <h6 className="mb-3">سجل الدفعات السابقة</h6>
          {paymentHistory.length === 0 ? (
            <p className="text-muted">لا توجد دفعات مسجلة لهذا الطالب.</p>
          ) : (
            <Table striped bordered hover responsive size="sm">
              <thead>
                <tr>
                  <th>التاريخ</th>
                  <th>المبلغ</th>
                  <th>الطريقة</th>
                  <th>رقم الوصل</th>
                  <th>الحالة</th>
                  <th>إجراءات</th>
                </tr>
              </thead>
              <tbody>
                {paymentHistory.map((payment) => (
                  <tr key={payment.id}>
                    <td>{payment.payment_date}</td>
                    <td>{Number(payment.amount).toFixed(2)} د.ت</td>
                    <td>{payment.payment_method}</td>
                    <td>{payment.receipt_number || '-'}</td>
                    <td>
                      {payment.voided_at ? (
                        <Badge bg="secondary">ملغاة</Badge>
                      ) : payment.refunded ? (
                        <Badge bg="warning">مسترجع</Badge>
                      ) : (
                        <Badge bg="success">مؤكدة</Badge>
                      )}
                    </td>
                    <td>
                      <Button
                        size="sm"
                        variant="warning"
                        className="me-1"
                        disabled={!!payment.refunded || !!payment.voided_at}
                        onClick={() => handleRefundPayment(payment)}
                        aria-label="استرجاع الدفعة"
                      >
                        استرجاع
                      </Button>
                      <Button
                        size="sm"
                        variant="outline-primary"
                        className="me-1"
                        disabled={!!payment.voided_at}
                        onClick={() =>
                          setPrintReceipt({
                            type: 'INCOME',
                            voucher_number: payment.receipt_number,
                            transaction_date: payment.payment_date,
                            category: 'رسوم الطلاب',
                            amount: payment.amount,
                            payment_method: payment.payment_method,
                            related_person_name: selectedStudent?.name,
                            description: payment.notes || 'رسوم دراسية',
                          })
                        }
                        aria-label="طباعة وصل الدفعة"
                        title="طباعة الوصل"
                      >
                        <PrintIcon width={16} height={16} />
                      </Button>
                      <Button
                        size="sm"
                        variant="danger"
                        disabled={!!payment.refunded || !!payment.voided_at}
                        onClick={() => handleDeletePayment(payment)}
                        aria-label="إلغاء الدفعة"
                        title="إلغاء (تبقى في السجل)"
                      >
                        إلغاء
                      </Button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </Table>
          )}
        </Modal.Body>
        <Modal.Footer>
          <Button variant="secondary" onClick={() => setShowPaymentModal(false)}>
            إلغاء
          </Button>
          <Button
            variant="primary"
            onClick={handleRecordPayment}
            disabled={
              isSavingPayment || !paymentAmount || parseFloat(paymentAmount) <= 0 || !receiptNumber
            }
          >
            {isSavingPayment ? 'جارٍ التسجيل…' : 'تسجيل الدفعة'}
          </Button>
        </Modal.Footer>
      </Modal>

      <ExportModal
        show={showExportModal}
        handleClose={() => setShowExportModal(false)}
        exportType="student-fees"
        fields={studentPaymentFields}
        title="تصدير رسوم الطلاب"
      />

      <ImportModal
        show={showImportModal}
        handleClose={() => setShowImportModal(false)}
        importType="رسوم الطلاب"
        title="استيراد رسوم الطلاب"
      />

      {/* Charges Details Modal */}
      <Modal show={showChargesModal} onHide={() => setShowChargesModal(false)} size="lg">
        <Modal.Header closeButton>
          <Modal.Title>تفاصيل الرسوم</Modal.Title>
        </Modal.Header>
        <Modal.Body>
          {selectedStudent && selectedStudent.balanceSummary && (
            <>
              <div className="mb-4 p-3 bg-light rounded">
                <Row>
                  <Col md={4}>
                    <p className="mb-1">
                      <strong>الطالب:</strong> {selectedStudent.name}
                    </p>
                  </Col>
                  <Col md={4}>
                    <p className="mb-1">
                      <strong>
                        {selectedStudent.balanceSummary.displayLabel} ({academicYear}):
                      </strong>{' '}
                      <span className={selectedStudent.balanceSummary.displayClass}>
                        {selectedStudent.balanceSummary.displayAmount?.toFixed(2) || 0} د.ت
                      </span>
                    </p>
                  </Col>
                  {/* Show credit info only if they have credit */}
                  {selectedStudent.balanceSummary.displayType === 'owed' &&
                    selectedStudent.balanceSummary.totalCredit > 0 && (
                      <Col md={4}>
                        <p className="mb-1">
                          <strong>رصيد متاح:</strong>{' '}
                          <span className="text-success fw-bold">
                            {selectedStudent.balanceSummary.totalCredit?.toFixed(2) || 0} د.ت
                          </span>
                        </p>
                      </Col>
                    )}
                </Row>
              </div>

              {selectedStudent.fee_category === 'SPONSORED' && (
                <Alert variant="info" className="mb-3">
                  <h6 className="alert-heading">طالب مكفول</h6>
                  <hr />
                  <Row>
                    <Col md={6}>
                      <strong>اسم الكافل:</strong> {selectedStudent.sponsor_name || 'غير محدد'}
                    </Col>
                    <Col md={6}>
                      <strong>هاتف الكافل:</strong> {selectedStudent.sponsor_phone || 'غير محدد'}
                    </Col>
                  </Row>
                </Alert>
              )}

              {/* Students in classes of several age groups: which group's fees they pay */}
              {feeGroup?.groups?.length > 1 && (
                <Alert
                  variant={feeGroup.needsChoice ? 'warning' : 'light'}
                  className="mb-3 border"
                  data-section="fee-group"
                >
                  <strong>فئة الرسوم:</strong>{' '}
                  {feeGroup.needsChoice
                    ? 'الطالب في فصول من فئات عمرية برسوم مختلفة. تطبق الرسوم الأعلى حتى تختار الفئة.'
                    : `يدفع الطالب رسوم فئة "${feeGroup.group?.name}".`}
                  <div className="d-flex gap-2 mt-2 align-items-center">
                    <Form.Select
                      aria-label="فئة الرسوم"
                      value={feeGroupChoice}
                      onChange={(e) => setFeeGroupChoice(e.target.value)}
                      style={{ maxWidth: '420px' }}
                    >
                      {feeGroup.groups.map((g) => (
                        <option key={g.id} value={g.id}>
                          {g.name} — سنوي {Number(g.annualFee).toFixed(2)} / شهري{' '}
                          {Number(g.monthlyFee).toFixed(2)} د.ت
                        </option>
                      ))}
                    </Form.Select>
                    <Button
                      variant="primary"
                      size="sm"
                      onClick={handleSaveFeeGroup}
                      disabled={
                        isSavingFeeGroup ||
                        (!feeGroup.needsChoice &&
                          String(feeGroup.chosenGroupId ?? '') === feeGroupChoice)
                      }
                    >
                      {isSavingFeeGroup ? 'جارٍ الحفظ…' : 'حفظ فئة الرسوم'}
                    </Button>
                  </div>
                  <small className="text-muted d-block mt-1">
                    يطبق على رسوم هذه السنة غير المدفوعة وعلى الفواتير القادمة.
                  </small>
                </Alert>
              )}

              {/* Show credit alert for students with credit */}
              {selectedStudent.balanceSummary.totalCredit > 0 &&
                selectedStudent.balanceSummary.displayType === 'owed' && (
                  <Alert variant="info" className="mb-3">
                    <strong>رصيد مدفوع مسبقاً:</strong>{' '}
                    {selectedStudent.balanceSummary.totalCredit.toFixed(2)} د.ت
                    <br />
                    <small>سيتم تطبيق هذا الرصيد تلقائياً على الرسوم القادمة</small>
                  </Alert>
                )}

              {selectedStudent.balanceSummary.charges &&
              selectedStudent.balanceSummary.charges.length > 0 ? (
                <div style={{ maxHeight: '400px', overflowY: 'auto' }}>
                  <Table striped bordered hover>
                    <thead
                      style={{ position: 'sticky', top: 0, backgroundColor: 'white', zIndex: 1 }}
                    >
                      <tr>
                        <th>النوع</th>
                        <th>الوصف</th>
                        <th>المبلغ</th>
                        <th>المدفوع</th>
                        <th>المتبقي</th>
                        <th>الحالة</th>
                      </tr>
                    </thead>
                    <tbody>
                      {selectedStudent.balanceSummary.charges
                        .filter((charge) => charge.fee_type !== 'CREDIT')
                        .map((charge) => {
                          const remaining = charge.amount - charge.amount_paid;
                          const statusVariant =
                            charge.status === 'PAID'
                              ? 'success'
                              : charge.status === 'PARTIALLY_PAID'
                                ? 'warning'
                                : 'danger';
                          const statusLabel =
                            charge.status === 'PAID'
                              ? 'مدفوع'
                              : charge.status === 'PARTIALLY_PAID'
                                ? 'جزئياً'
                                : 'غير مدفوع';
                          return (
                            <tr key={charge.id}>
                              <td>{charge.fee_type === 'ANNUAL' ? 'سنوي' : 'شهري'}</td>
                              <td>{charge.description}</td>
                              <td>{(charge.amount?.toFixed(2) || 0) + ' د.ت'}</td>
                              <td>{charge.amount_paid?.toFixed(2)} د.ت</td>
                              <td
                                className={remaining > 0 ? 'text-danger fw-bold' : 'text-success'}
                              >
                                {remaining > 0 ? remaining?.toFixed(2) + ' د.ت' : '-'}
                              </td>
                              <td>
                                <Badge bg={statusVariant}>{statusLabel}</Badge>
                              </td>
                            </tr>
                          );
                        })}
                    </tbody>
                    <tfoot>
                      <tr
                        className="table-secondary"
                        style={{ position: 'sticky', bottom: 0, zIndex: 1 }}
                      >
                        <td colSpan="2" className="text-end fw-bold">
                          المجموع:
                        </td>
                        <td className="fw-bold">
                          {selectedStudent.balanceSummary.totalDue?.toFixed(2)} د.ت
                        </td>
                        <td className="fw-bold">
                          {selectedStudent.balanceSummary.totalPaid?.toFixed(2)} د.ت
                        </td>
                        <td
                          className={`fw-bold ${selectedStudent.balanceSummary.balance >= 0 ? 'text-danger' : 'text-success'}`}
                        >
                          {selectedStudent.balanceSummary.balance?.toFixed(2)} د.ت
                        </td>
                        <td></td>
                      </tr>
                    </tfoot>
                  </Table>
                </div>
              ) : (
                <Alert variant="info">لا توجد رسوم لهذا الطالب.</Alert>
              )}

              {/* Earlier years' unpaid balances: shown apart, never counted in this year */}
              {selectedStudent.balanceSummary.previousYears?.length > 0 && (
                <div className="mt-4" data-section="previous-years-arrears">
                  <h6 className="text-danger mb-1">
                    متخلدات السنوات السابقة:{' '}
                    {selectedStudent.balanceSummary.previousYearsBalance?.toFixed(2)} د.ت
                  </h6>
                  <small className="text-muted d-block mb-3">
                    مبالغ غير مسددة من سنوات دراسية سابقة، لا تُحتسب ضمن رسوم السنة الحالية.
                  </small>
                  {selectedStudent.balanceSummary.previousYears.map((year) => (
                    <Card key={year.academicYear} className="mb-3 border-danger">
                      <Card.Header className="d-flex justify-content-between align-items-center">
                        <span>
                          <strong>السنة الدراسية {year.academicYear}</strong> — المتبقي:{' '}
                          <span className="text-danger fw-bold">{year.balance.toFixed(2)} د.ت</span>
                        </span>
                        <Button
                          size="sm"
                          variant="outline-danger"
                          disabled={isPaymentDisabled(selectedStudent)}
                          onClick={() => {
                            setShowChargesModal(false);
                            openPaymentModal(selectedStudent, year.academicYear, year.balance);
                          }}
                        >
                          تسديد متخلدات {year.academicYear}
                        </Button>
                      </Card.Header>
                      <Table size="sm" className="mb-0">
                        <thead>
                          <tr>
                            <th>الوصف</th>
                            <th>المبلغ</th>
                            <th>المدفوع</th>
                            <th>المتبقي</th>
                          </tr>
                        </thead>
                        <tbody>
                          {year.charges
                            .filter(
                              (charge) =>
                                charge.fee_type !== 'CREDIT' && charge.amount > charge.amount_paid,
                            )
                            .map((charge) => (
                              <tr key={charge.id}>
                                <td>{charge.description}</td>
                                <td>{charge.amount?.toFixed(2)} د.ت</td>
                                <td>{charge.amount_paid?.toFixed(2)} د.ت</td>
                                <td className="text-danger fw-bold">
                                  {(charge.amount - charge.amount_paid).toFixed(2)} د.ت
                                </td>
                              </tr>
                            ))}
                        </tbody>
                      </Table>
                    </Card>
                  ))}
                </div>
              )}
            </>
          )}
        </Modal.Body>
        <Modal.Footer>
          <Button variant="secondary" onClick={() => setShowChargesModal(false)}>
            إغلاق
          </Button>
        </Modal.Footer>
      </Modal>

      {/* Generate Fees Modal */}
      <Modal show={showGenerateFeesModal} onHide={() => setShowGenerateFeesModal(false)}>
        <Modal.Header closeButton>
          <Modal.Title>توليد رسوم الطلاب</Modal.Title>
        </Modal.Header>
        <Modal.Body>
          <Alert variant="info">
            سيتم توليد الرسوم السنوية والشهرية للطلاب المسجلين للسنة الدراسية الحالية.
          </Alert>
          <Form>
            <Form.Group className="mb-3">
              <Form.Label>السنة الدراسية</Form.Label>
              <Form.Control type="text" value={configuredYear} readOnly />
              <Form.Text className="text-muted">
                تُولَّد الرسوم للسنة الدراسية الحالية فقط، وتنتقل السنة الدراسية تلقائياً في شهر
                بدايتها المحدد في الإعدادات.
              </Form.Text>
            </Form.Group>
            <Form.Group className="mb-3">
              <Form.Check
                type="checkbox"
                label="إعادة التوليد حتى لو كانت الرسوم موجودة مسبقاً"
                checked={forceGeneration}
                onChange={(e) => setForceGeneration(e.target.checked)}
              />
              <Form.Text className="text-muted">
                استخدم هذا الخيار بحذر - قد يؤدي إلى إنشاء رسوم مكررة
              </Form.Text>
            </Form.Group>
          </Form>
        </Modal.Body>
        <Modal.Footer>
          <Button variant="secondary" onClick={() => setShowGenerateFeesModal(false)}>
            إلغاء
          </Button>
          <Button variant="success" onClick={handleConfirmGenerateFees}>
            توليد الرسوم
          </Button>
        </Modal.Footer>
      </Modal>

      {/* Reset Fees Confirmation Modal */}
      <Modal show={showResetConfirmModal} onHide={() => setShowResetConfirmModal(false)}>
        <Modal.Header closeButton>
          <Modal.Title>تأكيد إعادة ضبط الرسوم</Modal.Title>
        </Modal.Header>
        <Modal.Body>
          <Alert variant="info">
            تُحدَّث رسوم السنة الدراسية الحالية ({configuredYear}) حسب إعدادات الرسوم الحالية.
          </Alert>
          <p>لكل طالب نشط غير معفى من الرسوم:</p>
          <ul>
            <li>تُنشأ الرسوم السنوية إن لم تكن موجودة.</li>
            <li>يُعدَّل مبلغ الرسوم السنوية إن تغيّر ولم يُدفع منها شيء.</li>
            <li>يُعاد احتساب رسوم الشهر الحالي إن لم يُدفع منها شيء.</li>
          </ul>
          <p>ويُحذف الرسم المكرر (نفس الشهر أو نفس السنة مرتين) إن لم يُدفع منه شيء.</p>
          <p className="text-muted mb-0">
            لا يتغيّر أي رسم دُفع منه شيء، ولا رسوم الأشهر والسنوات السابقة، ولا رسوم الطلاب غير
            النشطين.
          </p>
        </Modal.Body>
        <Modal.Footer>
          <Button variant="secondary" onClick={() => setShowResetConfirmModal(false)}>
            إلغاء
          </Button>
          <Button variant="warning" onClick={handleResetFees} disabled={isResettingFees}>
            {isResettingFees ? 'جاري إعادة الضبط...' : 'تأكيد إعادة الضبط'}
          </Button>
        </Modal.Footer>
      </Modal>

      <ConfirmationModal
        show={!!paymentAction}
        handleClose={() => setPaymentAction(null)}
        handleConfirm={confirmPaymentAction}
        title={paymentAction?.kind === 'refund' ? 'تأكيد استرجاع الدفعة' : 'تأكيد إلغاء الدفعة'}
        body={
          paymentAction ? (
            <>
              <p className="mb-2">
                {paymentAction.kind === 'refund'
                  ? 'هل أنت متأكد من استرجاع هذه الدفعة؟ سيتم عكس الأرصدة والرسوم وتسجيل حركة استرجاع.'
                  : 'هل أنت متأكد من إلغاء هذه الدفعة؟ سيتم عكس كل الأرصدة والرسوم، وتبقى الدفعة في السجل مع علامة «ملغاة».'}
              </p>
              <p className="mb-0">
                <strong>رقم الوصل:</strong> {paymentAction.payment.receipt_number || '-'}{' '}
                <span className="mx-2">|</span>
                <strong>المبلغ:</strong> {Number(paymentAction.payment.amount).toFixed(2)} د.ت
              </p>
            </>
          ) : null
        }
        confirmVariant={paymentAction?.kind === 'refund' ? 'warning' : 'danger'}
        confirmText={paymentAction?.kind === 'refund' ? 'نعم، استرجاع' : 'نعم، إلغاء'}
      />

      <VoucherPrintModal
        show={!!printReceipt}
        transaction={printReceipt}
        onHide={() => setPrintReceipt(null)}
      />
    </>
  );
};

export default StudentFeesTab;
