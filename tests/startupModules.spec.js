// tests/startupModules.spec.js
// Start-up loads only what the first screen needs. The export, import and backup libraries
// (exceljs and the zip/csv packages under it, pdfmake, docx, pizzip) cost ~200 ms of start-up
// when required eagerly, so the modules that use them load them on first use.
//
// Jest has its own module registry, so the real main-process module graph is loaded in a
// child process (tests/helpers/loadMainProcess.js) and inspected there.

const { spawnSync } = require('child_process');
const path = require('path');

const LAZY_PACKAGES = ['exceljs', 'archiver', 'unzipper', 'jszip', 'pdfmake', 'docx', 'pizzip'];
const PROBE = path.join(__dirname, 'helpers', 'loadMainProcess.js');

function packagesLoadedAtStartup() {
  const result = spawnSync(process.execPath, [PROBE], { encoding: 'utf8', timeout: 60000 });
  const match = /^LOADED_PACKAGES=(.*)$/m.exec(result.stdout || '');
  if (result.status !== 0 || !match) {
    throw new Error(
      `Loading src/main/index.js failed (exit ${result.status}):\n${result.stderr}\n${result.stdout}`,
    );
  }
  return JSON.parse(match[1]);
}

describe('main process start-up', () => {
  let loaded;

  beforeAll(() => {
    loaded = packagesLoadedAtStartup();
  }, 60000);

  it('loads the database and settings modules it needs', () => {
    // The probe really loaded the module graph.
    expect(loaded).toEqual(
      expect.arrayContaining(['better-sqlite3-multiple-ciphers', 'electron-store', 'joi']),
    );
  });

  it('loads no export, import or backup library until one is used', () => {
    expect(loaded.filter((name) => LAZY_PACKAGES.includes(name))).toEqual([]);
  });
});
