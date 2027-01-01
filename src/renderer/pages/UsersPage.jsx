import React, { useState } from 'react';
import { Table, Button, Spinner, Badge, Form, InputGroup } from 'react-bootstrap';
import { toast } from 'react-toastify';
import '@renderer/styles/StudentsPage.css'; // Reuse styles
import UserFormModal from '@renderer/components/UserFormModal';
import ConfirmationModal from '@renderer/components/common/ConfirmationModal';
import TablePagination from '@renderer/components/common/TablePagination';
import ExportModal from '@renderer/components/modals/ExportModal';
import ImportModal from '@renderer/components/modals/ImportModal';
import { error as logError } from '@renderer/utils/logger';
import { useImportCompleted } from '@renderer/hooks/useImportCompleted';
import { usePagedList } from '@renderer/hooks/usePagedList';
import { usePermissions } from '@renderer/hooks/usePermissions';
import { PERMISSIONS } from '@renderer/utils/permissions';
import TrashIcon from '@renderer/components/icons/TrashIcon';
import EditIcon from '@renderer/components/icons/EditIcon';
import SearchIcon from '@renderer/components/icons/SearchIcon';
import ExportIcon from '@renderer/components/icons/ExportIcon';
import ImportIcon from '@renderer/components/icons/ImportIcon';
import PlusIcon from '@renderer/components/icons/PlusIcon';
import RestoreIcon from '@renderer/components/icons/RestoreIcon';
import ShowDeletedSwitch from '@renderer/components/common/ShowDeletedSwitch';

const adminsFields = [
  { key: 'matricule', label: 'الرقم التعريفي' },
  { key: 'username', label: 'اسم المستخدم' },
  { key: 'first_name', label: 'الاسم الأول' },
  { key: 'last_name', label: 'اللقب' },
  { key: 'email', label: 'البريد الإلكتروني' },
  { key: 'role', label: 'الدور' },
  { key: 'status', label: 'الحالة' },
];

