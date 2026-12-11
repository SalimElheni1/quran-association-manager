// tests/helpers/loadMainProcess.js
// Run in a child process by tests/startupModules.spec.js. Loads the main process entry point
// (src/main/index.js) as an installed app's start-up does, with a stand-in for the 'electron'
// module, then prints the npm packages that loading it pulled in. Nothing starts:
// app.whenReady() never resolves, so no database is opened and no window is created.
//
// Output: one line `LOADED_PACKAGES=<JSON array of package names>` on stdout.

const fs = require('node:fs');
const Module = require('node:module');
const os = require('node:os');
const path = require('node:path');

const userData = fs.mkdtempSync(path.join(os.tmpdir(), 'qbm-startup-modules-'));
const noop = () => {};

const electron = {
  app: {
    isPackaged: true, // as installed: the development-only modules stay out
    commandLine: { hasSwitch: () => false },
    getPath: (name) => (name === 'userData' ? userData : path.join(userData, name)),
    getAppPath: () => path.join(__dirname, '..', '..'),
    getVersion: () => '0.0.0-test',
    requestSingleInstanceLock: () => true,
    whenReady: () => new Promise(noop),
    on: noop,
    once: noop,
    quit: noop,
    exit: noop,
  },
  ipcMain: { handle: noop, on: noop, removeHandler: noop },
  BrowserWindow: Object.assign(function BrowserWindow() {}, { getAllWindows: () => [] }),
  Menu: { setApplicationMenu: noop },
  protocol: { registerFileProtocol: noop },
  dialog: {},
  shell: {},
  safeStorage: { isEncryptionAvailable: () => false },
};

const load = Module._load;
Module._load = function loadWithElectronStandIn(request, ...rest) {
  return request === 'electron' ? electron : load.call(this, request, ...rest);
};

try {
  require('../../src/main/index.js');
} finally {
  fs.rmSync(userData, { recursive: true, force: true });
}

// Every package on each loaded file's path, nested ones included (a/node_modules/b -> a, b).
const packages = new Set();
for (const file of Object.keys(require.cache)) {
  for (const match of file.matchAll(/[\\/]node_modules[\\/]((?:@[^\\/]+[\\/])?[^\\/]+)/g)) {
    packages.add(match[1].replace('\\', '/'));
  }
}
process.stdout.write(
  `\nLOADED_PACKAGES=${JSON.stringify([...packages].sort((a, b) => a.localeCompare(b)))}\n`,
  () => process.exit(0),
);
