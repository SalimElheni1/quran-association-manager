import React from 'react';
import { Row } from 'react-bootstrap';
import StudentField, { EmailField, PhoneField } from './StudentField';

/** The guardian of a student between 5 and 13. */
export const GuardianSection = ({ form }) => {
  if (form.age === null || form.age < 5 || form.age > 13) return null;
  return (
    <>
      <h5 className="form-section-title">معلومات ولي الأمر</h5>
      <Row>
        <StudentField
          form={form}
          name="parent_name"
          label="اسم ولي الأمر"
          md="6"
          controlId="formParentName"
        />
        <StudentField
          form={form}
          name="guardian_relation"
          label="صلة القرابة"
          md="6"
          controlId="formGuardianRelation"
        />
      </Row>
      <Row>
        <PhoneField
          form={form}
          name="parent_contact"
          label="رقم هاتف ولي الأمر"
          md="6"
          controlId="formParentContact"
        />
        <EmailField
          form={form}
          name="guardian_email"
          label="بريد ولي الأمر الإلكتروني"
          md="6"
          controlId="formGuardianEmail"
        />
      </Row>
      <hr />
    </>
  );
};

/** Who to call in an emergency, and health conditions: for every age. */
export const EmergencySection = ({ form }) => {
  if (!form.ageCategory) return null;
  return (
    <>
      <h5 className="form-section-title">معلومات الطوارئ والصحة</h5>
      <Row>
        <StudentField
          form={form}
          name="emergency_contact_name"
          label="اسم جهة الاتصال في حالات الطوارئ"
          md="6"
          controlId="formEmergencyContactName"
        />
        <PhoneField
          form={form}
          name="emergency_contact_phone"
          label="رقم هاتف الطوارئ"
          md="6"
          controlId="formEmergencyContactPhone"
        />
      </Row>
      <Row>
        <StudentField
          form={form}
          name="health_conditions"
          label="الحالات الصحية (إن وجدت)"
          controlId="formHealthConditions"
          rows={2}
        />
      </Row>
      <hr />
    </>
  );
};

/** School for a kid or a teen, education and work for an adult. */
export const StudyAndWorkSection = ({ form }) => {
  if (!form.ageCategory) return null;
  return (
    <>
      <h5 className="form-section-title">المعلومات الدراسية والمهنية</h5>
      {form.ageCategory === 'adult' ? (
        <Row>
          <StudentField
            form={form}
            name="educational_level"
            label="المستوى التعليمي"
            md="6"
            controlId="formEducationalLevel"
          />
          <StudentField
            form={form}
            name="occupation"
            label="المهنة"
            md="6"
            controlId="formOccupation"
          />
        </Row>
      ) : (
        <Row>
          <StudentField
            form={form}
            name="school_name"
            label="اسم المدرسة/المؤسسة"
            md="6"
            controlId="formSchoolName"
          />
          <StudentField
            form={form}
            name="grade_level"
            label="المستوى الدراسي"
            md="6"
            controlId="formGradeLevel"
          />
        </Row>
      )}
      <hr />
    </>
  );
};

/** Civil status and family members: for adults. */
export const CivilStatusSection = ({ form }) => {
  if (form.ageCategory !== 'adult') return null;
  return (
    <>
      <h5 className="form-section-title">الحالة المدنية والعائلية</h5>
      <Row>
        <StudentField
          form={form}
          name="civil_status"
          label="الحالة المدنية"
          md="6"
          controlId="formCivilStatus"
          emptyValue="Single"
        >
          <option value="Single">أعزب/عزباء</option>
          <option value="Married">متزوج/متزوجة</option>
          <option value="Divorced">مطلق/مطلقة</option>
          <option value="Widowed">أرمل/أرملة</option>
        </StudentField>
      </Row>
      <Row>
        <StudentField
          form={form}
          name="related_family_members"
          label="أفراد العائلة المسجلون (لأغراض الخصم)"
          controlId="formRelatedFamily"
          rows={2}
          placeholder="مثال: الزوجة فاطمة، الابن علي"
        />
      </Row>
      <hr />
    </>
  );
};