function UsersPage() {
  const { hasPermission } = usePermissions();
  const [showUserModal, setShowUserModal] = useState(false);
  const [editingUser, setEditingUser] = useState(null);
  const [showDeleteModal, setShowDeleteModal] = useState(false);
  const [userToDelete, setUserToDelete] = useState(null);
  const [showExportModal, setShowExportModal] = useState(false);
  const [showImportModal, setShowImportModal] = useState(false);

  const list = usePagedList({
    load: (query) => window.electronAPI.getUsers(query),
    itemsKey: 'users',
    initialFilters: { statusFilter: 'all', roleFilter: 'all', showDeleted: false },
    errorMessage: 'فشل في تحميل بيانات المستخدمين.',
  });
  const { items: users, loading, reload: fetchUsers, filters, setFilter, showDeleted } = list;

  useImportCompleted(['المستخدمون', 'المستخدمين'], () => {
    fetchUsers();
    toast.info('تم تحديث قائمة المستخدمين بعد الاستيراد.');
  });

  const handleSaveSuccess = () => {
    setShowUserModal(false);
    setEditingUser(null);
    fetchUsers();
  };

  const handleShowAddModal = () => {
    setEditingUser(null);
    setShowUserModal(true);
  };

  const handleEditUser = async (user) => {
    try {
      const fullUser = await window.electronAPI.getUserById(user.id);
      setEditingUser(fullUser);
      setShowUserModal(true);
    } catch (err) {
      logError('Error fetching full user details:', err);
      toast.error('فشل في تحميل التفاصيل الكاملة للمستخدم.');
    }
  };

  const handleDeleteRequest = (user) => {
    setUserToDelete(user);
    setShowDeleteModal(true);
  };

  const handleRestore = async (user) => {
    try {
      await window.electronAPI.restoreUser(user.id);
      toast.success(`تمت استعادة المستخدم "${user.username}" بنجاح.`);
      fetchUsers();
    } catch (err) {
      logError('Error restoring user:', err);
      toast.error('فشل في استعادة المستخدم.');
    }
  };

  const confirmDelete = async () => {
    if (!userToDelete) return;
    try {
      await window.electronAPI.deleteUser(userToDelete.id);
      toast.success('تم حذف المستخدم بنجاح.');
      fetchUsers();
    } catch (err) {
      logError('Error deleting user:', err);
      // Show why (e.g. last Superadmin, own account), without Electron's IPC prefix.
      const reason = err && err.message ? err.message.split('Error:').pop().trim() : '';
      toast.error(reason ? `فشل في حذف المستخدم: ${reason}` : 'فشل في حذف المستخدم.');
    } finally {
      setShowDeleteModal(false);
      setUserToDelete(null);
    }
  };

  const roleTranslations = {
    Superadmin: 'مدير النظام',
    Administrator: 'الهيئة المديرة',
    FinanceManager: 'مسؤول مالي',
    SessionSupervisor: 'مشرف حصص',
  };

  const statusTranslations = {
    active: 'نشط',
    inactive: 'غير نشط',
  };
  const statusVariants = { active: 'success', inactive: 'secondary' };

  return (
    <div className="page-container">
      <div className="page-header">
        <h1>إدارة المستخدمين</h1>
        <div className="page-header-actions">
          {hasPermission(PERMISSIONS.USERS_VIEW) && (
            <Button variant="outline-primary" onClick={() => setShowExportModal(true)}>
              <ExportIcon className="ms-2" /> تصدير البيانات
            </Button>
          )}
          {hasPermission(PERMISSIONS.USERS_CREATE) && (
            <Button variant="outline-success" onClick={() => setShowImportModal(true)}>
              <ImportIcon className="ms-2" /> استيراد البيانات
            </Button>
          )}
          {hasPermission(PERMISSIONS.USERS_CREATE) && (
            <Button variant="primary" onClick={handleShowAddModal}>
              <PlusIcon className="ms-2" /> إضافة مستخدم جديد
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
            aria-label="تصفية حسب الحالة"
            value={filters.statusFilter}
            onChange={(e) => setFilter('statusFilter', e.target.value)}
            className="filter-select"
          >
            <option value="all">الحالة (الكل)</option>
            <option value="active">نشط</option>
            <option value="inactive">غير نشط</option>
          </Form.Select>
          <Form.Select
            aria-label="تصفية حسب الدور"
            value={filters.roleFilter}
            onChange={(e) => setFilter('roleFilter', e.target.value)}
            className="filter-select"
          >
            <option value="all">الدور (الكل)</option>
            <option value="Superadmin">مدير النظام</option>
            <option value="Administrator">الهيئة المديرة</option>
            <option value="FinanceManager">مسؤول مالي</option>
            <option value="SessionSupervisor">مشرف حصص</option>
          </Form.Select>
          {hasPermission(PERMISSIONS.USERS_DELETE) && (
            <ShowDeletedSwitch
              id="users-show-deleted"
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
                <th>الاسم الكامل</th>
                <th>اسم المستخدم</th>
                <th>الدور</th>
                <th>الحالة</th>
                <th>إجراءات</th>
              </tr>
            </thead>
            <tbody>
              {users.length > 0 ? (
                users.map((user, index) => (
                  <tr key={user.id}>
                    <td>{list.firstNumber + index}</td>
                    <td>{user.matricule}</td>
                    <td>{`${user.first_name || ''} ${user.last_name || ''}`}</td>
                    <td>{user.username}</td>
                    <td>
                      {user.roles && user.roles.length > 0 ? (
                        user.roles.map((role, idx) => (
                          <Badge key={idx} bg="info" className="me-1">
                            {roleTranslations[role] || role}
                          </Badge>
                        ))
                      ) : (
                        <span className="text-muted">لا يوجد دور</span>
                      )}
                    </td>
                    <td>
                      <Badge bg={statusVariants[user.status]}>
                        {statusTranslations[user.status]}
                      </Badge>
                      {user.deleted_at && (
                        <Badge bg="secondary" className="ms-1">
                          محذوف
                        </Badge>
                      )}
                    </td>
                    <td className="table-actions d-flex gap-2">
                      {user.deleted_at && hasPermission(PERMISSIONS.USERS_DELETE) && (
                        <Button
                          variant="outline-primary"
                          size="sm"
                          aria-label="استعادة"
                          title="استعادة"
                          onClick={() => handleRestore(user)}
                        >
                          <RestoreIcon />
                        </Button>
                      )}
                      {!user.deleted_at && hasPermission(PERMISSIONS.USERS_EDIT) && (
                        <Button
                          variant="outline-success"
                          size="sm"
                          aria-label="تعديل"
                          onClick={() => handleEditUser(user)}
                        >
                          <EditIcon />
                        </Button>
                      )}
                      {!user.deleted_at && hasPermission(PERMISSIONS.USERS_DELETE) && (
                        <Button
                          variant="outline-danger"
                          size="sm"
                          aria-label="حذف"
                          onClick={() => handleDeleteRequest(user)}
                        >
                          <TrashIcon />
                        </Button>
                      )}
                    </td>
                  </tr>
                ))
              ) : (
                <tr>
                  <td colSpan="7" className="text-center">
                    {showDeleted ? 'لا يوجد مستخدمون محذوفون.' : 'لم يتم العثور على مستخدمين.'}
                  </td>
                </tr>
              )}
            </tbody>
          </Table>

          <TablePagination {...list.pagination} />
        </div>
      )}
      <UserFormModal
        show={showUserModal}
        handleClose={() => setShowUserModal(false)}
        onSaveSuccess={handleSaveSuccess}
        user={editingUser}
      />
      <ConfirmationModal
        show={showDeleteModal}
        handleClose={() => setShowDeleteModal(false)}
        handleConfirm={confirmDelete}
        title="تأكيد الحذف"
        body={`هل أنت متأكد من رغبتك في حذف المستخدم "${userToDelete?.username}"؟ لن يتمكن من الدخول، وتبقى العمليات التي سجّلها محفوظة، ويمكن استعادته لاحقاً من «عرض المحذوفات».`}
        confirmVariant="danger"
        confirmText="نعم، قم بالحذف"
      />
      <ExportModal
        show={showExportModal}
        handleClose={() => setShowExportModal(false)}
        exportType="admins"
        fields={adminsFields}
        title="تصدير بيانات المستخدمين"
      />
      <ImportModal
        show={showImportModal}
        handleClose={() => setShowImportModal(false)}
        importType="المستخدمين"
        title="استيراد بيانات المستخدمين"
      />
    </div>
  );
}

export default UsersPage;
