# Import / Export Field Mapping

The Arabic column headers the Excel import expects and the export writes, and the database
columns they map to. The code is the reference: required headers are in
`src/main/importConstants.js` (and `REQUIRED_COLUMNS` in `importManager.js`), row mapping in the
modules of `src/main/excelImport/`, export columns in `src/main/export/exportData.js`, and the
import template in `src/main/export/templateSheets.js`. Update this file when you change them.

- Each sheet is named after its table in Arabic (e.g. «الطلاب»). A workbook can contain any of
  the sheets; the import wizard lets the user pick which to import.
- A row with a matricule (الرقم التعريفي, or الرقم التسلسلي for a transaction) **corrects** that
  record; a blank optional cell leaves the stored value. A row without one is created and gets a new
  matricule. Rows of classes and attendance are always added.
- Headers marked **required** must be present in the sheet.

## How cells are read

Each column has a kind (`src/main/excelImport/cells.js`). A cell that does not fit refuses its row,
with the reason and what is accepted in Arabic; the other rows are imported.

| Kind | Accepted |
|---|---|
| Text | What Excel shows: the digits of a number (phones, identity numbers), the result of a formula |
| Date | A date cell, `2026-10-05`, or `05/10/2026` with the day first |
| Amount | A number, or text with a decimal comma or point (`12,500` is 12.5) |
| Whole number | 0 or more |
| Words | The words below, with or without their hamza and vowel marks, or the stored code |
| Schedule | «الإثنين 08:00-10:00; السبت بعد صلاة العصر»: a day, then hours or «بعد صلاة» with الفجر, العصر, المغرب or العشاء. Sessions are separated by `;` or a new line. The stored JSON is read too |

| Sheet | Column | Words (others accepted) |
|---|---|---|
| الطلاب، المعلمون | الجنس | ذكر، أنثى |
| الطلاب، المستخدمون | الحالة | نشط، غير نشط |
| الطلاب، المستخدمون | الحالة الاجتماعية | أعزب/عزباء، متزوج/متزوجة، مطلق/مطلقة، أرمل/أرملة (or one of the two words) |
| الطلاب | فئة الرسوم | يستطيع الدفع (قادر على الدفع، يدفع)، مكفول (طالب مكفول)، معفى من الرسوم (معفى، معفى من الدفع) |
| المستخدمون | نوع التوظيف | متطوع، بعقد (عقد) |
| المستخدمون | الدور | مدير النظام (مدير عام)، الهيئة المديرة (مدير)، مسؤول مالي (محاسب)، مشرف حصص (مشرف جلسات) |
| الفصول | الحالة | قيد الانتظار (معلق)، نشط، منتهي (مكتمل) |
| الفصول | الجنس | رجال (ذكر، ذكور)، نساء (أنثى، إناث)، أطفال، مختلط (الكل) |
| المخزون | الحالة | جديد، جيد، مقبول، رديء |
| الحضور | الحالة | حاضر، غائب، متأخر |

---

## Students (ورقة: "الطلاب")

