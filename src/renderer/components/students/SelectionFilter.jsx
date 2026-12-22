import React, { useState } from 'react';
import { Button, Form } from 'react-bootstrap';
import SelectionModal from '@renderer/components/SelectionModal';

/**
 * A filter by several items (surahs, hizbs) chosen in a dialog; nothing changes until the choice
 * is saved. `items` are {value, label}; `selected` are values.
 */
const SelectionFilter = ({ label, title, placeholder, countLabel, items, selected, onChange }) => {
  const [isOpen, setIsOpen] = useState(false);
  const [pending, setPending] = useState([]);

  const open = () => {
    setPending([...selected]);
    setIsOpen(true);
  };

  const save = () => {
    onChange(pending);
    setIsOpen(false);
  };

  return (
    <>
      <div style={{ marginLeft: '10px', display: 'flex', flexDirection: 'column', gap: '5px' }}>
        <Form.Label style={{ fontSize: '14px', fontWeight: 'bold', margin: '0' }}>
          {label}
        </Form.Label>
        <Button
          variant="outline-primary"
          size="sm"
          onClick={open}
          style={{
            fontSize: '12px',
            padding: '5px 10px',
            whiteSpace: 'nowrap',
            overflow: 'hidden',
            textOverflow: 'ellipsis',
          }}
        >
          {selected.length > 0 ? `${selected.length} ${countLabel}` : placeholder}
        </Button>
      </div>
      <SelectionModal
        show={isOpen}
        handleClose={() => setIsOpen(false)}
        title={title}
        items={items}
        selectedItems={pending}
        onSelectionChange={setPending}
        onSave={save}
      />
    </>
  );
};

export default SelectionFilter;
