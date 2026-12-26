import React from 'react';
import { Row } from 'react-bootstrap';
import StudentField, { PhoneField } from './StudentField';

/** Whether the student pays, who sponsors them, and their discount. */
const FeesSection = ({ form }) => (
  <>
    <h5 className="form-section-title">معلومات الرسوم</h5>
    <Row>
      <StudentField
        form={form}
        name="fee_category"
        label="فئة الرسوم"
        md="6"
        controlId="formFeeCategory"
        emptyValue="CAN_PAY"
      >
        <option value="CAN_PAY">يستطيع الدفع</option>
        <option value="EXEMPT">معفى من الرسوم</option>
        <option value="SPONSORED">مكفول</option>
      </StudentField>
    </Row>
    {form.data.fee_category === 'SPONSORED' && (
      <Row>
        <StudentField
          form={form}
          name="sponsor_name"
          label="اسم الكافل"
          md="4"
          controlId="formSponsorName"
        />
        <PhoneField
          form={form}
          name="sponsor_phone"
          label="هاتف الكافل"
          md="4"
          controlId="formSponsorPhone"
        />
        <StudentField
          form={form}
          name="sponsor_cin"
          label="رقم الهوية الوطنية الكافل (CIN)"
          md="4"
          controlId="formSponsorCin"
          maxLength={8}
        />
      </Row>
    )}
    <Row>
      <StudentField
        form={form}
        name="discount_percentage"
        label="نسبة الخصم (%)"
        md="6"
        controlId="formDiscountPercentage"
        type="number"
        min="0"
        max="100"
        step="5"
        emptyValue={0}
        help="للعائلات أو الحالات الخاصة (مثال: 30 للخصم 30%)"
      />
    </Row>
    {form.data.discount_percentage > 0 && (
      <Row>
        <StudentField
          form={form}
          name="discount_reason"
          label="سبب الخصم"
          controlId="formDiscountReason"
          rows={2}
          placeholder="مثال: خصم عائلي - 3 أطفال"
        />
      </Row>
    )}
  </>
);

export default FeesSection;
