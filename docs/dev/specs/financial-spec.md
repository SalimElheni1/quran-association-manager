# Financial Module

How money is recorded, as implemented. The user-facing guide is
[docs/user/financial.md](../../user/financial.md) (Arabic). The original 2024 design plan has been
retired; the current behavior is described here and in the current setup and architecture docs.

Amounts are Tunisian dinars (TND) stored as `REAL`, rounded to the millime with `roundCurrency`
(3 decimals), student fees and balances included. Only a fee reduced by a discount is rounded to
cents.

## Parts

| Part | Tables | Main code |
|---|---|---|
| Income and expenses | `transactions`, `categories`, `accounts` | `services/finance/` (accounts, transactions, in-kind rules), `handlers/financialHandlers.js` (IPC, lists, summary), `services/voucherService.js` |
| Student fees | `student_fee_charges`, `student_payments`, `student_payment_breakdown` | `services/fees/` (rules, billing, payments), `handlers/studentFeeHandlers.js` (IPC only), `feeChargeScheduler.js` |
| Receipt books | `receipt_books` | `handlers/receiptHandlers.js`, `services/receiptService.js` |
| In-kind donations and inventory | `inventory_items`, `in_kind_categories` | `handlers/inventoryHandlers.js`, `handlers/financialHandlers.js` |
| Reports | (reads the above) | `services/financialExportService.js`, `financialWordExportService.js`, `cashLedgerExport.js`, `inventoryLedgerExport.js` |

UI: `FinancialsPage` with tabs for the dashboard (`FinancialDashboard`), income (`IncomePage`),
student fees (`components/financial/StudentFeesTab`), expenses (`ExpensesPage`), in-kind
donation categories («إدارة الفئات», `AccountsPage`, despite its name), inventory (`InventoryTab`)
and reports (`FinancialReportsTab`). Accounts have no page of their own.

The old per-type tables (`payments`, `salaries`, `donations`, `expenses`) still exist in older
databases. Nothing reads or writes them any more.

## Income and Expenses (`transactions`)

One row per movement of money.

| Field | Values / meaning |
|---|---|
| `type` | `INCOME` or `EXPENSE` |
| `category` | A category name (`categories`, per type). Defaults: income «التبرعات النقدية», «التبرعات العينية», «مداخيل أخرى»; expenses «منح ومرتبات», «كراء وفواتير», «الفعاليات والتكوين والتنقلات», «المسابقات والجوائز», «لوازم مكتبية وصيانة», «نفقات متنوعة». |
| `payment_method` | `CASH`, `CHECK` (`check_number`) or `TRANSFER`; NULL for in-kind donations |
| `voucher_number` | Unique among transactions that are not voided, typed by the user (required, except for in-kind donations); can be corrected when editing. Excel imports without one get `R-YYYY-NNNN` (income) / `P-YYYY-NNNN` (expense) from `voucherService.js`. |
| `receipt_number` | Receipt from a receipt book, when one is used |
| `receipt_type` | «نوع المدخول» of a money income: تبرع, انخراط, ترسيم شهري or نشاط. `fee_payment` on fee payments and refunds. |
| `account_id` | The account the money goes into or out of. It must exist and be active (`is_active`) when it is set; a transaction on an account deactivated since stays editable. |
| `related_entity_type` / `related_entity_id` / `related_person_name` | Who it concerns (student, teacher, donor…). On an in-kind donation, the inventory item it brought in (`InventoryItem`) |
| `donor_cin` | The donor's (or payee's) national ID card number: 8 digits, optional (migration 065). Printed on the receipt; personal data, never logged. |
| `requires_dual_signature` | Set for amounts over 500 TND |
| `matricule` | `I-YYYY-NNN` (income) / `E-YYYY-NNN` (expense), from `matriculeService.generateTransactionMatricule` for the screens and the Excel import: the highest number the year's series has, compared as numbers, plus one, whatever the type of the row holding it now (an income corrected into an expense keeps its `I-` number). Voided rows keep theirs. Fee payments and refunds have none. |
| `created_by_user_id` | Who recorded it |