| Arabic header | UI key | DB column / SQL expression | Notes |
|---|---:|---|---|
| الرقم التعريفي | matricule | matricule | Blank for a new student |
| الاسم واللقب | name | name | **Required** |
| تاريخ الميلاد | date_of_birth | date_of_birth | Date |
| الجنس | gender | gender | Words |
| العنوان | address | address | |
| رقم الهاتف | contact_info | contact_info | |
| البريد الإلكتروني | email | email | |
| تاريخ التسجيل | enrollment_date | enrollment_date | **Export only** |
| الحالة | status | status | Words. A corrected student is billed again when it changes |
| مستوى الحفظ | memorization_level | the memorised surahs and hizbs | **Export only.** The column left the table with migration 027: a row that fills it is refused |
| ملاحظات | notes | notes | |
| اسم ولي الأمر (طفل) | parent_name | parent_name | For child records |
| صلة القرابة (طفل) | guardian_relation | guardian_relation | |
| هاتف ولي الأمر (طفل) | parent_contact | parent_contact | |
| البريد الإلكتروني للولي (طفل) | guardian_email | guardian_email | |
| جهة الاتصال في حالات الطوارئ (طفل) | emergency_contact_name | emergency_contact_name | |
| هاتف الطوارئ (طفل) | emergency_contact_phone | emergency_contact_phone | |
| الحالة الصحية (طفل) | health_conditions | health_conditions | |
| رقم الهوية | national_id | national_id | |
| اسم المدرسة (طفل) | school_name | school_name | |
| المستوى الدراسي (طفل) | grade_level | grade_level | |
| المستوى التعليمي (راشد) | educational_level | educational_level | |
| المهنة (راشد) | occupation | occupation | |
| الحالة الاجتماعية (راشد) | civil_status | civil_status | Words |
| أفراد العائلة المسجلون (راشد) | related_family_members | related_family_members | |
| فئة الرسوم | fee_category | fee_category | Words. A corrected student is billed again when it changes |
| اسم الكفيل | sponsor_name | sponsor_name | |
| هاتف الكفيل | sponsor_phone | sponsor_phone | |
| رقم هوية الكفيل | sponsor_cin | sponsor_cin | |
| ملاحظات المساعدة المالية | financial_assistance_notes | financial_assistance_notes | |

---

## Teachers (المعلمون)

| Arabic header | UI key | DB column / SQL expression | Notes |
|---|---:|---|---|
| الرقم التعريفي | matricule | matricule | Optional; used to update existing teacher |
| الاسم واللقب | name | name | **Required** |
| رقم الهوية | national_id | national_id | |
| رقم الهاتف | contact_info | contact_info | |
| البريد الإلكتروني | email | email | |
| العنوان | address | address | |
| تاريخ الميلاد | date_of_birth | date_of_birth | Date |
| الجنس | gender | gender | Words |
| المستوى التعليمي | educational_level | educational_level | |
| التخصص | specialization | specialization | |
| سنوات الخبرة | years_of_experience | years_of_experience | Whole number |
| أوقات التوفر | availability | availability | Free text (e.g., 'morning', 'evening') |
| ملاحظات | notes | notes | |

---

## Users (المستخدمون)

| Arabic header | UI key | DB column / SQL expression | Notes |
|---|---:|---|---|
| الرقم التعريفي | matricule | matricule | If present, used to update existing user |
| اسم المستخدم | username | username | **Required**. Unique login name |
| الاسم الأول | first_name | first_name | **Required** |
| اللقب | last_name | last_name | **Required** |
| تاريخ الميلاد | date_of_birth | date_of_birth | Date |
| رقم الهوية | national_id | national_id | |
| البريد الإلكتروني | email | email | |
| رقم الهاتف | phone_number | phone_number | |
| المهنة | occupation | occupation | |
| الحالة الاجتماعية | civil_status | civil_status | Words |
| نوع التوظيف | employment_type | employment_type | **Required**. Words |
| تاريخ البدء | start_date | start_date | Date |
| تاريخ الانتهاء | end_date | end_date | Date |
| الدور | role | `user_roles` | **Required**. Words, or a role name (e.g. FinanceManager); stored as a row in `user_roles`, not a column |
| الحالة | status | status | Words |
| ملاحظات | notes | notes | |

---

## Groups (المجموعات)

| Arabic header | UI key | DB column | Notes |
|---|---:|---|---|
| الرقم التعريفي | matricule | matricule | Optional identifier |
| اسم المجموعة | name | name | **Required** |
| الوصف | description | description | |
| الفئة | category | category | **Required**. e.g. 'رجال' / 'نساء' |

---

## Classes (الفصول)

| Arabic header | UI key | DB column / expression | Notes |
|---|---:|---|---|
| اسم الفصل | name | c.name | **Required** |
| معرف المعلم | teacher_matricule | teacher_id (lookup by `teachers.matricule`) | **Required header**. A row may leave it empty and give اسم المعلم instead |
| اسم المعلم | teacher_name | t.name as teacher_name | Import: teacher looked up by name when there is no matricule. Export: `LEFT JOIN teachers t ON c.teacher_id = t.id` |
| نوع الفصل | class_type | c.class_type | |
| الجدول الزمني | schedule | c.schedule | Schedule (the header «الجدول الزمني (JSON)» is also read) |
| تاريخ البدء | start_date | c.start_date | Date |
| تاريخ الانتهاء | end_date | c.end_date | Date |
| السعة | capacity | c.capacity | Whole number |
| الجنس | gender | c.gender | Words |
| الحالة | status | c.status | Words |

