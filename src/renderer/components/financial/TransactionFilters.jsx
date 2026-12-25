import React from 'react';
import { Form, InputGroup } from 'react-bootstrap';
import SearchIcon from '@renderer/components/icons/SearchIcon';

/** The income types of a category, or of all of them. */
const incomeTypesOf = (kinds, category) => [
  ...new Set(
    kinds
      .filter((kind) => !category || kind.category === category)
      .flatMap((kind) => kind.incomeTypes),
  ),
];

/** A column's choices, after «… (الكل)», which filters nothing. */
const ColumnSelect = ({ label, choices, value, onChange, disabled }) => {
  // The chosen one stays, also when the last row that had it is gone: the list is still filtered.
  const listed = value && !choices.includes(value) ? [...choices, value] : choices;
  return (
    <Form.Select
      value={value || ''}
      onChange={(e) => onChange(e.target.value)}
      className="filter-select"
      aria-label={label}
      disabled={disabled}
    >
      <option value="">{label} (الكل)</option>
      {listed.map((choice) => (
        <option key={choice} value={choice}>
          {choice}
        </option>
      ))}
    </Form.Select>
  );
};

/**
 * The filters above the incomes or the expenses.
 * @param {object} props
 * @param {'INCOME'|'EXPENSE'} props.type
 * @param {object} props.filters
 * @param {{category: string, incomeTypes: string[]}[]} props.kinds - what the list can be filtered
 *   by, as transactions:get gives it
 * @param {(filters: object) => void} props.onChange
 */
function TransactionFilters({ type, filters, kinds, onChange }) {
  // Other filters change what the pages hold: start again from the first page.
  const change = (changes) => onChange({ ...filters, ...changes, page: 1 });

  const incomeTypes = incomeTypesOf(kinds, filters.category);

  // The types follow the category: one it doesn't have would leave the list empty.
  const handleCategory = (category) => {
    const keepsType = incomeTypesOf(kinds, category).includes(filters.incomeType);
    change({ category, incomeType: keepsType ? filters.incomeType : '' });
  };

  return (
    <div className="filter-bar filter-row mb-3">
      <InputGroup className="search-input-group">
        <InputGroup.Text>
          <SearchIcon />
        </InputGroup.Text>
        <Form.Control
          type="search"
          placeholder="البحث..."
          value={filters.searchTerm || ''}
          onChange={(e) => change({ searchTerm: e.target.value })}
        />
      </InputGroup>

      <ColumnSelect
        label="الفئة"
        choices={kinds.map((kind) => kind.category)}
        value={filters.category}
        onChange={handleCategory}
      />
      {type === 'INCOME' && (
        <ColumnSelect
          label="نوع المدخول"
          choices={incomeTypes}
          value={filters.incomeType}
          onChange={(incomeType) => change({ incomeType })}
          disabled={Boolean(filters.category) && incomeTypes.length === 0} // goods have no type
        />
      )}

      <div className="filter-dates">
        <Form.Control
          type="date"
          value={filters.startDate || ''}
          onChange={(e) => change({ startDate: e.target.value })}
          placeholder="من تاريخ"
        />
        <Form.Control
          type="date"
          value={filters.endDate || ''}
          onChange={(e) => change({ endDate: e.target.value })}
          placeholder="إلى تاريخ"
        />
      </div>
    </div>
  );
}

export default TransactionFilters;
