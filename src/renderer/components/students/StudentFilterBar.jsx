import React, { useEffect, useState } from 'react';
import { Form, InputGroup } from 'react-bootstrap';
import { toast } from 'react-toastify';
import ShowDeletedSwitch from '@renderer/components/common/ShowDeletedSwitch';
import SearchIcon from '@renderer/components/icons/SearchIcon';
import SelectionFilter from './SelectionFilter';

/** The search box and filters of the students list; `setFilter(name, value)` changes one. */
const StudentFilterBar = ({ filters, setFilter, canShowDeleted }) => {
  const [surahs, setSurahs] = useState([]);
  const [hizbs, setHizbs] = useState([]);

  // Loaded once, not with every search.
  useEffect(() => {
    const fetchFilterData = async () => {
      try {
        const surahsData = await window.electronAPI.getSurahs();
        setSurahs(surahsData.map((s) => ({ value: s.id, label: `${s.id} - ${s.name_ar}` })));

        const hizbsData = await window.electronAPI.getHizbs();
        setHizbs(hizbsData.map((h) => ({ value: h.id, label: `الحزب ${h.hizb_number}` })));
      } catch (err) {
        console.error('Error loading filter data:', err);
        toast.error('فشل تحميل بيانات التصفية.');
      }
    };
    void fetchFilterData();
  }, []);

  return (
    <div className="filter-bar">
      <InputGroup className="search-input-group">
        <InputGroup.Text>
          <SearchIcon />
        </InputGroup.Text>
        <Form.Control
          type="search"
          placeholder="البحث بالاسم أو الرقم التعريفي..."
          value={filters.searchTerm}
          onChange={(e) => setFilter('searchTerm', e.target.value)}
        />
      </InputGroup>
      <div className="filter-controls">
        <Form.Select
          aria-label="Filter by gender"
          value={filters.genderFilter}
          onChange={(e) => setFilter('genderFilter', e.target.value)}
          className="filter-select"
        >
          <option value="all">الجنس (الكل)</option>
          <option value="Male">ذكر</option>
          <option value="Female">أنثى</option>
        </Form.Select>
        <Form.Select
          aria-label="Filter by status"
          value={filters.statusFilter}
          onChange={(e) => setFilter('statusFilter', e.target.value)}
          className="filter-select"
        >
          <option value="all">الحالة (الكل)</option>
          <option value="active">نشط</option>
          <option value="inactive">غير نشط</option>
        </Form.Select>
        <Form.Select
          aria-label="Filter by fee category"
          value={filters.feeCategoryFilter}
          onChange={(e) => setFilter('feeCategoryFilter', e.target.value)}
          className="filter-select"
        >
          <option value="all">فئة الرسوم (الكل)</option>
          <option value="CAN_PAY">قادر على الدفع</option>
          <option value="EXEMPT">معفى من الدفع</option>
          <option value="SPONSORED">مكفول</option>
        </Form.Select>
        {canShowDeleted && (
          <ShowDeletedSwitch
            id="students-show-deleted"
            checked={filters.showDeleted}
            onChange={(value) => setFilter('showDeleted', value)}
          />
        )}
        <Form.Control
          type="number"
          placeholder="العمر (من)"
          value={filters.minAgeFilter}
          onChange={(e) => setFilter('minAgeFilter', e.target.value)}
          className="age-filter-input"
        />
        <Form.Control
          type="number"
          placeholder="العمر (إلى)"
          value={filters.maxAgeFilter}
          onChange={(e) => setFilter('maxAgeFilter', e.target.value)}
          className="age-filter-input"
        />
        <SelectionFilter
          label="تصفية حسب السور"
          title="اختر السور"
          placeholder="اختر السور..."
          countLabel="سورة محددة"
          items={surahs}
          selected={filters.surahIds}
          onChange={(ids) => setFilter('surahIds', ids)}
        />
        <SelectionFilter
          label="تصفية حسب الحزب"
          title="اختر الأحزاب"
          placeholder="اختر الأحزاب..."
          countLabel="حزب محدد"
          items={hizbs}
          selected={filters.hizbIds}
          onChange={(ids) => setFilter('hizbIds', ids)}
        />
      </div>
    </div>
  );
};

export default StudentFilterBar;
