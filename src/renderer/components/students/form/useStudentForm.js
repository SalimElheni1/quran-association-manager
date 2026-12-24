import { useEffect, useState } from 'react';
import { toast } from 'react-toastify';
import { calculateAge } from '@renderer/utils/age';
import { toDateInputValue } from '@renderer/utils/dates';

export const MIN_STUDENT_AGE = 4;

const EMPTY_STUDENT = {
  name: '',
  date_of_birth: '',
  gender: '',
  address: '',
  contact_info: '',
  email: '',
  status: 'active',
  fee_category: 'CAN_PAY',
  notes: '',
  parent_name: '',
  guardian_relation: '',
  parent_contact: '',
  guardian_email: '',
  emergency_contact_name: '',
  emergency_contact_phone: '',
  health_conditions: '',
  national_id: '',
  school_name: '',
  grade_level: '',
  educational_level: '',
  occupation: '',
  civil_status: 'Single',
  related_family_members: '',
  sponsor_name: '',
  sponsor_phone: '',
  sponsor_cin: '',
  discount_percentage: 0,
  discount_reason: '',
};

/** Which sections of the form a student of this age has: 'kid', 'teen', 'adult', or null. */
export function ageCategoryOf(age) {
  if (age === null) return null;
  if (age >= 18) return 'adult';
  return age >= 13 ? 'teen' : 'kid';
}

/** What the student form holds: the fields, the student's classes and memorization. */
export function useStudentForm({ show, student }) {
  const [data, setData] = useState({});
  const [allClasses, setAllClasses] = useState([]);
  const [selectedClassIds, setSelectedClassIds] = useState([]);
  const [allSurahs, setAllSurahs] = useState([]);
  const [allHizbs, setAllHizbs] = useState([]);
  const [selectedSurahIds, setSelectedSurahIds] = useState([]);
  const [selectedHizbIds, setSelectedHizbIds] = useState([]);
  const age = calculateAge(data.date_of_birth);

  useEffect(() => {
    if (student) {
      setData({
        ...EMPTY_STUDENT,
        ...student,
        date_of_birth: toDateInputValue(student.date_of_birth),
      });
      setSelectedSurahIds(student.surahs?.map((s) => s.id) || []);
      setSelectedHizbIds(student.hizbs?.map((h) => h.id) || []);
      // Load student's current classes
      if (student.classes) {
        setSelectedClassIds(student.classes.map((c) => c.id));
      }
    } else {
      setData(EMPTY_STUDENT);
      setSelectedSurahIds([]);
      setSelectedHizbIds([]);
      setSelectedClassIds([]);
    }

    const fetchMemorizationData = async () => {
      try {
        const surahsData = await window.electronAPI.getSurahs();
        setAllSurahs(surahsData.map((s) => ({ value: s.id, label: `${s.id} - ${s.name_ar}` })));

        const hizbsData = await window.electronAPI.getHizbs();
        setAllHizbs(hizbsData.map((h) => ({ value: h.id, label: `الحزب ${h.hizb_number}` })));
      } catch (error) {
        toast.error('فشل تحميل بيانات الحفظ.');
      }
    };

    if (show) {
      void fetchMemorizationData();
    }
  }, [student, show]);

  // The classes open to the student depend on their gender and age.
  const canChooseClasses = !!data.gender?.trim() && age !== null;
  useEffect(() => {
    const fetchClassesForStudent = async () => {
      if (!canChooseClasses) {
        setAllClasses([]);
        return;
      }
      try {
        const classes = await window.electronAPI.getClassesForStudent({
          studentGender: data.gender,
          studentAge: age,
        });
        setAllClasses(classes.map((c) => ({ value: c.id, label: c.name })));
      } catch (error) {
        console.error('Error loading classes:', error);
        toast.error('فشل تحميل الفصول الدراسية.');
        setAllClasses([]);
      }
    };

    if (show) {
      void fetchClassesForStudent();
    }
  }, [canChooseClasses, data.gender, age, show]);

  const handleChange = (e) => {
    const { name, value } = e.target;
    setData((prev) => ({ ...prev, [name]: value }));
  };

  /** The student as it is saved. */
  const toSavedStudent = () => ({
    ...data,
    classIds: selectedClassIds,
    surahIds: selectedSurahIds,
    hizbIds: selectedHizbIds,
    fee_category: data.fee_category || 'CAN_PAY',
    sponsor_name: data.sponsor_name || null,
    sponsor_phone: data.sponsor_phone || null,
    sponsor_cin: data.sponsor_cin || null,
  });

  return {
    data,
    handleChange,
    age,
    ageCategory: ageCategoryOf(age),
    isTooYoung: age !== null && age < MIN_STUDENT_AGE,
    classes: { all: allClasses, selected: selectedClassIds, select: setSelectedClassIds },
    surahs: { all: allSurahs, selected: selectedSurahIds, select: setSelectedSurahIds },
    hizbs: { all: allHizbs, selected: selectedHizbIds, select: setSelectedHizbIds },
    toSavedStudent,
  };
}
