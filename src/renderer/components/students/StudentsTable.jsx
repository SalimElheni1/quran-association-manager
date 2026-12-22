import React from 'react';
import { Badge, Button, Table } from 'react-bootstrap';
import EditIcon from '@renderer/components/icons/EditIcon';
import EyeIcon from '@renderer/components/icons/EyeIcon';
import RestoreIcon from '@renderer/components/icons/RestoreIcon';
import TrashIcon from '@renderer/components/icons/TrashIcon';
import { usePermissions } from '@renderer/hooks/usePermissions';
import { calculateAge } from '@renderer/utils/age';
import { PERMISSIONS } from '@renderer/utils/permissions';

const StatusBadge = ({ status }) => {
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

const StudentActions = ({ student, onShow, onEdit, onDelete, onRestore }) => {
  const { hasPermission } = usePermissions();
  return (
    <>
      <Button
        variant="outline-info"
        size="sm"
        onClick={() => onShow(student)}
        aria-label="عرض تفاصيل الطالب"
        title="عرض التفاصيل"
      >
        <EyeIcon />
      </Button>
      {student.deleted_at && hasPermission(PERMISSIONS.STUDENTS_DELETE) && (
        <Button
          variant="outline-primary"
          size="sm"
          onClick={() => onRestore(student)}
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
          onClick={() => onEdit(student)}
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
          onClick={() => onDelete(student)}
          aria-label="حذف الطالب"
          title="حذف"
        >
          <TrashIcon />
        </Button>
      )}
    </>
  );
};

/** One page of the students list. `actions` are StudentActions' callbacks. */
const StudentsTable = ({ students, firstNumber, emptyMessage, actions }) => (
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
            <td>{firstNumber + index}</td>
            <td>{student.matricule}</td>
            <td>{student.name}</td>
            <td>{calculateAge(student.date_of_birth) ?? 'غير متوفر'}</td>
            <td>
              <StatusBadge status={student.status} />
              {student.deleted_at && (
                <Badge bg="secondary" className="p-2 ms-1">
                  محذوف
                </Badge>
              )}
            </td>
            <td className="table-actions d-flex gap-2">
              <StudentActions student={student} {...actions} />
            </td>
          </tr>
        ))
      ) : (
        <tr>
          <td colSpan="6" className="text-center">
            {emptyMessage}
          </td>
        </tr>
      )}
    </tbody>
  </Table>
);

export default StudentsTable;
