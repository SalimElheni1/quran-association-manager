import React, { useState, useEffect, useCallback, useRef } from 'react';
import { Table, Button, Spinner, Badge, Form, InputGroup, Tabs, Tab } from 'react-bootstrap';
import { toast } from 'react-toastify';
import StudentFormModal from '@renderer/components/StudentFormModal';
import ExportModal from '@renderer/components/modals/ExportModal';
import ImportModal from '@renderer/components/modals/ImportModal';
import ConfirmationModal from '@renderer/components/common/ConfirmationModal';
import StudentDetailsModal from '@renderer/components/StudentDetailsModal';
import SelectionModal from '@renderer/components/SelectionModal';
import TablePagination from '@renderer/components/common/TablePagination';
import '@renderer/styles/StudentsPage.css';
import { error as logError } from '@renderer/utils/logger';
import PlusIcon from '@renderer/components/icons/PlusIcon';
import SearchIcon from '@renderer/components/icons/SearchIcon';
import EditIcon from '@renderer/components/icons/EditIcon';
import TrashIcon from '@renderer/components/icons/TrashIcon';
import EyeIcon from '@renderer/components/icons/EyeIcon';
import { usePermissions } from '@renderer/hooks/usePermissions';
import { PERMISSIONS } from '@renderer/utils/permissions';
import ExportIcon from '@renderer/components/icons/ExportIcon';
import ImportIcon from '@renderer/components/icons/ImportIcon';
import RestoreIcon from '@renderer/components/icons/RestoreIcon';
import ShowDeletedSwitch from '@renderer/components/common/ShowDeletedSwitch';
import { calculateAge } from '@renderer/utils/age';

const studentsAdultFields = [
  { key: 'matricule', label: 'الرقم التعريفي' },
  { key: 'name', label: 'الاسم واللقب' },
  { key: 'national_id', label: 'رقم الهوية' },
  { key: 'date_of_birth', label: 'تاريخ الميلاد' },
  { key: 'gender', label: 'الجنس' },
  { key: 'address', label: 'العنوان' },
  { key: 'contact_info', label: 'رقم الهاتف' },
  { key: 'email', label: 'البريد الإلكتروني' },
  { key: 'enrollment_date', label: 'تاريخ التسجيل' },
  { key: 'status', label: 'الحالة' },
  { key: 'memorization_level', label: 'مستوى الحفظ' },
  { key: 'notes', label: 'ملاحظات' },
  { key: 'educational_level', label: 'المستوى التعليمي (راشد)' },
  { key: 'occupation', label: 'المهنة (راشد)' },
  { key: 'civil_status', label: 'الحالة الاجتماعية (راشد)' },
  { key: 'related_family_members', label: 'أفراد العائلة المسجلون (راشد)' },
  { key: 'fee_category', label: 'فئة الرسوم' },
  { key: 'sponsor_name', label: 'اسم الكفيل' },
  { key: 'sponsor_phone', label: 'هاتف الكفيل' },
  { key: 'sponsor_cin', label: 'رقم هوية الكفيل' },
  { key: 'financial_assistance_notes', label: 'ملاحظات المساعدة المالية' },
];

const studentsKidsFields = [
  { key: 'matricule', label: 'الرقم التعريفي' },
  { key: 'name', label: 'الاسم واللقب' },
  { key: 'date_of_birth', label: 'تاريخ الميلاد' },
  { key: 'gender', label: 'الجنس' },
  { key: 'address', label: 'العنوان' },
  { key: 'contact_info', label: 'رقم الهاتف' },
  { key: 'email', label: 'البريد الإلكتروني' },
  { key: 'enrollment_date', label: 'تاريخ التسجيل' },
  { key: 'status', label: 'الحالة' },
  { key: 'memorization_level', label: 'مستوى الحفظ' },
  { key: 'notes', label: 'ملاحظات' },
  { key: 'parent_name', label: 'اسم ولي الأمر (طفل)' },
  { key: 'guardian_relation', label: 'صلة القرابة (طفل)' },
  { key: 'parent_contact', label: 'هاتف ولي الأمر (طفل)' },
  { key: 'guardian_email', label: 'البريد الإلكتروني للولي (طفل)' },
  { key: 'emergency_contact_name', label: 'جهة الاتصال في حالات الطوارئ (طفل)' },
  { key: 'emergency_contact_phone', label: 'هاتف الطوارئ (طفل)' },
  { key: 'health_conditions', label: 'الحالة الصحية (طفل)' },
  { key: 'national_id', label: 'رقم الهوية' },
  { key: 'school_name', label: 'اسم المدرسة (طفل)' },
  { key: 'grade_level', label: 'المستوى الدراسي (طفل)' },
  { key: 'fee_category', label: 'فئة الرسوم' },
  { key: 'sponsor_name', label: 'اسم الكفيل' },
  { key: 'sponsor_phone', label: 'هاتف الكفيل' },
  { key: 'sponsor_cin', label: 'رقم هوية الكفيل' },
  { key: 'financial_assistance_notes', label: 'ملاحظات المساعدة المالية' },
];

