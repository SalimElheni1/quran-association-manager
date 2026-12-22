import React, { useState, useEffect, useRef } from 'react';
import { Button, Card, Row, Col, Alert, Spinner, Form, InputGroup } from 'react-bootstrap';
import TablePagination from '@renderer/components/common/TablePagination';
import ExportModal from '@renderer/components/modals/ExportModal';
import { usePermissions } from '@renderer/hooks/usePermissions';
import { useAcademicYear } from '@renderer/hooks/useAcademicYear';
import { getAcademicYearString } from '@renderer/utils/academicYear';
import { PERMISSIONS } from '@renderer/utils/permissions';
import ExportIcon from '@renderer/components/icons/ExportIcon';
import SearchIcon from '@renderer/components/icons/SearchIcon';
import { filterStudents } from './studentFees/feeStatus';
import { useFeeCharges } from './studentFees/useFeeCharges';
import { useFeePayment } from './studentFees/useFeePayment';
import { useFeeTools } from './studentFees/useFeeTools';
import FeeChargesModal from './studentFees/FeeChargesModal';
import FeePaymentModal from './studentFees/FeePaymentModal';
import FeeStatusSummary from './studentFees/FeeStatusSummary';
import FeeToolsModals from './studentFees/FeeToolsModals';
import StudentFeesTable from './studentFees/StudentFeesTable';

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
  const [academicYear, setAcademicYear] = useState(getAcademicYearString());
  const [currentPage, setCurrentPage] = useState(1);
  const [itemsPerPage, setItemsPerPage] = useState(10);
  const [paymentStatusFilter, setPaymentStatusFilter] = useState('ALL'); // ALL, PAID, PARTIAL, UNPAID, EXEMPT
  const [searchTerm, setSearchTerm] = useState('');
  const [showExportModal, setShowExportModal] = useState(false);
  // The current academic year as the main process computes it from the configured start month,
  // so the list, balances and payments use the same year as the charges.
  const {
    academicYear: configuredYear,
    loaded: academicYearLoaded,
    reload: reloadAcademicYear,
  } = useAcademicYear();
  const academicYearRef = useRef(academicYear);
  academicYearRef.current = academicYear;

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

  const payment = useFeePayment({ academicYear, reloadAcademicYear });
  const charges = useFeeCharges(academicYear);
  const tools = useFeeTools({ configuredYear, onDone: () => loadStudents() });

  // Get filtered students and pagination
  const filteredStudents = filterStudents(students, { searchTerm, paymentStatusFilter });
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
                      onClick={tools.generation.open}
                      disabled={tools.generation.isRunning}
                    >
                      {tools.generation.isRunning ? 'جاري التوليد...' : '⚡ توليد الرسوم'}
                    </Button>
                    <Button
                      variant="outline-warning"
                      onClick={tools.reset.open}
                      disabled={tools.reset.isRunning}
                      title="تحديث رسوم السنة الدراسية الحالية حسب إعدادات الرسوم، دون حذف أي رسم مستحق"
                    >
                      {tools.reset.isRunning ? 'جاري إعادة الضبط...' : '🔄 إعادة ضبط الرسوم'}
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
          {students.length > 0 && <FeeStatusSummary students={students} />}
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
              <StudentFeesTable
                students={currentStudents}
                onShowCharges={charges.open}
                onPay={(student) => payment.open(student)}
              />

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

      <FeePaymentModal payment={payment} academicYear={academicYear} />

      <ExportModal
        show={showExportModal}
        handleClose={() => setShowExportModal(false)}
        exportType="student-fees"
        fields={studentPaymentFields}
        title="تصدير رسوم الطلاب"
      />

      <FeeChargesModal
        charges={charges}
        academicYear={academicYear}
        onPayArrears={(student, year) => payment.open(student, year.academicYear, year.balance)}
      />

      <FeeToolsModals tools={tools} />
    </>
  );
};

export default StudentFeesTab;
