import React, { useState, useEffect } from 'react';
import { Modal, Button, Form, Row, Col } from 'react-bootstrap';
import { toast } from 'react-toastify';
import { useCategories } from '@renderer/hooks/useCategories';
import { CASH_INCOME_TYPES } from '@renderer/utils/incomeTypes';
import { IN_KIND_CATEGORY, parseInKindDetails } from '@renderer/utils/inKindDonation';
import InKindFields from '@renderer/components/financial/transactionForm/InKindFields';
import MoneyFields from '@renderer/components/financial/transactionForm/MoneyFields';
import {
  breaksCashLimit,
  CASH_DONATION_CATEGORY,
  CASH_LIMIT_MESSAGE,
  formTitle,
  initialFormData,
  toSavedTransaction,
} from '@renderer/components/financial/transactionForm/transactionForm';
import InKindDetailsReadOnly from '@renderer/components/financial/InKindDetailsReadOnly';

function TransactionModal({
  show,
  onHide,
  onSave,
  transaction,
  type,
  defaultCategory,
  customTitle,
}) {
  const [formData, setFormData] = useState({});
  const [inKindCategories, setInKindCategories] = useState([]);
  const [isSaving, setIsSaving] = useState(false);
  const isEditMode = !!transaction;

  const { categories } = useCategories(type);
  const filteredCategories = categories.filter((cat) => cat.name !== 'مداخيل أخرى');

  // Fetch in-kind categories
  useEffect(() => {
    if (show && type === 'INCOME') {
      window.electronAPI
        .getInKindCategories()
        .then(setInKindCategories)
        .catch(() => {});
    }
  }, [show, type]);

  useEffect(() => {
    setFormData(initialFormData(transaction, defaultCategory));
  }, [transaction, show, defaultCategory]);

  const isInKindDonation = formData.category === IN_KIND_CATEGORY;
  const isCashDonation = formData.category === CASH_DONATION_CATEGORY;
  // What an in-kind donation shares with its inventory item is not edited here.
  const isInKindEdit = isEditMode && isInKindDonation;
  const storedDetails = isInKindEdit ? parseInKindDetails(transaction.description) : null;

  // An income of an older version keeps its type, also one no longer offered («زكاة»).
  const storedType = transaction?.receipt_type;
  const incomeTypes =
    storedType && !CASH_INCOME_TYPES.includes(storedType)
      ? [...CASH_INCOME_TYPES, storedType]
      : CASH_INCOME_TYPES;

  const amountWarning = breaksCashLimit(formData, transaction) ? CASH_LIMIT_MESSAGE : '';

  const handleChange = (e) => {
    const { name, value } = e.target;
    setFormData((prev) => ({ ...prev, [name]: value }));
  };

  const handleSubmit = (e) => {
    e.preventDefault();
    if (isSaving) return;

    // Validate receipt_type for cash donations
    if (isCashDonation && !formData.receipt_type) {
      toast.error('الرجاء تحديد نوع الإيصال');
      return;
    }
    if (amountWarning) {
      toast.error(amountWarning);
      return;
    }

    setIsSaving(true);
    void Promise.resolve(
      onSave(
        toSavedTransaction(formData, { type, isEditMode }),
        transaction ? transaction.id : null,
      ),
    ).finally(() => setIsSaving(false));
  };

  // Shown when the transaction is not an in-kind donation, or is one being edited whose
  // description does not hold its item's details.
  const descriptionRow = (
    <Row>
      <Form.Group as={Col} className="mb-3">
        <Form.Label>الوصف</Form.Label>
        <Form.Control
          as="textarea"
          rows={2}
          name="description"
          value={formData.description || ''}
          onChange={handleChange}
        />
      </Form.Group>
    </Row>
  );

  return (
    <Modal show={show} onHide={onHide} centered size="lg" backdrop="static">
      <Form onSubmit={handleSubmit}>
        <Modal.Header closeButton>
          <Modal.Title>
            {customTitle || formTitle({ type, isEditMode, isInKindDonation })}
          </Modal.Title>
        </Modal.Header>

        <Modal.Body>
          <Row>
            <Form.Group as={Col} md={defaultCategory ? '6' : '4'} className="mb-3">
              <Form.Label>
                التاريخ <span className="text-danger">*</span>
              </Form.Label>
              <Form.Control
                type="date"
                name="transaction_date"
                value={formData.transaction_date || ''}
                onChange={handleChange}
                required
              />
            </Form.Group>

            {!defaultCategory && (
              <Form.Group as={Col} md="4" className="mb-3">
                <Form.Label>
                  الفئة <span className="text-danger">*</span>
                </Form.Label>
                <Form.Select
                  name="category"
                  value={formData.category || ''}
                  onChange={handleChange}
                  required
                >
                  <option value="">اختر الفئة</option>
                  {filteredCategories.map((cat) => (
                    <option key={cat.id} value={cat.name}>
                      {cat.name}
                    </option>
                  ))}
                </Form.Select>
              </Form.Group>
            )}

            <Form.Group as={Col} md={defaultCategory ? '6' : '4'} className="mb-3">
              <Form.Label>
                رقم الوصل {isInKindDonation ? '' : <span className="text-danger">*</span>}
              </Form.Label>
              <Form.Control
                type="text"
                name="voucher_number"
                value={formData.voucher_number || ''}
                onChange={handleChange}
                placeholder={!isInKindDonation ? 'مثال: 001' : 'اختياري'}
                required={!isInKindDonation}
              />
            </Form.Group>
          </Row>

          {type === 'INCOME' && isCashDonation && (
            <Row>
              <Form.Group as={Col} className="mb-3">
                <Form.Label>
                  نوع المدخول <span className="text-danger">*</span>
                </Form.Label>
                <Form.Select
                  name="receipt_type"
                  value={formData.receipt_type || ''}
                  onChange={handleChange}
                  required
                >
                  <option value="">اختر نوع المدخول</option>
                  {incomeTypes.map((incomeType) => (
                    <option key={incomeType} value={incomeType}>
                      {incomeType}
                    </option>
                  ))}
                </Form.Select>
              </Form.Group>
            </Row>
          )}

          {!isInKindDonation && (
            <MoneyFields
              formData={formData}
              handleChange={handleChange}
              amountWarning={amountWarning}
            />
          )}

          {/* An in-kind donation's item details take the place of the description. */}
          {isInKindEdit && (
            <InKindDetailsReadOnly formData={formData} showItem={Boolean(storedDetails)}>
              {descriptionRow}
            </InKindDetailsReadOnly>
          )}
          {isInKindDonation && !isInKindEdit && (
            <InKindFields
              formData={formData}
              handleChange={handleChange}
              categories={inKindCategories}
            />
          )}
          {!isInKindDonation && descriptionRow}

          <Row>
            <Form.Group as={Col} md="6" className="mb-3">
              <Form.Label>{type === 'INCOME' ? 'اسم المتبرع' : 'المستفيد / الجهة'}</Form.Label>
              <Form.Control
                type="text"
                name="related_person_name"
                value={formData.related_person_name || ''}
                onChange={handleChange}
                placeholder={type === 'INCOME' ? 'اسم المتبرع' : 'مثال: STEG, محمد العربي...'}
              />
            </Form.Group>
            <Form.Group as={Col} md="6" className="mb-3">
              <Form.Label>رقم بطاقة التعريف الوطنية</Form.Label>
              <Form.Control
                type="text"
                name="donor_cin"
                value={formData.donor_cin || ''}
                onChange={handleChange}
                placeholder="CIN (اختياري)"
                maxLength="8"
              />
            </Form.Group>
          </Row>
        </Modal.Body>

        <Modal.Footer>
          <Button variant="secondary" onClick={onHide}>
            إلغاء
          </Button>
          <Button variant="primary" type="submit" disabled={!!amountWarning || isSaving}>
            {isSaving ? 'جارٍ الحفظ…' : isEditMode ? 'حفظ التعديلات' : 'حفظ'}
          </Button>
        </Modal.Footer>
      </Form>
    </Modal>
  );
}

export default TransactionModal;