Rules:

- **Cash limit:** an amount over 500 TND cannot be paid in cash; it must be a cheque or a
  transfer. Enforced on add, and on update when the amount or the method changes: a transaction
  recorded in cash before the rule (or a fee payment, which has no limit) can still have its
  other details corrected.
- **In-kind donations** (category «التبرعات العينية»): recorded from the inventory tab with
  `inventory:add-in-kind`, which saves the `INCOME` transaction (item details as JSON in
  `description`) and the inventory item (`acquisition_source` «تبرع») in one transaction. They
  are goods, not money paid: no payment method (stored NULL), and neither the cash limit nor
  `requires_dual_signature` applies. The item is edited in the inventory, so
  `transactions:update` refuses an edit that changes the amount, type or category of an in-kind
  donation, or the item details in its description (or makes another transaction in-kind); its
  date, voucher number and donor stay editable. A clashing voucher number on an in-kind donation
  is made unique (`INK-…`) instead of rejected. Migration 065 cleared the method, cheque number
  and second-signature flag of the in-kind donations recorded before.
- **Voiding an in-kind donation** takes the donated quantity out of its item, in the same database
  transaction; the item is soft-deleted when nothing is left (`services/finance/inKindStock.js`).
  The item is the one the donation is linked to (`related_entity_id`). A donation recorded
  by an older version has no link: it is the item of the same name created within a minute of it.
  `transactions:delete` answers `{ id, stock: { found, itemName, taken, left } }`; without an item
  (`found: false`, e.g. a donation from the Excel import) the screen asks to check the inventory.
- **Fee payments and refunds** (a payment's transaction is `student_payments.transaction_id`; a
  refund is the `EXPENSE` «استرجاع رسوم» the fees tab records, which no column links to its
  payment): `transactions:update` only changes their description, person name and ID card
  number. Their type, category, amount, date, account, voucher (receipt) number, payment method,
  cheque number, student (`related_entity_*`) and `receipt_type` are refused. Voiding a payment
  from the ledger voids it the way the fees tab does; a refund cannot be voided on its own.
- **What the screens call an income** (`services/finance/incomeTypes.js`). The names below are worked
  out when an income is shown; the row keeps the category it is stored under.
  - «الفئة» (`listed_category` in `transactions:get`, and its `category` filter) is «عيني» for an
    in-kind donation and «نقدي» for everything else: money in cash, by cheque or by transfer, the
    students' fees included. An expense has its own category.
  - «نوع المدخول» (`income_type`, and the `incomeType` filter) is for money only. A fee payment is
    «رسوم الطلاب». Any other income has the `receipt_type` it was stored with, also one only older
    versions offered («معلوم شهري», «زكاة»). Without one it is «تبرع» under «التبرعات النقدية», and else
    its category («مداخيل أخرى», from the Excel import).
  - The exported list, the receipt, the dashboard and the reports name the incomes the same way. The
    dashboard and the reports have a line «التبرعات العينية» for the in-kind donations.
- **Choices of the list's filters** (`kinds` in `transactions:get`): its categories, each with its
  income types. The program's own come first (`INCOME_KINDS`, or the expense categories and «استرجاع
  رسوم»), then those only the stored rows have, so that every row can be found by both filters.
- **Void, not delete (migration 061):** deleting a transaction voids it (`voided_at` /
  `voided_by`). It stays in history marked «ملغاة» («عرض الملغاة» on the income and expense
  lists), its amount is taken back out of the account balance, and it no longer counts in totals,
  balances or reports. Its voucher number can be used again for the corrected entry. The void
  only applies to a row not voided yet (`WHERE voided_at IS NULL`): of two voids at once, one
  takes the amount out of the balance and the other is refused as already voided.
