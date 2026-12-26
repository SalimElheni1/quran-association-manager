import React from 'react';
import { Col, Form, Row } from 'react-bootstrap';
import MultiSelectDropdown from '@renderer/components/MultiSelectDropdown';
import { toLocalISODate } from '@renderer/utils/dates';
import StudentField, { EmailField, PhoneField } from './StudentField';

/** The student's classes: offered once their gender and date of birth are known. */
const ClassesField = ({ form }) => {
  const { all, selected, select } = form.classes;
  const canChoose = !!form.data.gender?.trim() && !!form.data.date_of_birth;

  return (
    <Row>
      <Form.Group as={Col} className="mb-3" controlId="formStudentClasses">
        <Form.Label>الفصول الدراسية</Form.Label>
        <MultiSelectDropdown
          options={all}
          selectedValues={selected}
          onSelectionChange={select}
          placeholder="اختر الفصول الدراسية..."
          disabled={all.length === 0 || !canChoose}
          maxHeight="250px"
        />
        {all.length === 0 && canChoose && (
          <Form.Text className="text-muted">لا توجد فصول متاحة لهذه الفئة العمرية والجنس</Form.Text>
        )}
        {!canChoose && (
          <Form.Text className="text-muted">
            يرجى تحديد الجنس وتاريخ الميلاد لعرض الفصول المتاحة
          </Form.Text>
        )}
      </Form.Group>
    </Row>
  );
};

const BirthDateField = ({ form }) => {
  const { data, age, isTooYoung, handleChange } = form;

  return (
    <Form.Group as={Col} md="6" className="mb-3" controlId="formStudentDob">
      <Form.Label>تاريخ الميلاد</Form.Label>
      <Form.Control
        type="date"
        name="date_of_birth"
        value={data.date_of_birth || ''}
        max={toLocalISODate(new Date())}
        onChange={handleChange}
        isInvalid={isTooYoung}
      />
      {age !== null && (
        <Form.Text className={isTooYoung ? 'text-danger' : 'text-muted'}>
          العمر: {age} سنوات
          {isTooYoung && ' — أقل من الحد الأدنى (4 سنوات)'}
        </Form.Text>
      )}
      {isTooYoung && (
        <Form.Control.Feedback type="invalid" tooltip>
          يجب أن يكون عمر الطالب 4 سنوات على الأقل.
        </Form.Control.Feedback>
      )}
    </Form.Group>
  );
};

/** Name, date of birth, gender, classes and, by age, national ID and contact details. */
const PersonalSection = ({ form }) => (
  <>
    <h5 className="form-section-title">المعلومات الشخصية</h5>
    <Row>
      <StudentField
        form={form}
        name="name"
        md="6"
        controlId="formStudentName"
        label={
          <>
            الاسم الكامل<span className="text-danger">*</span>
          </>
        }
        required
      />
      <BirthDateField form={form} />
    </Row>
    <Row>
      <StudentField form={form} name="gender" label="الجنس" md="6" controlId="formStudentGender">
        <option value="">اختر الجنس...</option>
        <option value="Male">ذكر</option>
        <option value="Female">أنثى</option>
      </StudentField>
    </Row>
    <ClassesField form={form} />
    {form.ageCategory === 'adult' && (
      <Row>
        <StudentField
          form={form}
          name="national_id"
          label="رقم الهوية الوطنية (CIN)"
          md="6"
          controlId="formStudentNationalId"
          maxLength={8}
        />
      </Row>
    )}
    <Row>
      <StudentField
        form={form}
        name="address"
        label="العنوان"
        controlId="formStudentAddress"
        rows={2}
      />
    </Row>
    {(form.ageCategory === 'teen' || form.ageCategory === 'adult') && (
      <Row>
        <PhoneField
          form={form}
          name="contact_info"
          label="رقم الهاتف (الطالب)"
          md="6"
          controlId="formStudentContact"
        />
        <EmailField
          form={form}
          name="email"
          label="البريد الإلكتروني (الطالب)"
          md="6"
          controlId="formStudentEmail"
        />
      </Row>
    )}

    <hr />
  </>
);

export default PersonalSection;
