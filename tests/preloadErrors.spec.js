/** The prefix Electron adds, in English, to the error of a handler never reaches the window. */
const mockInvoke = jest.fn();
const mockExpose = jest.fn();
jest.mock('electron', () => ({
  contextBridge: { exposeInMainWorld: mockExpose },
  ipcRenderer: {
    invoke: mockInvoke,
    send: jest.fn(),
    on: jest.fn(),
    removeListener: jest.fn(),
  },
}));

require('../src/main/preload');
const api = mockExpose.mock.calls[0][1];

test('passes on the message of the handler alone', async () => {
  mockInvoke.mockRejectedValueOnce(
    new Error("Error invoking remote method 'students:get': Error: الطالب غير موجود."),
  );
  await expect(api.getStudents({})).rejects.toThrow(/^الطالب غير موجود\.$/);
});

test('leaves results as they are', async () => {
  const result = [{ id: 1 }];
  mockInvoke.mockResolvedValueOnce(result);
  await expect(api.getStudents({})).resolves.toBe(result);
});
