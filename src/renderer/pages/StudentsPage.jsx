import React, { useState } from 'react';
import { Button, Spinner, Tabs, Tab } from 'react-bootstrap';
import { toast } from 'react-toastify';
import StudentFormModal from '@renderer/components/StudentFormModal';
import ExportModal from '@renderer/components/modals/ExportModal';
import ImportModal from '@renderer/components/modals/ImportModal';
import ConfirmationModal from '@renderer/components/common/ConfirmationModal';
import StudentDetailsModal from '@renderer/components/StudentDetailsModal';
import TablePagination from '@renderer/components/common/TablePagination';
import StudentFilterBar from '@renderer/components/students/StudentFilterBar';
import StudentsTable from '@renderer/components/students/StudentsTable';
import {
  studentsAdultFields,
  studentsKidsFields,
} from '@renderer/components/students/exportFields';
import '@renderer/styles/StudentsPage.css';
import { error as logError } from '@renderer/utils/logger';
import PlusIcon from '@renderer/components/icons/PlusIcon';
import { useImportCompleted } from '@renderer/hooks/useImportCompleted';
import { usePagedList } from '@renderer/hooks/usePagedList';
import { usePermissions } from '@renderer/hooks/usePermissions';
import { PERMISSIONS } from '@renderer/utils/permissions';
import ExportIcon from '@renderer/components/icons/ExportIcon';
import ImportIcon from '@renderer/components/icons/ImportIcon';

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

function StudentsPage() {
  const { hasPermission } = usePermissions();
  const list = usePagedList({
    load: (query) => window.electronAPI.getStudents(query),
    itemsKey: 'students',
    initialFilters: NO_FILTERS,
    errorMessage: 'فشل تحميل بيانات الطلاب. يرجى المحاولة مرة أخرى.',
  });
  const [showExportModal, setShowExportModal] = useState(false);
  const [showImportModal, setShowImportModal] = useState(false);
  const [showModal, setShowModal] = useState(false);
  const [editingStudent, setEditingStudent] = useState(null);
  const [showDeleteModal, setShowDeleteModal] = useState(false);
  const [studentToDelete, setStudentToDelete] = useState(null);
  const [showDetailsModal, setShowDetailsModal] = useState(false);
  const [studentToView, setStudentToView] = useState(null);

  useImportCompleted('الطلاب', () => {
    list.reload();
    toast.info('تم تحديث قائمة الطلاب بعد الاستيراد.');
  });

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
      list.reload(); // Refresh the list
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
      list.reload(); // Refresh the list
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
      list.reload();
    } catch (err) {
      logError('Error restoring student:', err);
      toast.error(`فشل استعادة الطالب "${student.name}".`);
    }
  };

  let emptyMessage = 'لا يوجد طلاب مسجلون حالياً.';
  if (list.showDeleted) emptyMessage = 'لا يوجد طلاب محذوفون.';
  else if (list.isFiltered) emptyMessage = 'لا توجد نتائج تطابق معايير البحث.';

  return (
    <div className="page-container">
      <div className="page-header">
        <h1>شؤون الطلاب</h1>
        <div className="page-header-actions">
          {hasPermission(PERMISSIONS.DATA_EXPORT) && (
            <Button variant="outline-primary" onClick={() => setShowExportModal(true)}>
              <ExportIcon className="ms-2" /> تصدير البيانات
            </Button>
          )}
          {hasPermission(PERMISSIONS.STUDENTS_CREATE) && (
            <Button variant="outline-success" onClick={() => setShowImportModal(true)}>
              <ImportIcon className="ms-2" /> استيراد البيانات
            </Button>
          )}
          {hasPermission(PERMISSIONS.STUDENTS_CREATE) && (
            <Button variant="primary" onClick={handleShowAddModal}>
              <PlusIcon className="ms-2" /> إضافة طالب
            </Button>
          )}
        </div>
      </div>

      <Tabs activeKey="students" id="students-tabs" className="mb-3">
        <Tab eventKey="students" title="الطلاب">
          <StudentFilterBar
            filters={list.filters}
            setFilter={list.setFilter}
            canShowDeleted={hasPermission(PERMISSIONS.STUDENTS_DELETE)}
          />
          {list.loading ? (
            <div className="text-center">
              <Spinner animation="border" />
            </div>
          ) : (
            <div>
              <StudentsTable
                students={list.items}
                firstNumber={list.firstNumber}
                emptyMessage={emptyMessage}
                actions={{
                  onShow: handleShowDetailsModal,
                  onEdit: handleShowEditModal,
                  onDelete: handleDeleteRequest,
                  onRestore: handleRestore,
                }}
              />
              <TablePagination {...list.pagination} />
            </div>
          )}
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
