import React from 'react';
import { Form, Row, Col } from 'react-bootstrap';
import { CONDITION_LABELS } from '@renderer/utils/inKindDonation';

// The item details of an in-kind donation, as its description recorded them, row by row.
const ITEM_ROWS = [
  [
    { name: 'item_name', label: 'اسم الصنف', md: '6', value: (data) => data.item_name || '' },
    {
      name: 'item_category',
      label: 'فئة الصنف',
      md: '6',
      value: (data) => data.item_category || '',
    },
  ],
  [
    { name: 'quantity', label: 'الكمية', md: '4', value: (data) => data.quantity ?? '' },
    {
      name: 'unit_value',
      label: 'قيمة الوحدة (تقديري)',
      md: '4',
      value: (data) => data.unit_value ?? '',
    },
    {
      name: 'condition_status',
      label: 'الحالة',
      md: '4',
      value: (data) => CONDITION_LABELS[data.condition_status] || data.condition_status || '',
    },
  ],
];

/**
 * What an edited in-kind donation shares with its inventory item, shown and not edited: the
 * item's details and the amount.
 * @param {object} props
 * @param {object} props.formData - the transaction form's values
 * @param {boolean} props.showItem - the description holds the item's details
 * @param {React.ReactNode} [props.children] - shown in their place when it does not (the
 *   description field)
 */
function InKindDetailsReadOnly({ formData, showItem, children }) {
  return (
    <>
      <Form.Text as="p" className="text-muted mb-3">
        تفاصيل الصنف ومبلغ التبرع مرتبطة بالصنف المسجّل في الجرد ولا تُعدَّل من هنا. لتعديل الصنف
        استعمل تبويب «الجرد».
      </Form.Text>
      {showItem
        ? ITEM_ROWS.map((fields) => (
            <Row key={fields[0].name}>
              {fields.map((field) => (
                <Form.Group key={field.name} as={Col} md={field.md} className="mb-3">
                  <Form.Label>{field.label}</Form.Label>
                  <Form.Control
                    type="text"
                    name={field.name}
                    value={field.value(formData)}
                    readOnly
                  />
                </Form.Group>
              ))}
            </Row>
          ))
        : children}
      <Row>
        <Form.Group as={Col} md="6" className="mb-3">
          <Form.Label>المبلغ (دينار)</Form.Label>
          <Form.Control type="text" name="amount" value={formData.amount ?? ''} readOnly />
        </Form.Group>
      </Row>
    </>
  );
}

export default InKindDetailsReadOnly;
