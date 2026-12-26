import React from 'react';
import { Col, Form } from 'react-bootstrap';

/**
 * One labelled field of the student form. `form` is what useStudentForm returns; `children` are
 * the options of a select; `rows` makes it a text area; the rest goes to the input.
 */
const StudentField = ({
  form,
  name,
  label,
  controlId,
  md,
  help,
  rows,
  type = 'text',
  emptyValue = '',
  children,
  ...input
}) => {
  const field = { name, value: form.data[name] || emptyValue, onChange: form.handleChange };
  return (
    <Form.Group as={Col} md={md} className="mb-3" controlId={controlId}>
      <Form.Label>{label}</Form.Label>
      {children && (
        <Form.Select {...field} {...input}>
          {children}
        </Form.Select>
      )}
      {!children && rows && <Form.Control as="textarea" rows={rows} {...field} {...input} />}
      {!children && !rows && <Form.Control type={type} {...field} {...input} />}
      {help && <Form.Text className="text-muted">{help}</Form.Text>}
    </Form.Group>
  );
};

/** An eight-digit phone number. */
export const PhoneField = (props) => (
  <StudentField maxLength={8} help="(يجب أن يتكون من 8 أرقام)" {...props} />
);

export const EmailField = (props) => (
  <StudentField type="email" help="(مثال: user@example.com)" {...props} />
);

export default StudentField;
