// The search box of every page that searches in the database: it finds a name typed without its
// hamza, vowels or final ta marbuta, and a record by the number its list shows.
const { useFeeWorld } = require('./helpers/feeWorld');
const { registerGroupHandlers } = require('../../src/main/handlers/groupHandlers');
const { registerInventoryHandlers } = require('../../src/main/handlers/inventoryHandlers');
const { registerTeacherHandlers } = require('../../src/main/handlers/teacherHandlers');
const { registerUserHandlers } = require('../../src/main/handlers/userHandlers');

const ctx = useFeeWorld();

beforeAll(() => {
  registerGroupHandlers();
  registerInventoryHandlers();
  registerTeacherHandlers();
  registerUserHandlers();
});

// By page: a record with this name and number, and the numbers its search box finds.
const PAGES = {
  students: {
    row: (name, matricule) => ['students', { name, matricule }],
    search: async (searchTerm) => (await ctx.invoke('students:get', { searchTerm })).students,
  },
  teachers: {
    row: (name, matricule) => ['teachers', { name, matricule }],
    search: async (searchTerm) => (await ctx.invoke('teachers:get', { searchTerm })).teachers,
  },
  'teachers, by specialization': {
    row: (specialization, matricule) => ['teachers', { name: 'معلم', matricule, specialization }],
    search: async (specializationFilter) =>
      (await ctx.invoke('teachers:get', { specializationFilter })).teachers,
  },
  users: {
    row: (last_name, matricule) => [
      'users',
      { matricule, username: matricule, password: '-', first_name: 'منى', last_name },
    ],
    search: async (searchTerm) => (await ctx.invoke('users:get', { searchTerm })).users,
  },
  inventory: {
    row: (item_name, matricule) => [
      'inventory_items',
      { matricule, item_name, category: 'كتب', quantity: 1, unit_value: 1, total_value: 1 },
    ],
    search: (search) => ctx.invoke('inventory:get', { search }),
  },
  transactions: {
    row: (related_person_name, matricule) => [
      'transactions',
      {
        matricule,
        related_person_name,
        type: 'INCOME',
        category: 'مداخيل أخرى',
        amount: 1,
        transaction_date: '2026-10-05',
        payment_method: 'CASH',
        voucher_number: `V${matricule}`,
        account_id: 1,
      },
    ],
    search: (searchTerm) => ctx.invoke('transactions:get', { searchTerm }),
  },
  // These two lists show no number.
  classes: {
    row: (name) => ['classes', { name }],
    search: (searchTerm) => ctx.invoke('classes:get', { searchTerm }),
  },
  groups: {
    row: (name, matricule) => ['groups', { name, matricule, category: 'Men' }],
    search: async (name) => (await ctx.invoke('groups:get', { name })).data,
  },
};

describe.each(Object.entries(PAGES))('%s', (page, { row, search }) => {
  beforeEach(() => {
    const names = { 'N-0001': 'أُسامة بن حُسين', 'N-0002': 'خالد' };
    for (const [number, name] of Object.entries(names)) {
      const [table, record] = row(name, number);
      const columns = Object.keys(record);
      ctx.run(
        `INSERT INTO ${table} (${columns}) VALUES (${columns.map(() => '?')})`,
        Object.values(record),
      );
    }
  });
  const found = async (typed) => (await search(typed)).length;

  test('a name typed in another way, or its number, finds one record', async () => {
    expect(await found('اسامه بن حسين')).toBe(1);
    expect(await found(' اسامه ')).toBe(1);
    expect(await found('حسن')).toBe(0);
    if (!['classes', 'groups', 'teachers, by specialization'].includes(page)) {
      expect(await found('n-0001')).toBe(1);
    }
  });

  test('«%» and «_» are characters like any other', async () => {
    expect(await found('%')).toBe(0);
    expect(await found('_')).toBe(0);
  });
});