- **Accounts:** each transaction moves the account's `current_balance`. On startup every
  balance is recomputed from `initial_balance` and the transactions, so a drift cannot persist.
  A fresh database has one cash account, «الخزينة». The recompute leaves out (and logs, by id)
  an amount that is not a number, such as the text '600,5' an older Excel import stored, instead
  of letting it turn the balance into NaN; such a row still needs correcting by hand.
- **Excel import** (sheet «العمليات المالية», `excelImport/transactionRow.js`): each row
  goes through `financialHandlers.addTransaction`, the function behind `transactions:add`, inside
  the import's transaction: same validation, cash limit, in-kind rules, account check (always
  «الخزينة», id 1), numbering and balance update, with the importing user as
  `created_by_user_id`. Before that the row is read with `utils/importValues.js`: a date cell or
  `YYYY-MM-DD` / `DD/MM/YYYY` text (a day not in the calendar is refused), an amount with a
  decimal comma or point; an income is «نقدي» (stored under «التبرعات النقدية») or «عيني»
  («التبرعات العينية»), and an expense has an active category of its own; a money income has a type the
  income form offers (تبرع، انخراط، ترسيم شهري، نشاط); an in-kind donation has no type and needs no payment
  method. The files of 1.4.3 and older, with the stored category and «نوع الوصل», are read too.
  A row without a voucher number gets `voucherService.generateVoucherNumber(type, year)`
  of its own date. Optional columns are read by header and may be missing. A refused row is
  reported as `[العمليات المالية] السطر N: <reason>` and the other rows are still imported.

## Student Fees

### Who pays what

- A student's `fee_category` is `CAN_PAY`, `SPONSORED` (paid by a sponsor, whose name and phone
  are kept on payments) or `EXEMPT` (never billed). Only active, non-exempt students are billed.
- `discount_percentage` reduces every fee, the registration fee included; the result is rounded to
  cents. A fee that comes to 0 (a discount of 100) is not billed.
- **The registration fee and the fee of the class are two fees.** Every student who pays owes the
  registration fee («معلوم الترسيم») once per academic year. On top of it, a student in a class paid
  monthly owes the months, and a student in a class paid yearly owes the year of the class («رسوم
  الفصل السنوية»): with 20 and 300, 320 for the year.
- **Fee amounts** come from the student's age group: `annual_fee` (the registration fee),
  `monthly_fee`, and `class_year_fee` (the year of a class paid yearly). An empty registration or
  monthly fee means the branch's, from the settings (`annual_fee`, `standard_monthly_fee`). The branch
  has no yearly class fee: a group paid yearly with an empty `class_year_fee` asks for the
  registration fee only.
  A student in classes of several age groups with different fees pays the higher one and is
  flagged until an administrator picks the group (`setStudentFeeGroup`).
- **Payment frequency** comes from the age groups of the student's standard classes: if any is
  `ANNUAL`, the student pays yearly, otherwise monthly. A yearly payer is never billed a month.
- Special classes can carry their own fee, added to the monthly charge.

### Charges (`student_fee_charges`)

| Field | Meaning |
|---|---|
| `fee_type` | `ANNUAL` (the registration fee), `CLASS_YEAR` (the year of a class paid yearly), `MONTHLY`, or `CREDIT` (an overpayment kept for later) |
| `academic_year` | `YYYY-YYYY`, from the configured start month (`academic_year_start_month`, default 9) |
| `billing_month` | For monthly charges, the academic year then the calendar month, `YYYY-YYYY-MM` (January 2027 is `2026-2027-01`); one charge per student and month |
| `amount`, `amount_paid`, `status` | `UNPAID`, `PARTIALLY_PAID` or `PAID` |
| `payment_frequency` | `ANNUAL` on the charge that pays for the whole year of a class paid yearly: the `CLASS_YEAR` one or, when nothing else is asked for the class, the registration fee |
| `related_class_id` | That class; on a monthly charge, the student's class when they have only one |
| `source_payment_id` | For `CREDIT` rows, the payment that created it |

Billing rules:

