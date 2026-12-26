import React from 'react';
import { Col, Form, Row } from 'react-bootstrap';
import MultiSelectDropdown from '@renderer/components/MultiSelectDropdown';
import StudentField from './StudentField';

const MemorizedField = ({ label, placeholder, choice }) => (
  <>
    <Form.Label className="small mb-1">{label}</Form.Label>
    <MultiSelectDropdown
      options={choice.all}
      selectedValues={choice.selected}
      onSelectionChange={choice.select}
      placeholder={placeholder}
      disabled={choice.all.length === 0}
    />
  </>
);

/** The student's status and what they have memorized. */
const AssociationSection = ({ form }) => (
  <>
    <h5 className="form-section-title">معلومات الجمعية</h5>
    <Row>
      <StudentField
        form={form}
        name="status"
        label="الحالة"
        md="6"
        controlId="formStudentStatus"
        emptyValue="active"
      >
        <option value="active">نشط</option>
        <option value="inactive">غير نشط</option>
      </StudentField>
      <Form.Group as={Col} md="6" className="mb-3" controlId="formMemorizationLevel">
        <Form.Label>مستوى الحفظ</Form.Label>
        <div className="memorization-level-section">
          <div className="mb-2">
            <MemorizedField
              label="السور المحفوظة"
              placeholder="اختر السور..."
              choice={form.surahs}
            />
          </div>
          <div>
            <MemorizedField
              label="الأحزاب المحفوظة"
              placeholder="اختر الأحزاب..."
              choice={form.hizbs}
            />
          </div>
        </div>
      </Form.Group>
    </Row>
    <hr />
  </>
);

export default AssociationSection;
