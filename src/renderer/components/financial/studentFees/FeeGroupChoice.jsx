import React from 'react';
import { Alert, Button, Form } from 'react-bootstrap';
import { formatTND } from '@renderer/utils/money';

/**
 * For a student in classes of several age groups: which group's fees they pay. `charges` is what
 * useFeeCharges returns.
 */
const FeeGroupChoice = ({ charges }) => {
  const { feeGroup, feeGroupChoice, setFeeGroupChoice, saveFeeGroup, isSavingFeeGroup } = charges;
  if (!(feeGroup?.groups?.length > 1)) return null;

  return (
    <Alert
      variant={feeGroup.needsChoice ? 'warning' : 'light'}
      className="mb-3 border"
      data-section="fee-group"
    >
      <strong>فئة الرسوم:</strong>{' '}
      {feeGroup.needsChoice
        ? 'الطالب في فصول من فئات عمرية برسوم مختلفة. تطبق الرسوم الأعلى حتى تختار الفئة.'
        : `يدفع الطالب رسوم فئة "${feeGroup.group?.name}".`}
      <div className="d-flex gap-2 mt-2 align-items-center">
        <Form.Select
          aria-label="فئة الرسوم"
          value={feeGroupChoice}
          onChange={(e) => setFeeGroupChoice(e.target.value)}
          style={{ maxWidth: '420px' }}
        >
          {feeGroup.groups.map((g) => (
            <option key={g.id} value={g.id}>
              {g.name} — ترسيم {formatTND(g.annualFee)} /{' '}
              {g.paysAnnually
                ? `سنوي ${formatTND(g.classYearFee)}`
                : `شهري ${formatTND(g.monthlyFee)}`}{' '}
              د.ت
            </option>
          ))}
        </Form.Select>
        <Button
          variant="primary"
          size="sm"
          onClick={saveFeeGroup}
          disabled={
            isSavingFeeGroup ||
            (!feeGroup.needsChoice && String(feeGroup.chosenGroupId ?? '') === feeGroupChoice)
          }
        >
          {isSavingFeeGroup ? 'جارٍ الحفظ…' : 'حفظ فئة الرسوم'}
        </Button>
      </div>
      <small className="text-muted d-block mt-1">
        يطبق على رسوم هذه السنة غير المدفوعة وعلى الفواتير القادمة.
      </small>
    </Alert>
  );
};

export default FeeGroupChoice;