- **A month is billed once it starts.** Adding a student, changing classes or recording a payment
  bills the yearly charges (the registration fee, and the class's year of a yearly payer) and the
  current month only (`refreshStudentCharges`).
- **Next month** is billed by the scheduler from the configured generation day
  (`charge_generation_day`, default 25), under the academic year that month belongs to. Each of its
  checks, at startup and then every 24 hours, also bills the yearly charges and the month that has
  started, when they are missing.
- **«توليد الرسوم»** bills the yearly charges and the current month of every student, all or nothing:
  a charge that cannot be written undoes the whole run and is reported. With no fee set, nothing is
  billed and the button says so.
- **Saving the first fees in the settings** (or changed ones, when automatic billing is on) **and
  restoring a backup** bill the same charges, but keep those that could be written. When some could
  not, the settings page confirms the save and warns with the reason; a restore only logs it. The next
  run bills what is missing.
- **Paid or partly paid charges are never changed.** Re-billing (a fee change, a new age group)
  only replaces charges with nothing paid on them.
- **New fees apply to what is billed next.** When an age group's or the branch's fees change,
  the yearly charges, the current month and earlier months keep the amount they were billed, even
  unpaid; months already billed in advance are billed again at the new monthly fee, and a yearly
  charge not yet billed is billed at the new fee. A later refresh or payment does not
  change that. The yearly charges and the current month are billed again at the current fees only
  when the student's own situation changes (classes, discount, fee category, status, chosen fee
  group), when the age group starts paying differently (monthly or yearly), when a class opens,
  is restored or moves to another age group, or by «إعادة ضبط الرسوم».
- **Months already billed in advance follow every change**, while nothing is paid on them: of the
  fees, of the student's situation, of a class. They are billed again, or removed when the student
  owes them no more. A student who becomes inactive no longer owes them; one who becomes exempt no
  longer owes the unpaid current month and yearly charges either.
- **A new class fee** (special classes) applies from the next month, as an age group's does. **A
  class that ends or is deleted** leaves what its students were billed until then.
- **A student who pays yearly owes nothing more for the academic year once their class has ended or
  was deleted**, or once they have left it after a payment for its year. What they were billed for
  the year covers it, paid or not: no month is billed until they are in another class or the next
  academic year starts. While nothing is paid on the registration fee or on the class's year, it is
  billed again at the fee of that class's age group, as long as it has one. Two cases are not
  covered: a student taken out of the class before paying anything for its year is billed as a
  student without a class, and a registration fee paid before joining the class pays for no year.
  The charge that covers the year is marked when it is billed (`payment_frequency`,
  `related_class_id`); migration 067 marked the ones billed by older versions.
- **The two fees were one until migration 068**: a yearly payer owed the annual fee of the age group,
  or of the branch, for the whole year. The migration moved the annual fee of an age group paid
  yearly to `class_year_fee` when it was above the branch's, and turned the charges of the last
  academic year billed into `CLASS_YEAR` ones, paid or not. What was billed as one amount counts as
  the class's year when it is nearer to the yearly fee than to a registration fee, and in doubt, so
  that nobody pays a year twice. The app does the same (`wasClassYear`) for the students of an age
  group paid yearly whose yearly fee is typed later. The registration fee is then missing, and is
  billed at the next start-up.
- **One charge per student and month, and one registration fee and one class's year per student and
  academic year** (cancelled ones included: restoring a deleted student brings them back). Charges
  are generated inside a transaction, transactions run one at a time, and the unique indexes
  `uq_fee_charges_monthly`, `uq_fee_charges_annual` and `uq_fee_charges_class_year` refuse a second
  charge; a generator that meets one skips it. A database with duplicates from before keeps working
  without the indexes, which are created at the first start-up after the duplicates are gone.

### Payments (`student_payments`, `student_payment_breakdown`)

Recording a payment (`recordStudentPayment`), in one transaction:

