import React, { useState } from 'react';
import { Table, Button, Spinner, Form, InputGroup, Badge } from 'react-bootstrap';
import { toast } from 'react-toastify';
import TeacherFormModal from '@renderer/components/TeacherFormModal';
import ConfirmationModal from '@renderer/components/common/ConfirmationModal';
import TeacherDetailsModal from '@renderer/components/TeacherDetailsModal';
import TablePagination from '@renderer/components/common/TablePagination';
import ExportModal from '@renderer/components/modals/ExportModal';
import ImportModal from '@renderer/components/modals/ImportModal';
import '@renderer/styles/StudentsPage.css';
import { error as logError } from '@renderer/utils/logger';
import { useImportCompleted } from '@renderer/hooks/useImportCompleted';
import { usePagedList } from '@renderer/hooks/usePagedList';
import PlusIcon from '@renderer/components/icons/PlusIcon';
import SearchIcon from '@renderer/components/icons/SearchIcon';
import EyeIcon from '@renderer/components/icons/EyeIcon';
import EditIcon from '@renderer/components/icons/EditIcon';
import TrashIcon from '@renderer/components/icons/TrashIcon';
import ExportIcon from '@renderer/components/icons/ExportIcon';
import ImportIcon from '@renderer/components/icons/ImportIcon';
import RestoreIcon from '@renderer/components/icons/RestoreIcon';
import ShowDeletedSwitch from '@renderer/components/common/ShowDeletedSwitch';
import { usePermissions } from '@renderer/hooks/usePermissions';
import { PERMISSIONS } from '@renderer/utils/permissions';

const teachersFields = [
  { key: 'matricule', label: 'الرقم التعريفي' },
  { key: 'name', label: 'الاسم واللقب' },
  { key: 'gender', label: 'الجنس' },
  { key: 'address', label: 'العنوان' },
  { key: 'contact_info', label: 'رقم الهاتف' },
  { key: 'date_of_birth', label: 'تاريخ الميلاد' },
  { key: 'date_of_joining', label: 'تاريخ الالتحاق' },
  { key: 'qualifications', label: 'المؤهلات' },
  { key: 'notes', label: 'ملاحظات' },
];