---

## Inventory (المخزون)

| Arabic header | UI key | DB column | Notes |
|---|---:|---|---|
| الرقم التعريفي | matricule | matricule | Optional |
| اسم العنصر | item_name | item_name | **Required**. Without a matricule, an item that already has this name gets the quantity added |
| الفئة | category | category | **Required** |
| الكمية | quantity | quantity | **Required**. Whole number |
| قيمة الوحدة | unit_value | unit_value | **Required**. Amount |
| تاريخ الاقتناء | acquisition_date | acquisition_date | Date |
| مصدر الاقتناء | acquisition_source | acquisition_source | |
| الحالة | condition_status | condition_status | Words |
| موقع التخزين | location | location | |
| ملاحظات | notes | notes | |

---

## Attendance (الحضور)

| Arabic header | UI key | DB column / SQL expression | Notes |
|---|---:|---|---|
| الرقم التعريفي للطالب | student_matricule | s.matricule or s.id lookup by matricule | **Required**. Import uses matricule to resolve student id |
| اسم الفصل | class_name | c.name or c.id lookup | **Required** |
| التاريخ | date | a.date | **Required**. Date |
| الحالة | status | a.status | **Required**. Words |

---

## Financial Operations (العمليات المالية)

Rows become `transactions`. Arabic type, category and payment-method values are mapped to the stored codes (e.g. «مدخول» → `INCOME`, «نقدي» → `CASH`).

| Arabic header | UI key | DB column | Notes |
|---|---:|---|---|
| الرقم التسلسلي | matricule | matricule | Optional. A correction follows the rules of the income and expense screens |
| النوع | type | type | **Required**. «مدخول» / «مصروف» (or «إيراد» / «مصاريف») |
| الفئة | category | category | **Required**. An income: «نقدي» (stored as «التبرعات النقدية») or «عيني» («التبرعات العينية»); the stored names of older files are read too |
| نوع المدخول | receipt_type | receipt_type | «تبرع» / «انخراط» / «ترسيم شهري» / «نشاط». Needed for «نقدي» when the sheet has the column, not read for «عيني». «نوع الوصل» in the files of 1.4.3 and older |
| المبلغ | amount | amount | **Required**. Amount |
| التاريخ | transaction_date | transaction_date | **Required**. Date |
| الوصف | description | description | |
| طريقة الدفع | payment_method | payment_method | **Required**. «نقدي» / «شيك» / «تحويل (بنكي)» |
| رقم الشيك | check_number | check_number | |
| رقم الوصل | voucher_number | voucher_number | |
| اسم الشخص | related_person_name | related_person_name | |

---

## Student Fees (رسوم الطلاب)

Each row is recorded as a student payment and applied to the student's charges like a payment
made in the app.

| Arabic header | Field | Notes |
|---|---|---|
| رقم التعريفي | student matricule | **Required**. The student must exist |
| المبلغ | amount | **Required** |
| تاريخ الدفع | payment_date | **Required** |
| طريقة الدفع | payment_method | **Required**. «نقدي» / «شيك» / «تحويل (بنكي)» |
| نوع الدفعة | payment_type | «رسوم شهرية» / «رسوم سنوية» / «رسوم خاصة» (MONTHLY / ANNUAL / SPECIAL) |
| السنة الدراسية | academic_year | `YYYY-YYYY`; defaults to the current academic year |
| رقم تعريفي الفصل | class matricule | For special (class) fees |
| رقم الشيك | check_number | |
| رقم الوصل | receipt_number | Must be unique; generated (`RCP-YYYY-NNNN`) when empty |
| ملاحظات | notes | |