// How long typing must pause before the students list is searched.
const SEARCH_DELAY_MS = 300;

function StudentsPage() {
  const { hasPermission } = usePermissions();
  const [activeTab, setActiveTab] = useState('students');
  const [showExportModal, setShowExportModal] = useState(false);
  const [showImportModal, setShowImportModal] = useState(false);

  // Student-related state
  const [students, setStudents] = useState([]);
  const [loading, setLoading] = useState(true);
  const [showModal, setShowModal] = useState(false);
  const [editingStudent, setEditingStudent] = useState(null);
  const [searchTerm, setSearchTerm] = useState('');
  // The search sent to the database: the box's text once typing pauses, so a name typed letter by
  // letter is one request, not one per letter.
  const [searchQuery, setSearchQuery] = useState('');
  const [genderFilter, setGenderFilter] = useState('all');
  const [statusFilter, setStatusFilter] = useState('all');
  const [feeCategoryFilter, setFeeCategoryFilter] = useState('all');
  const [minAgeFilter, setMinAgeFilter] = useState('');
  const [maxAgeFilter, setMaxAgeFilter] = useState('');
  const [surahFilter, setSurahFilter] = useState([]);
  const [hizbFilter, setHizbFilter] = useState([]);
  const [showDeleted, setShowDeleted] = useState(false);
  const [allSurahs, setAllSurahs] = useState([]);
  const [allHizbs, setAllHizbs] = useState([]);
  const [pendingSurahFilter, setPendingSurahFilter] = useState([]);
  const [pendingHizbFilter, setPendingHizbFilter] = useState([]);
  const [showDeleteModal, setShowDeleteModal] = useState(false);
  const [studentToDelete, setStudentToDelete] = useState(null);
  const [showDetailsModal, setShowDetailsModal] = useState(false);
  const [studentToView, setStudentToView] = useState(null);

  // Filter modal states
  const [showSurahFilterModal, setShowSurahFilterModal] = useState(false);
  const [showHizbFilterModal, setShowHizbFilterModal] = useState(false);

  // Pagination states
  const [currentPage, setCurrentPage] = useState(1);
  const [pageSize, setPageSize] = useState(25);
  const [totalStudents, setTotalStudents] = useState(0);
  const [totalPages, setTotalPages] = useState(0);

  // Reset to page 1 when filters change
  useEffect(() => {
    const timer = setTimeout(() => setSearchQuery(searchTerm.trim()), SEARCH_DELAY_MS);
    return () => clearTimeout(timer);
  }, [searchTerm]);

  useEffect(() => {
    setCurrentPage(1);
  }, [
    searchQuery,
    genderFilter,
    statusFilter,
    feeCategoryFilter,
    minAgeFilter,
    maxAgeFilter,
    surahFilter,
    hizbFilter,
    showDeleted,
  ]);

  // Initialize pending filters with current active filters when modal opens
  useEffect(() => {
    if (showSurahFilterModal) {
      setPendingSurahFilter([...surahFilter]);
    }
  }, [showSurahFilterModal, surahFilter]);

  useEffect(() => {
    if (showHizbFilterModal) {
      setPendingHizbFilter([...hizbFilter]);
    }
  }, [showHizbFilterModal, hizbFilter]);

  // Filter modal handlers
  const handleSurahFilterChange = (selectedSurahs) => {
    setPendingSurahFilter(selectedSurahs);
  };

  const handleHizbFilterChange = (selectedHizbs) => {
    setPendingHizbFilter(selectedHizbs);
  };

  const handleSurahFilterSave = () => {
    setSurahFilter(pendingSurahFilter);
    setShowSurahFilterModal(false);
  };

  const handleHizbFilterSave = () => {
    setHizbFilter(pendingHizbFilter);
    setShowHizbFilterModal(false);
  };

  const handleSurahFilterCancel = () => {
    setPendingSurahFilter(surahFilter);
    setShowSurahFilterModal(false);
  };

  const handleHizbFilterCancel = () => {
    setPendingHizbFilter(hizbFilter);
    setShowHizbFilterModal(false);
  };

  // Only the latest request's answer is shown: an earlier one that comes back later is dropped.
  const latestRequest = useRef(0);

  const fetchStudents = useCallback(async () => {
    const request = ++latestRequest.current;
    setLoading(true);
    try {
      const filters = {
        searchTerm: searchQuery,
        genderFilter,
        statusFilter,
        feeCategoryFilter,
        minAgeFilter,
        maxAgeFilter,
        surahIds: Array.isArray(surahFilter) ? surahFilter : surahFilter ? [surahFilter] : [],
        hizbIds: Array.isArray(hizbFilter) ? hizbFilter : hizbFilter ? [hizbFilter] : [],
        showDeleted,
        page: currentPage,
        limit: pageSize,
      };
      const result = await window.electronAPI.getStudents(filters);
      if (request !== latestRequest.current) return;
      if (result && result.students) {
        setStudents(result.students);
        setTotalStudents(result.total);
        setTotalPages(result.totalPages);
      } else {
        // Fallback for old API response format
        setStudents(result);
        setTotalStudents(result.length);
        setTotalPages(1);
      }
    } catch (err) {
      if (request !== latestRequest.current) return;
      logError('Error fetching students:', err);
      toast.error('فشل تحميل بيانات الطلاب. يرجى المحاولة مرة أخرى.');
    } finally {
      if (request === latestRequest.current) setLoading(false);
    }
  }, [
    searchQuery,
    genderFilter,
    statusFilter,
    feeCategoryFilter,
    minAgeFilter,
    maxAgeFilter,
    surahFilter,
    hizbFilter,
    showDeleted,
    currentPage,
    pageSize,
  ]);

  // The surahs and hizbs of the filters: loaded once each time the tab is shown, not with every
  // search.
  useEffect(() => {
    const fetchFilterData = async () => {
      try {
        const surahsData = await window.electronAPI.getSurahs();
        setAllSurahs(surahsData);

        const hizbsData = await window.electronAPI.getHizbs();
        setAllHizbs(hizbsData);
      } catch (err) {
        console.error('Error loading filter data:', err);
        toast.error('فشل تحميل بيانات التصفية.');
      }
    };

    if (activeTab === 'students') {
      fetchFilterData();
    }
  }, [activeTab]);

  useEffect(() => {
    if (activeTab === 'students') {
      fetchStudents();
    }
  }, [activeTab, fetchStudents]);

  // Subscribe to import completion events (IPC via preload preferred, DOM fallback supported)
  useEffect(() => {
    const domHandler = (e) => {
      try {
        const sheets = e?.detail?.sheets || [];
        if (sheets.includes('الطلاب')) {
          fetchStudents();
          toast.info('تم تحديث قائمة الطلاب بعد الاستيراد.');
        }
      } catch (err) {
        logError('Error handling DOM import-completed in StudentsPage:', err);
      }
    };

    let unsubscribe = null;
    try {
      if (window.electronAPI && typeof window.electronAPI.onImportCompleted === 'function') {
        unsubscribe = window.electronAPI.onImportCompleted((payload) => {
          try {
            const sheets = payload?.sheets || [];
            if (sheets.includes('الطلاب')) {
              fetchStudents();
              toast.info('تم تحديث قائمة الطلاب بعد الاستيراد.');
            }
          } catch (err) {
            logError('Error handling import-completed IPC payload in StudentsPage:', err);
          }
        });
      }
    } catch (err) {
      logError('Failed to register import completion IPC listener in StudentsPage:', err);
    }

    window.addEventListener('app:import-completed', domHandler);
    return () => {
      window.removeEventListener('app:import-completed', domHandler);
      try {
        if (typeof unsubscribe === 'function') unsubscribe();
      } catch (e) {
        /* ignore */
      }
    };
  }, [fetchStudents]);

  const handleShowAddModal = () => {
    setEditingStudent(null);
    setShowModal(true);
  };

  const handleShowEditModal = async (student) => {
    try {
      const fullStudent = await window.electronAPI.getStudentById(student.id);
      setEditingStudent(fullStudent);
      setShowModal(true);
    } catch (err) {
      logError('Error fetching full student details:', err);
      toast.error('فشل تحميل التفاصيل الكاملة للطالب.');
    }
  };

  const handleCloseModal = () => {
    setShowModal(false);
    setEditingStudent(null);
  };

  const handleShowDetailsModal = async (student) => {
    try {
      const fullStudent = await window.electronAPI.getStudentById(student.id);
      setStudentToView(fullStudent);
      setShowDetailsModal(true);
    } catch (err) {
      logError('Error fetching full student details:', err);
      toast.error('فشل تحميل التفاصيل الكاملة للطالب.');
    }
  };

  const handleCloseDetailsModal = () => {
    setStudentToView(null);
    setShowDetailsModal(false);
  };

  const handleSaveStudent = async (formData, studentId) => {
    try {
      if (studentId) {
        await window.electronAPI.updateStudent(studentId, formData);
        toast.success(`تم تحديث بيانات الطالب "${formData.name}" بنجاح!`);
      } else {
        await window.electronAPI.addStudent(formData);
        toast.success(`تمت إضافة الطالب "${formData.name}" بنجاح!`);
      }
      fetchStudents(); // Refresh the list
      handleCloseModal();
    } catch (err) {
      logError('Error saving student:', err);
      const friendlyMessage = err.message.split('Error:').pop().trim();
      toast.error(friendlyMessage);
    }
  };

  const handleDeleteRequest = (student) => {
    setStudentToDelete(student);
    setShowDeleteModal(true);
  };

  const handleCloseDeleteModal = () => {
    setStudentToDelete(null);
    setShowDeleteModal(false);
  };

  const confirmDelete = async () => {
    if (!studentToDelete) return;

    try {
      await window.electronAPI.deleteStudent(studentToDelete.id);
      toast.success(`تم حذف الطالب "${studentToDelete.name}" بنجاح.`);
      fetchStudents(); // Refresh the list
    } catch (err) {
      logError('Error deleting student:', err);
      toast.error(`فشل حذف الطالب "${studentToDelete.name}".`);
    } finally {
      handleCloseDeleteModal();
    }
  };

  const handleRestore = async (student) => {
    try {
      await window.electronAPI.restoreStudent(student.id);
      toast.success(`تمت استعادة الطالب "${student.name}" بنجاح.`);
      fetchStudents();
    } catch (err) {
      logError('Error restoring student:', err);
      toast.error(`فشل استعادة الطالب "${student.name}".`);
    }
  };

  const renderStatusBadge = (status) => {
    // Status values are already translated to Arabic by translateStudent function
    // So we need Arabic keys: نشط, غير نشط
    const variants = {
      نشط: 'success', // Active - Green
      'غير نشط': 'warning', // Inactive - Yellow
    };

    const bgColor = variants[status] || 'light';
    const textColor = bgColor === 'warning' ? 'white' : 'dark'; // White text for yellow badges, dark for others

    return (
      <Badge bg={bgColor} text={textColor} className="p-2">
        {status}
      </Badge>
    );
  };

  const renderStudentsTab = () => (
    <>
      <div className="filter-bar">
        <InputGroup className="search-input-group">
          <InputGroup.Text>
            <SearchIcon />
          </InputGroup.Text>
          <Form.Control
            type="search"
            placeholder="البحث بالاسم أو الرقم التعريفي..."
            value={searchTerm}
            onChange={(e) => setSearchTerm(e.target.value)}
          />
        </InputGroup>
        <div className="filter-controls">
          <Form.Select
            aria-label="Filter by gender"
            value={genderFilter}
            onChange={(e) => setGenderFilter(e.target.value)}
            className="filter-select"
          >
            <option value="all">الجنس (الكل)</option>
            <option value="Male">ذكر</option>
            <option value="Female">أنثى</option>
          </Form.Select>
          <Form.Select
            aria-label="Filter by status"
            value={statusFilter}
            onChange={(e) => setStatusFilter(e.target.value)}
            className="filter-select"
          >
            <option value="all">الحالة (الكل)</option>
            <option value="active">نشط</option>
            <option value="inactive">غير نشط</option>
          </Form.Select>
          <Form.Select
            aria-label="Filter by fee category"
            value={feeCategoryFilter}
            onChange={(e) => setFeeCategoryFilter(e.target.value)}
            className="filter-select"
          >
            <option value="all">فئة الرسوم (الكل)</option>
            <option value="CAN_PAY">قادر على الدفع</option>
            <option value="EXEMPT">معفى من الدفع</option>
            <option value="SPONSORED">مكفول</option>
          </Form.Select>
          {hasPermission(PERMISSIONS.STUDENTS_DELETE) && (
            <ShowDeletedSwitch
              id="students-show-deleted"
              checked={showDeleted}
              onChange={setShowDeleted}
            />
          )}
          <Form.Control
            type="number"
            placeholder="العمر (من)"
            value={minAgeFilter}
            onChange={(e) => setMinAgeFilter(e.target.value)}
            className="age-filter-input"
          />
          <Form.Control
            type="number"
            placeholder="العمر (إلى)"
            value={maxAgeFilter}
            onChange={(e) => setMaxAgeFilter(e.target.value)}
            className="age-filter-input"
          />
          <div style={{ marginLeft: '10px', display: 'flex', flexDirection: 'column', gap: '5px' }}>
            <Form.Label style={{ fontSize: '14px', fontWeight: 'bold', margin: '0' }}>
              تصفية حسب السور
            </Form.Label>
            <Button
              variant="outline-primary"
              size="sm"
              onClick={() => setShowSurahFilterModal(true)}
              style={{
                fontSize: '12px',
                padding: '5px 10px',
                whiteSpace: 'nowrap',
                overflow: 'hidden',
                textOverflow: 'ellipsis',
              }}
            >
              {surahFilter.length > 0 ? `${surahFilter.length} سورة محددة` : 'اختر السور...'}
            </Button>
          </div>
          <div style={{ marginLeft: '10px', display: 'flex', flexDirection: 'column', gap: '5px' }}>
            <Form.Label style={{ fontSize: '14px', fontWeight: 'bold', margin: '0' }}>
              تصفية حسب الحزب
            </Form.Label>
            <Button
              variant="outline-primary"
              size="sm"
              onClick={() => setShowHizbFilterModal(true)}
              style={{
                fontSize: '12px',
                padding: '5px 10px',
                whiteSpace: 'nowrap',
                overflow: 'hidden',
                textOverflow: 'ellipsis',
              }}
            >
              {hizbFilter.length > 0 ? `${hizbFilter.length} حزب محدد` : 'اختر الأحزاب...'}
            </Button>
          </div>
        </div>
      </div>
      {loading ? (
        <div className="text-center">
          <Spinner animation="border" />
        </div>
      ) : (
        <div>
          <Table striped bordered hover responsive className="students-table">
            <thead>
              <tr>
                <th>#</th>
                <th>الرقم التعريفي</th>
                <th>الاسم واللقب</th>
                <th>العمر</th>
                <th>الحالة</th>
                <th>الإجراءات</th>
              </tr>
            </thead>
            <tbody>
              {students.length > 0 ? (
                students.map((student, index) => (
                  <tr key={student.id}>
                    <td>{(currentPage - 1) * pageSize + index + 1}</td>
                    <td>{student.matricule}</td>
                    <td>{student.name}</td>
                    <td>{calculateAge(student.date_of_birth) ?? 'غير متوفر'}</td>
                    <td>
                      {renderStatusBadge(student.status)}
                      {student.deleted_at && (
                        <Badge bg="secondary" className="p-2 ms-1">
                          محذوف
                        </Badge>
                      )}
                    </td>
                    <td className="table-actions d-flex gap-2">
                      <Button
                        variant="outline-info"
                        size="sm"
                        onClick={() => handleShowDetailsModal(student)}
                        aria-label="عرض تفاصيل الطالب"
                        title="عرض التفاصيل"
                      >
                        <EyeIcon />
                      </Button>
                      {student.deleted_at && hasPermission(PERMISSIONS.STUDENTS_DELETE) && (
                        <Button
                          variant="outline-primary"
                          size="sm"
                          onClick={() => handleRestore(student)}
                          aria-label="استعادة الطالب"
                          title="استعادة"
                        >
                          <RestoreIcon />
                        </Button>
                      )}
                      {!student.deleted_at && hasPermission(PERMISSIONS.STUDENTS_EDIT) && (
                        <Button
                          variant="outline-success"
                          size="sm"
                          onClick={() => handleShowEditModal(student)}
                          aria-label="تعديل الطالب"
                          title="تعديل"
                        >
                          <EditIcon />
                        </Button>
                      )}
                      {!student.deleted_at && hasPermission(PERMISSIONS.STUDENTS_DELETE) && (
                        <Button
                          variant="outline-danger"
                          size="sm"
                          onClick={() => handleDeleteRequest(student)}
                          aria-label="حذف الطالب"
                          title="حذف"
                        >
                          <TrashIcon />
                        </Button>
                      )}
                    </td>
                  </tr>
                ))
              ) : (
                <tr>
                  <td colSpan="6" className="text-center">
                    {showDeleted
                      ? 'لا يوجد طلاب محذوفون.'
                      : searchTerm ||
                          genderFilter !== 'all' ||
                          statusFilter !== 'all' ||
                          feeCategoryFilter !== 'all' ||
                          minAgeFilter ||
                          maxAgeFilter
                        ? 'لا توجد نتائج تطابق معايير البحث.'
                        : 'لا يوجد طلاب مسجلون حالياً.'}
                  </td>
                </tr>
              )}
            </tbody>
          </Table>

          <TablePagination
            currentPage={currentPage}
            totalPages={totalPages}
            totalItems={totalStudents}
            pageSize={pageSize}
            onPageChange={setCurrentPage}
            onPageSizeChange={(newPageSize, newPage) => {
              setPageSize(newPageSize);
              setCurrentPage(newPage);
            }}
          />
        </div>
      )}
    </>
  );

  return (
    <div className="page-container">
      <div className="page-header">
        <h1>شؤون الطلاب</h1>
        <div className="page-header-actions">
          {activeTab === 'students' && hasPermission(PERMISSIONS.DATA_EXPORT) && (
            <Button variant="outline-primary" onClick={() => setShowExportModal(true)}>
              <ExportIcon className="ms-2" /> تصدير البيانات
            </Button>
          )}
          {activeTab === 'students' && hasPermission(PERMISSIONS.STUDENTS_CREATE) && (
            <Button variant="outline-success" onClick={() => setShowImportModal(true)}>
              <ImportIcon className="ms-2" /> استيراد البيانات
            </Button>
          )}
          {activeTab === 'students' && hasPermission(PERMISSIONS.STUDENTS_CREATE) && (
            <Button variant="primary" onClick={handleShowAddModal}>
              <PlusIcon className="ms-2" /> إضافة طالب
            </Button>
          )}
        </div>
      </div>

      <Tabs
        activeKey={activeTab}
        onSelect={(k) => setActiveTab(k)}
        id="students-tabs"
        className="mb-3"
      >
        <Tab eventKey="students" title="الطلاب">
          {renderStudentsTab()}
        </Tab>
      </Tabs>

      <StudentFormModal
        show={showModal}
        handleClose={handleCloseModal}
        onSave={handleSaveStudent}
        student={editingStudent}
      />

      <StudentDetailsModal
        show={showDetailsModal}
        handleClose={handleCloseDetailsModal}
        student={studentToView}
      />

      <ConfirmationModal
        show={showDeleteModal}
        handleClose={handleCloseDeleteModal}
        handleConfirm={confirmDelete}
        title="تأكيد حذف الطالب"
        body={`هل أنت متأكد من رغبتك في حذف الطالب "${studentToDelete?.name}"؟ تبقى دفعاته وسجلّاته محفوظة، وتُلغى رسومه غير المدفوعة، ويمكن استعادته لاحقاً من «عرض المحذوفات».`}
        confirmVariant="danger"
        confirmText="نعم، حذف"
      />

      {/* Filter Modals */}
      <SelectionModal
        show={showSurahFilterModal}
        handleClose={handleSurahFilterCancel}
        title="اختر السور"
        items={allSurahs.map((surah) => ({
          value: surah.id,
          label: `${surah.id} - ${surah.name_ar}`,
        }))}
        selectedItems={pendingSurahFilter}
        onSelectionChange={handleSurahFilterChange}
        onSave={handleSurahFilterSave}
      />

      <SelectionModal
        show={showHizbFilterModal}
        handleClose={handleHizbFilterCancel}
        title="اختر الأحزاب"
        items={allHizbs.map((hizb) => ({ value: hizb.id, label: `الحزب ${hizb.hizb_number}` }))}
        selectedItems={pendingHizbFilter}
        onSelectionChange={handleHizbFilterChange}
        onSave={handleHizbFilterSave}
      />

      <ExportModal
        show={showExportModal}
        handleClose={() => setShowExportModal(false)}
        exportType="students"
        fields={studentsAdultFields}
        kidFields={studentsKidsFields}
        title="تصدير بيانات الطلاب"
      />

      <ImportModal
        show={showImportModal}
        handleClose={() => setShowImportModal(false)}
        importType="الطلاب"
        title="استيراد بيانات الطلاب"
      />
    </div>
  );
}

export default StudentsPage;
