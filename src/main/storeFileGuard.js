/**
 * @fileoverview Safe writes and corruption checks for the app's small JSON store files.
 *
 * A file written with a plain fs.writeFileSync and lost in a power cut or a hard VM reset can
 * come back with its size but not its bytes: empty, or full of NUL characters. electron-store
 * then throws a JSON SyntaxError on every launch and the app never starts (seen in the field on
 * Windows 10 with db-secure-config.json, December 2026; the same failure is reported by RStudio,
 * Codex and others). This module:
 * - writes a file so that a crash leaves either the old file or the new one, never a torn one
 *   (temporary file, fsync, rename);
 * - tells a readable JSON object from a missing or unreadable file;
 * - moves an unreadable file aside under a name that says what happened, instead of deleting
 *   it or letting the next write overwrite it.
 *
 * No Electron dependency: it works on paths only.
 */

const fs = require('fs');
const path = require('path');

const RENAME_RETRY_CODES = new Set(['EPERM', 'EACCES', 'EBUSY']);
const RENAME_ATTEMPTS = 5;
const RENAME_RETRY_DELAY_MS = 25;

function sleepSync(ms) {
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
}

/**
 * Renames, retrying briefly when Windows reports the target as locked (an antivirus or the
 * search indexer holding the file for a moment).
 */
function renameWithRetry(from, to) {
  for (let attempt = 1; ; attempt += 1) {
    try {
      fs.renameSync(from, to);
      return;
    } catch (error) {
      if (attempt >= RENAME_ATTEMPTS || !RENAME_RETRY_CODES.has(error.code)) throw error;
      sleepSync(RENAME_RETRY_DELAY_MS * attempt);
    }
  }
}

/**
 * Writes a file so that it survives a crash or power cut: the data goes to a temporary file in
 * the same folder, is flushed to disk, then replaces the target in one rename.
 * @param {string} filePath - Absolute path of the file to write.
 * @param {string|Buffer} contents - The new contents.
 * @param {object} [options]
 * @param {number} [options.mode] - File mode for the new file (e.g. 0o600).
 */
function writeFileDurably(filePath, contents, { mode } = {}) {
  const tempPath = `${filePath}.${process.pid}.${Date.now()}.tmp`;
  let fd;
  try {
    fd = fs.openSync(tempPath, 'w', mode);
    fs.writeSync(fd, typeof contents === 'string' ? contents : Buffer.from(contents));
    fs.fsyncSync(fd);
    fs.closeSync(fd);
    fd = undefined;
    renameWithRetry(tempPath, filePath);
  } catch (error) {
    if (fd !== undefined) {
      try {
        fs.closeSync(fd);
      } catch {
        // Already failing; the original error is the one to report.
      }
    }
    try {
      fs.unlinkSync(tempPath);
    } catch {
      // The temporary file may not exist.
    }
    throw error;
  }
  // Flush the folder too, so the rename itself is on disk. Windows cannot open a folder for
  // this; there NTFS journals the rename.
  if (process.platform !== 'win32') {
    try {
      const dirFd = fs.openSync(path.dirname(filePath), 'r');
      try {
        fs.fsyncSync(dirFd);
      } finally {
        fs.closeSync(dirFd);
      }
    } catch {
      // Best effort: the file itself is already flushed.
    }
  }
}

/**
 * Reads a JSON store file.
 * @param {string} filePath
 * @returns {{state: 'missing'}|{state: 'ok', data: object}|{state: 'corrupt', size: number}}
 *   'corrupt' for anything that is not a JSON object: empty, NUL bytes, truncated, or an
 *   encrypted (non-JSON) store.
 */
function readJsonStoreFile(filePath) {
  let raw;
  try {
    raw = fs.readFileSync(filePath, 'utf8');
  } catch (error) {
    if (error.code === 'ENOENT') return { state: 'missing' };
    throw error;
  }
  try {
    const data = JSON.parse(raw);
    if (data && typeof data === 'object' && !Array.isArray(data)) return { state: 'ok', data };
  } catch {
    // Falls through to corrupt.
  }
  return { state: 'corrupt', size: Buffer.byteLength(raw) };
}

/**
 * The name an unreadable file is moved to: db-secure-config.json becomes
 * db-secure-config.corrupt-2026-12-12T16-03-52-658Z.json.
 */
function corruptFilePath(filePath, now = new Date()) {
  const ext = path.extname(filePath);
  const base = filePath.slice(0, filePath.length - ext.length);
  const stamp = now.toISOString().replace(/[:.]/g, '-');
  return `${base}.corrupt-${stamp}${ext}`;
}

/**
 * Moves an unreadable file aside so the app can start, keeping its bytes for inspection.
 * Falls back to a copy when the rename fails (a locked file).
 * @param {string} filePath
 * @returns {string|null} Where the file now is, or null when it could be neither moved nor
 *   copied (it is then left in place).
 */
function quarantineFile(filePath, now = new Date()) {
  const target = corruptFilePath(filePath, now);
  try {
    renameWithRetry(filePath, target);
    return target;
  } catch {
    // Try a copy below.
  }
  try {
    fs.copyFileSync(filePath, target);
    fs.unlinkSync(filePath);
    return target;
  } catch {
    return null;
  }
}

/**
 * For a store whose contents can be rebuilt (preferences, caches): when its file is unreadable,
 * moves it aside so electron-store starts from an empty file instead of crashing the app.
 * @param {string} filePath
 * @returns {string|null} The quarantine path when the file was unreadable, otherwise null.
 * @throws {Error} When the file is unreadable and could not be moved aside.
 */
function quarantineIfCorrupt(filePath) {
  const result = readJsonStoreFile(filePath);
  if (result.state !== 'corrupt') return null;
  const moved = quarantineFile(filePath);
  if (!moved)
    throw new Error(`The settings file ${filePath} is damaged and could not be moved aside.`);
  return moved;
}

module.exports = {
  writeFileDurably,
  readJsonStoreFile,
  corruptFilePath,
  quarantineFile,
  quarantineIfCorrupt,
};
