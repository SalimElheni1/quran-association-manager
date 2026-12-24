import React from 'react';
import { Row, Col, Form, InputGroup } from 'react-bootstrap';
import SearchIcon from '@renderer/components/icons/SearchIcon';
import { useCategories } from '@renderer/hooks/useCategories';
import { INCOME_TYPE_LABELS } from '@renderer/utils/incomeTypes';

// Recorded by the student fees tab only: not a category the expense form offers.
const FEE_REFUND_CATEGORY = 'استرجاع رسوم';

/** Incomes are filtered by what the table shows under «نوع المدخول». */
const IncomeTypeSelect = ({ value, onChange }) => (
  <Form.Select
    value={value || ''}
    onChange={(e) => onChange('incomeType', e.target.value)}
    className="filter-select"
    aria-label="نوع المدخول"
  >
    <option value="">كل الأنواع</option>
    {INCOME_TYPE_LABELS.map((label) => (
      <option key={label} value={label}>
        {label}
      </option>
    ))}
  </Form.Select>
);

const ExpenseCategorySelect = ({ value, onChange }) => {
  const { categories } = useCategories('EXPENSE');
  return (
    <Form.Select
      value={value || ''}
      onChange={(e) => onChange('category', e.target.value)}
      className="filter-select"
      aria-label="الفئة"
    >
      <option value="">كل الفئات</option>
      {[...categories.map((category) => category.name), FEE_REFUND_CATEGORY].map((name) => (
        <option key={name} value={name}>
          {name}
        </option>
      ))}
    </Form.Select>
  );
};

function TransactionFilters({ type, filters, onChange }) {
  // Other filters change what the pages hold: start again from the first page.
  const handleChange = (field, value) => {
    onChange({ ...filters, [field]: value, page: 1 });
  };

  return (
    <div className="filter-bar grid-layout mb-3 w-100">
      <Row className="g-2 align-items-center">
        <Col xs={12} md={5} lg={4}>
          <InputGroup className="search-input-group">
            <InputGroup.Text>
              <SearchIcon />
            </InputGroup.Text>
            <Form.Control
              type="search"
              placeholder="البحث..."
              value={filters.searchTerm || ''}
              onChange={(e) => handleChange('searchTerm', e.target.value)}
            />
          </InputGroup>
        </Col>

        <Col xs={12} md={3} lg={3}>
          {type === 'INCOME' ? (
            <IncomeTypeSelect value={filters.incomeType} onChange={handleChange} />
          ) : (
            <ExpenseCategorySelect value={filters.category} onChange={handleChange} />
          )}
        </Col>

        <Col xs={6} md={2} lg={2}>
          <Form.Control
            type="date"
            value={filters.startDate || ''}
            onChange={(e) => handleChange('startDate', e.target.value)}
            placeholder="من تاريخ"
          />
        </Col>

        <Col xs={6} md={2} lg={3}>
          <Form.Control
            type="date"
            value={filters.endDate || ''}
            onChange={(e) => handleChange('endDate', e.target.value)}
            placeholder="إلى تاريخ"
          />
        </Col>
      </Row>
    </div>
  );
}

export default TransactionFilters;