1. checks the receipt number is not used anywhere (student payments, transactions, older tables);
2. uses the student's existing credit first (oldest first), then the new amount, on the
   **same academic year's** unpaid charges: the registration fee, the class's year, then the months
   from the first of the academic year (`billingOrder`); each allocation is a
   `student_payment_breakdown` row;
3. keeps any remainder as a `CREDIT` charge, which later payments use whatever their year;
4. records the matching `INCOME` transaction (`transaction_id`) and updates the account.

Earlier years' unpaid charges are **arrears**: they are shown per year in the fee details and paid
from there, never taken by a current-year payment.

- **Delete** voids the payment: it reverses what the payment paid on its charges, removes its
  breakdown rows and the credit it created, voids its `INCOME` transaction and takes the amount
  back out of the account. The payment stays in history marked voided (`voided_at`) and no longer
  counts; its receipt number can be used again. The payment window lists the voided payments only
  when «عرض الملغاة» is on, in place of the live ones. A refunded payment, or one whose credit was
  already used, cannot be deleted.
  The charges it paid keep the amount they were billed, for the corrected payment to settle: nothing
  is billed again until the next change of the student's situation or «إعادة ضبط الرسوم».
- **Refund** reverses the same way but keeps the payment, marked `refunded`, and records an
  `EXPENSE` transaction for the money returned.

## Receipt Books (`receipt_books`)

A book is a numbered range (`start_receipt_number`–`end_receipt_number`) of one `receipt_type`
(`payment`, `donation`, `expense`, `salary`, `fee_payment`), with a `current_receipt_number` and
a status (`active`, `completed`, `cancelled`). `receiptService.generateReceiptNumber` hands out
the next number, `RCP-YYYY-NNNN`, from the active book of that type for the current year,
creating one if there is none.

## Settings

| Key | Default | Meaning |
|---|---|---|
| `academic_year_start_month` | 9 | Month the academic year starts |
| `annual_fee`, `standard_monthly_fee` | 0 | The branch's registration fee and monthly fee (age groups can override) |
| `auto_charge_generation_enabled` | true | Whether the scheduler bills months automatically |
| `charge_generation_day` | 25 | Day of the month from which next month is billed |

The scheduler bills at startup and every 24 hours while the app is open. Older databases also
store `charge_generation_frequency`, `pre_generate_months_ahead`, `last_charge_generation_check`
and `men_/women_/kids_payment_frequency`; nothing reads them (payment frequency belongs to age
groups) and saving the settings ignores them.

## Reports

Financial exports cover a period: the financial report (Excel, PDF or Word), the financial
summary, the cash ledger, and the inventory ledger and register (`financial:export-*` and
`financial-export:*` channels). The financial dashboard shows a period's totals,
the monthly fees chart and the current academic year («السنة الدراسية الحالية»).

The summary export, the Word report and the cash ledger take their figures from
`services/reportFigures.js`, so that they agree with each other and with the dashboard
(`financial:get-summary`) for the same period:

- **Totals:** the period's non-voided transactions. Income keeps in-kind donations; the summary
  and the Word report say how much of it they are («منها تبرعات عينية»).
- **Cash («السيولة»):** the main account's `initial_balance` plus the income less the expenses
  before the day, voided transactions and in-kind donations (goods, not money) left out. A
  period closes with `opening + income − in-kind − expenses`, which is what the next period
  opens with; the cash ledger lists the same transactions (all but in-kind donations).
  `accounts.current_balance` is not involved.
- **Lines:** a money income is reported under its type, as on the dashboard («تبرع» for a cash donation
  without one, else its category), an in-kind donation under its category; fee payments and refunds
  under «رسوم الطلاب» / «استرجاع رسوم».
- **Fees in the Word report:** a payment counts on the day of `payment_date`, which holds a time.
- **Inventory:** quantities and values are read as numbers (the in-kind form stored them as
  text), unit values are not rounded, and an item's value is its stored `total_value` (else
  quantity × unit value). The register lists every in-kind donation of the period, also one
  whose description is not the JSON of the in-kind forms. Money is formatted `#,##0.000`.
