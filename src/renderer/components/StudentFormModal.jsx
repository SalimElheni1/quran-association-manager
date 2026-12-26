import React from 'react';
import { Modal, Button, Form, Row, Col } from 'react-bootstrap';
import { toast } from 'react-toastify';
import AssociationSection from './students/form/AssociationSection';
import {
  CivilStatusSection,
  EmergencySection,
  GuardianSection,
  StudyAndWorkSection,
} from './students/form/FamilyAndStudySections';
import FeesSection from './students/form/FeesSection';
import PersonalSection from './students/form/PersonalSection';
import StudentField from './students/form/StudentField';
import { MIN_STUDENT_AGE, useStudentForm } from './students/form/useStudentForm';

/** Adds or edits a student. Which sections it shows depends on the student's age. */
function StudentFormModal({ show, handleClose, onSave, student }) {
  const isEditMode = !!student;
  const form = useStudentForm({ show, student });

  const handleSubmit = (e) => {
    e.preventDefault();
    if (form.isTooYoung) {
      toast.error(`عمر الطالب أقل من الحد الأدنى. يجب أن يكون ${MIN_STUDENT_AGE} سنوات على الأقل.`);
      return;
    }
    onSave(form.toSavedStudent(), student ? student.id : null);
  };

  return (
    <Modal show={show} onHide={handleClose} centered size="lg" backdrop="static">
      <Form onSubmit={handleSubmit}>
        <Modal.Header closeButton>
          <Modal.Title>{isEditMode ? 'تعديل بيانات الطالب' : 'إضافة طالب جديد'}</Modal.Title>
        </Modal.Header>
        <Modal.Body>
          {isEditMode && (
            <Row>
              <Form.Group as={Col} className="mb-3">
                <Form.Label>الرقم التعريفي</Form.Label>
                <Form.Control type="text" value={form.data.matricule || ''} readOnly disabled />
              </Form.Group>
            </Row>
          )}
          <PersonalSection form={form} />
          <GuardianSection form={form} />
          <EmergencySection form={form} />
          <StudyAndWorkSection form={form} />
          <CivilStatusSection form={form} />
          <AssociationSection form={form} />
          <FeesSection form={form} />
          <Row>
            <StudentField
              form={form}
              name="notes"
              label="ملاحظات"
              controlId="formStudentNotes"
              rows={3}
            />
          </Row>
        </Modal.Body>
        <Modal.Footer>
          <Button variant="secondary" onClick={handleClose}>
            إلغاء
          </Button>
          <Button variant="primary" type="submit">
            {isEditMode ? 'حفظ التعديلات' : 'إضافة الطالب'}
          </Button>
        </Modal.Footer>
      </Form>
    </Modal>
  );
}

export default StudentFormModal;