function TeachersPage() {
  const { hasPermission } = usePermissions();
  const [showModal, setShowModal] = useState(false);
  const [editingTeacher, setEditingTeacher] = useState(null);
  const [showDeleteModal, setShowDeleteModal] = useState(false);
  const [teacherToDelete, setTeacherToDelete] = useState(null);
  const [showDetailsModal, setShowDetailsModal] = useState(false);
  const [teacherToView, setTeacherToView] = useState(null);
  const [showExportModal, setShowExportModal] = useState(false);
  const [showImportModal, setShowImportModal] = useState(false);

  const list = usePagedList({
    load: (query) => window.electronAPI.getTeachers(query),
    itemsKey: 'teachers',
    initialFilters: { genderFilter: 'all', showDeleted: false },
    errorMessage: 'فشل تحميل بيانات المعلمين.',
  });
  const { items: teachers, loading, reload: fetchTeachers, filters, setFilter, showDeleted } = list;

  useImportCompleted(['المعلمون', 'المعلمين'], () => {
    fetchTeachers();
    toast.info('تم تحديث قائمة المعلمين بعد الاستيراد.');
  });

  const handleShowAddModal = () => {
    setEditingTeacher(null);
    setShowModal(true);
  };

  const handleShowEditModal = async (teacher) => {
    try {
      const fullTeacher = await window.electronAPI.getTeacherById(teacher.id);
      setEditingTeacher(fullTeacher);
      setShowModal(true);
    } catch (err) {
      logError('Error fetching full teacher details:', err);
      toast.error('فشل تحميل التفاصيل الكاملة للمعلم.');
    }
  };

  const handleCloseModal = () => {
    setShowModal(false);
    setEditingTeacher(null);
  };

  const handleShowDetailsModal = async (teacher) => {
    try {
      const fullTeacher = await window.electronAPI.getTeacherById(teacher.id);
      setTeacherToView(fullTeacher);
      setShowDetailsModal(true);
    } catch (err) {
      logError('Error fetching full teacher details:', err);
      toast.error('فشل تحميل التفاصيل الكاملة للمعلم.');
    }
  };

  const handleCloseDetailsModal = () => {
    setTeacherToView(null);
    setShowDetailsModal(false);
  };

  const handleSaveTeacher = async (formData, teacherId) => {
    try {
      if (teacherId) {
        await window.electronAPI.updateTeacher(teacherId, formData);
        toast.success(`تم تحديث بيانات المعلم "${formData.name}" بنجاح!`);
      } else {
        await window.electronAPI.addTeacher(formData);
        toast.success(`تمت إضافة المعلم "${formData.name}" بنجاح!`);
      }
      fetchTeachers();
      handleCloseModal();
    } catch (err) {
      logError('Error saving teacher:', err);
      const friendlyMessage = err.message.split('Error:').pop().trim();
      toast.error(friendlyMessage);
    }
  };

  const handleDeleteRequest = (teacher) => {
    setTeacherToDelete(teacher);
    setShowDeleteModal(true);
  };

  const handleRestore = async (teacher) => {
    try {
      await window.electronAPI.restoreTeacher(teacher.id);
      toast.success(`تمت استعادة المعلم "${teacher.name}" بنجاح.`);
      fetchTeachers();
    } catch (err) {
      logError('Error restoring teacher:', err);
      toast.error(`فشل استعادة المعلم "${teacher.name}".`);
    }
  };

  const confirmDelete = async () => {
    if (!teacherToDelete) return;
    try {
      await window.electronAPI.deleteTeacher(teacherToDelete.id);
      toast.success(`تم حذف المعلم "${teacherToDelete.name}" بنجاح.`);
      fetchTeachers();
    } catch (err) {
      logError('Error deleting teacher:', err);
      toast.error(`فشل حذف المعلم "${teacherToDelete.name}".`);
    } finally {
      setShowDeleteModal(false);
      setTeacherToDelete(null);
    }
  };

  return (
    <div className="page-container">
      <div className="page-header">
        <h1>شؤون المعلمين</h1>
        <div className="page-header-actions">
          {hasPermission(PERMISSIONS.DATA_EXPORT) && (
            <Button variant="outline-primary" onClick={() => setShowExportModal(true)}>
              <ExportIcon className="ms-2" /> تصدير البيانات
            </Button>
          )}
          {hasPermission(PERMISSIONS.TEACHERS_CREATE) && (
            <Button variant="outline-success" onClick={() => setShowImportModal(true)}>
              <ImportIcon className="ms-2" /> استيراد البيانات
            </Button>
          )}
          {hasPermission(PERMISSIONS.TEACHERS_CREATE) && (
            <Button variant="primary" onClick={handleShowAddModal}>
              <PlusIcon className="ms-2" /> إضافة معلم
            </Button>
          )}
        </div>
      </div>
      <div className="filter-bar">
        <InputGroup className="search-input-group">
          <InputGroup.Text>
            <SearchIcon />
          </InputGroup.Text>
          <Form.Control
            type="search"
            placeholder="البحث بالاسم أو الرقم التعريفي..."
            value={filters.searchTerm}
            onChange={(e) => setFilter('searchTerm', e.target.value)}
          />
        </InputGroup>
        <div className="filter-controls">
          <Form.Select
            aria-label="Filter by gender"
            value={filters.genderFilter}
            onChange={(e) => setFilter('genderFilter', e.target.value)}
            className="filter-select"
          >
            <option value="all">الجنس (الكل)</option>
            <option value="Male">ذكر</option>
            <option value="Female">أنثى</option>
          </Form.Select>
          {hasPermission(PERMISSIONS.TEACHERS_DELETE) && (
            <ShowDeletedSwitch
              id="teachers-show-deleted"
              checked={showDeleted}
              onChange={(value) => setFilter('showDeleted', value)}
            />
          )}
        </div>
      </div>
      {loading ? (
        <div className="text-center">
          <Spinner animation="border" />
        </div>
      ) : (
        <div>
          <Table striped bordered hover responsive>
            <thead>
              <tr>
                <th>#</th>
                <th>الرقم التعريفي</th>
                <th>الاسم واللقب</th>
                <th>رقم الهاتف</th>
                <th>الإجراءات</th>
              </tr>
            </thead>
            <tbody>
              {teachers.length > 0 ? (
                teachers.map((teacher, index) => (
                  <tr key={teacher.id}>
                    <td>{list.firstNumber + index}</td>
                    <td>{teacher.matricule}</td>
                    <td>
                      {teacher.name}
                      {teacher.deleted_at && (
                        <Badge bg="secondary" className="ms-2">
                          محذوف
                        </Badge>
                      )}
                    </td>
                    <td>{teacher.contact_info || '-'}</td>
                    <td className="table-actions d-flex gap-2">
                      <Button
                        variant="outline-info"
                        size="sm"
                        onClick={() => handleShowDetailsModal(teacher)}
                        aria-label="عرض تفاصيل المعلم"
                        title="عرض التفاصيل"
                      >
                        <EyeIcon />
                      </Button>
                      {teacher.deleted_at && hasPermission(PERMISSIONS.TEACHERS_DELETE) && (
                        <Button
                          variant="outline-primary"
                          size="sm"
                          onClick={() => handleRestore(teacher)}
                          aria-label="استعادة المعلم"
                          title="استعادة"
                        >
                          <RestoreIcon />
                        </Button>
                      )}
                      {!teacher.deleted_at && hasPermission(PERMISSIONS.TEACHERS_EDIT) && (
                        <Button
                          variant="outline-success"
                          size="sm"
                          onClick={() => handleShowEditModal(teacher)}
                          aria-label="تعديل المعلم"
                          title="تعديل"
                        >
                          <EditIcon />
                        </Button>
                      )}
                      {!teacher.deleted_at && hasPermission(PERMISSIONS.TEACHERS_DELETE) && (
                        <Button
                          variant="outline-danger"
                          size="sm"
                          onClick={() => handleDeleteRequest(teacher)}
                          aria-label="حذف المعلم"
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
                  <td colSpan="5" className="text-center">
                    {showDeleted
                      ? 'لا يوجد معلمون محذوفون.'
                      : list.isFiltered
                        ? 'لا توجد نتائج تطابق معايير البحث.'
                        : 'لا يوجد معلمون مسجلون حالياً.'}
                  </td>
                </tr>
              )}
            </tbody>
          </Table>

          <TablePagination {...list.pagination} />
        </div>
      )}
      <TeacherFormModal
        show={showModal}
        handleClose={handleCloseModal}
        onSave={handleSaveTeacher}
        teacher={editingTeacher}
      />
      <TeacherDetailsModal
        show={showDetailsModal}
        handleClose={handleCloseDetailsModal}
        teacher={teacherToView}
      />
      <ConfirmationModal
        show={showDeleteModal}
        handleClose={() => setShowDeleteModal(false)}
        handleConfirm={confirmDelete}
        title="تأكيد حذف المعلم"
        body={`هل أنت متأكد من رغبتك في حذف المعلم "${teacherToDelete?.name}"؟ تبقى فصوله وسجلّاته محفوظة، ويمكن استعادته لاحقاً من «عرض المحذوفات».`}
        confirmVariant="danger"
        confirmText="نعم، حذف"
      />
      <ExportModal
        show={showExportModal}
        handleClose={() => setShowExportModal(false)}
        exportType="teachers"
        fields={teachersFields}
        title="تصدير بيانات المعلمين"
      />
      <ImportModal
        show={showImportModal}
        handleClose={() => setShowImportModal(false)}
        importType="المعلمين"
        title="استيراد بيانات المعلمين"
      />
    </div>
  );
}

export default TeachersPage;
