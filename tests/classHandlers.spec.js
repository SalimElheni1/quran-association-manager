const { ipcMain } = require('electron');
const { registerClassHandlers } = require('../src/main/handlers/classHandlers');
const db = require('../src/db/db');
const { classValidationSchema } = require('../src/main/validationSchemas');
const { log, error: logError } = require('../src/main/logger');

// Mock dependencies
jest.mock('../src/db/db');
jest.mock('../src/main/validationSchemas', () => ({
  classValidationSchema: {
    validateAsync: jest.fn(),
  },
}));
jest.mock('../src/main/logger');

describe('Class Handlers', () => {
  beforeAll(() => {
    registerClassHandlers();
  });

  afterEach(() => {
    jest.clearAllMocks();
  });

  describe('classes:add', () => {
    it('should add a new class successfully', async () => {
      const classData = { name: 'New Class', class_type: 'Hifdh' };
      classValidationSchema.validateAsync.mockResolvedValue(classData);
      db.runQuery.mockResolvedValue({ changes: 1 });

      await ipcMain.invoke('classes:add', classData);

      expect(classValidationSchema.validateAsync).toHaveBeenCalledWith(
        classData,
        expect.any(Object),
      );
      expect(db.runQuery).toHaveBeenCalledWith(
        'INSERT INTO classes (name, class_type) VALUES (?, ?)',
        ['New Class', 'Hifdh'],
      );
    });

    it('should throw a validation error for invalid data', async () => {
      const error = new Error('Validation failed');
      error.isJoi = true;
      error.details = [{ message: 'Invalid name' }];
      classValidationSchema.validateAsync.mockRejectedValue(error);

      await expect(ipcMain.invoke('classes:add', {})).rejects.toThrow(
        'بيانات غير صالحة: Invalid name',
      );
    });
  });

  describe('classes:update', () => {
    it('should update a class successfully', async () => {
      const classData = { name: 'Updated Class', status: 'active' };
      const classId = 1;
      classValidationSchema.validateAsync.mockResolvedValue(classData);
      db.runQuery.mockResolvedValue({ changes: 1 });

      await ipcMain.invoke('classes:update', classId, classData);

      expect(db.runQuery).toHaveBeenCalledWith(
        'UPDATE classes SET name = ?, status = ? WHERE id = ?',
        ['Updated Class', 'active', classId],
      );
    });

    it('should throw a validation error for invalid data on update', async () => {
      const error = new Error('Validation failed');
      error.isJoi = true;
      error.details = [{ message: 'Invalid status' }];
      classValidationSchema.validateAsync.mockRejectedValue(error);

      await expect(ipcMain.invoke('classes:update', 1, {})).rejects.toThrow(
        'بيانات غير صالحة: Invalid status',
      );
    });
  });

  describe('classes:delete', () => {
    it('should soft delete a class, leaving its charges, enrollments and attendance', async () => {
      db.runQuery.mockResolvedValue({ changes: 1 });

      await ipcMain.invoke('classes:delete', 4);

      expect(db.runQuery).toHaveBeenCalledTimes(1);
      expect(db.runQuery).toHaveBeenCalledWith(
        'UPDATE classes SET deleted_at = ?, deleted_by = ? WHERE id = ? AND deleted_at IS NULL',
        [expect.any(String), 1, 4], // deleted_by: the logged-in user (the mock invoke logs in user 1)
      );
    });

    it('should restore a deleted class', async () => {
      db.runQuery.mockResolvedValue({ changes: 1 });

      await ipcMain.invoke('classes:restore', 4);

      expect(db.runQuery).toHaveBeenCalledWith(
        'UPDATE classes SET deleted_at = NULL, deleted_by = NULL WHERE id = ? AND deleted_at IS NOT NULL',
        [4],
      );
    });

    it('should throw an error if no ID is provided', async () => {
      await expect(ipcMain.invoke('classes:delete', null)).rejects.toThrow(
        'معرف الفصل صالح مطلوب للحذف.',
      );
    });
  });

  describe('classes:get', () => {
    it('should get all classes without filters', async () => {
      db.allQuery.mockResolvedValue([{ id: 1, name: 'Class A' }]);
      const result = await ipcMain.invoke('classes:get', {});
      expect(db.allQuery).toHaveBeenCalledWith(
        expect.stringContaining('WHERE c.deleted_at IS NULL'),
        [],
      );
      expect(result).toEqual([{ id: 1, name: 'Class A' }]);
    });

    it('should get classes with search and status filters', async () => {
      db.allQuery.mockResolvedValue([]);
      await ipcMain.invoke('classes:get', { searchTerm: 'Math', status: 'active' });
      expect(db.allQuery).toHaveBeenCalledWith(
        expect.stringMatching(/search_key\(.*c\.name.* AND c\.status = \?/),
        ['math', 'active'],
      );
    });
  });

  describe('classes:getById', () => {
    it('should get a class by its ID', async () => {
      const classId = 1;
      const mockClass = { id: classId, name: 'Test Class' };
      db.getQuery.mockResolvedValue(mockClass);

      const result = await ipcMain.invoke('classes:getById', classId);

      expect(db.getQuery).toHaveBeenCalledWith(expect.stringContaining('WHERE c.id = ?'), [
        classId,
      ]);
      expect(result).toEqual(mockClass);
    });
  });

  describe('classes:getEnrollmentData', () => {
    it('offers only students who fit the class age group, keeping those without a birth date', async () => {
      const yearsAgo = (years) => {
        const d = new Date();
        d.setFullYear(d.getFullYear() - years);
        return d.toISOString().slice(0, 10);
      };
      db.getQuery.mockResolvedValue({
        id: 1,
        name: 'Kids Group',
        min_age: 8,
        max_age: 12,
        gender: 'male_only',
      });
      db.allQuery.mockImplementation((sql) =>
        Promise.resolve(
          sql.includes('LEFT JOIN class_students')
            ? [
                { id: 1, name: 'Fits', date_of_birth: yearsAgo(10), gender: 'Male' },
                { id: 2, name: 'Too old', date_of_birth: yearsAgo(15), gender: 'Male' },
                { id: 3, name: 'Girl', date_of_birth: yearsAgo(10), gender: 'Female' },
                { id: 4, name: 'No birth date', date_of_birth: null, gender: 'Female' },
              ]
            : [{ id: 9, name: 'Enrolled' }],
        ),
      );

      const result = await ipcMain.invoke('classes:getEnrollmentData', {
        classId: 1,
        classAgeGroupId: 1,
      });

      expect(result.enrolledStudents).toEqual([{ id: 9, name: 'Enrolled' }]);
      expect(result.notEnrolledStudents.map((s) => s.id)).toEqual([1, 4]);
      expect(result).not.toHaveProperty('noAgeGroupWarning');
    });

    it('should return warning when no age group is set', async () => {
      db.getQuery.mockResolvedValue(null); // No age group found
      db.allQuery.mockResolvedValue([]); // enrolled and notEnrolled

      const result = await ipcMain.invoke('classes:getEnrollmentData', {
        classId: 1,
        classAgeGroupId: 999,
      });

      expect(result).toEqual({
        enrolledStudents: [],
        notEnrolledStudents: [],
        noAgeGroupWarning: true,
      });
    });
  });

  describe('classes:updateEnrollments', () => {
    it('adds and removes only the students the dialog shows, in a transaction', async () => {
      const classId = 1;
      // Shown in the dialog (active, not deleted) and enrolled: 10 and 12.
      db.allQuery.mockResolvedValueOnce([{ student_id: 10 }, { student_id: 12 }]);
      db.runQuery.mockResolvedValue(undefined);

      await ipcMain.invoke('classes:updateEnrollments', { classId, studentIds: [10, 11] });

      expect(db.allQuery).toHaveBeenCalledWith(expect.stringContaining("s.status = 'active'"), [
        classId,
      ]);
      expect(db.runQuery).toHaveBeenCalledWith(
        expect.stringMatching(
          /DELETE FROM class_students WHERE class_id = \?\s+AND student_id IN \(\?\)/,
        ),
        [classId, 12],
      );
      expect(db.runQuery).toHaveBeenCalledWith(
        'INSERT OR IGNORE INTO class_students (class_id, student_id) VALUES (?, ?)',
        [1, 11],
      );
      expect(log).toHaveBeenCalledWith('[Enrollment] ✅ Enrollments updated successfully');
    });

    it('should rollback transaction on error', async () => {
      const error = new Error('DB Error');
      db.allQuery.mockResolvedValueOnce([{ student_id: 12 }]);
      db.runQuery
        .mockResolvedValueOnce(undefined) // DELETE
        .mockRejectedValueOnce(error); // INSERT fails

      await expect(
        ipcMain.invoke('classes:updateEnrollments', { classId: 1, studentIds: [10] }),
      ).rejects.toThrow('DB Error');

      expect(logError).toHaveBeenCalledWith('Error updating enrollments:', error);
    });
  });
});
