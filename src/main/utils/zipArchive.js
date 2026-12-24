// src/main/utils/zipArchive.js
// Writes a ZIP archive without holding the main process: zlib compresses each file on libuv's
// thread pool. PizZip's generate() compressed on the main thread: 0.9 s for the backup of 2,000
// students, with the window frozen and every IPC call waiting. PizZip (the restore) and any unzip
// tool read the result.

const util = require('util');
const zlib = require('zlib');

const gzip = util.promisify(zlib.gzip);

// A gzip member is a 10-byte header, the raw DEFLATE data a ZIP entry holds, then the CRC-32 and
// the size of the input: zlib computes the checksum ZIP needs on the same thread.
const GZIP_HEADER_BYTES = 10;
const GZIP_TRAILER_BYTES = 8;

async function deflate(data) {
  const member = await gzip(data);
  // FLG = 0: no optional fields, so the header is exactly 10 bytes.
  if (member[3] !== 0) throw new Error('Unexpected gzip header.');
  return {
    compressed: member.subarray(GZIP_HEADER_BYTES, member.length - GZIP_TRAILER_BYTES),
    crc: member.readUInt32LE(member.length - GZIP_TRAILER_BYTES),
  };
}

/** The MS-DOS time and date fields of a ZIP entry. */
function dosDateTime(date) {
  return {
    time: (date.getHours() << 11) | (date.getMinutes() << 5) | Math.floor(date.getSeconds() / 2),
    day: ((date.getFullYear() - 1980) << 9) | ((date.getMonth() + 1) << 5) | date.getDate(),
  };
}

const VERSION = 20; // 2.0: DEFLATE
const UTF8_NAMES = 0x0800;
const DEFLATE = 8;
const MAX_UINT32 = 0xffffffff;

/**
 * A ZIP archive of the given files, compressed with DEFLATE. No ZIP64: an archive of 4 GB or
 * more, or of more than 65,535 files, is refused.
 * @param {Array<{name: string, data: Buffer}>} files Paths inside the archive ("a/b.png").
 * @param {Date} [date] The modification date given to every file.
 * @returns {Promise<Buffer>}
 */
async function createZip(files, date = new Date()) {
  if (files.length > 0xffff) throw new Error('Too many files for a ZIP archive.');
  const { time, day } = dosDateTime(date);
  const records = [];
  const directory = [];
  let offset = 0;
  let directorySize = 0;

  for (const { name, data } of files) {
    if (data.length > MAX_UINT32) throw new Error('File too large for a ZIP archive.');
    const fileName = Buffer.from(name, 'utf8');
    const { compressed, crc } = await deflate(data);

    const header = Buffer.alloc(30);
    header.writeUInt32LE(0x04034b50, 0);
    header.writeUInt16LE(VERSION, 4);
    header.writeUInt16LE(UTF8_NAMES, 6);
    header.writeUInt16LE(DEFLATE, 8);
    header.writeUInt16LE(time, 10);
    header.writeUInt16LE(day, 12);
    header.writeUInt32LE(crc, 14);
    header.writeUInt32LE(compressed.length, 18);
    header.writeUInt32LE(data.length, 22);
    header.writeUInt16LE(fileName.length, 26);

    const entry = Buffer.alloc(46);
    entry.writeUInt32LE(0x02014b50, 0);
    entry.writeUInt16LE(VERSION, 4);
    entry.writeUInt16LE(VERSION, 6);
    entry.writeUInt16LE(UTF8_NAMES, 8);
    entry.writeUInt16LE(DEFLATE, 10);
    entry.writeUInt16LE(time, 12);
    entry.writeUInt16LE(day, 14);
    entry.writeUInt32LE(crc, 16);
    entry.writeUInt32LE(compressed.length, 20);
    entry.writeUInt32LE(data.length, 24);
    entry.writeUInt16LE(fileName.length, 28);
    entry.writeUInt32LE(offset, 42);

    records.push(header, fileName, compressed);
    directory.push(entry, fileName);
    offset += header.length + fileName.length + compressed.length;
    directorySize += entry.length + fileName.length;
    // Every offset and size written fits in 32 bits while the whole archive does.
    if (offset + directorySize > MAX_UINT32) throw new Error('Too large for a ZIP archive.');
  }

  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(files.length, 8);
  end.writeUInt16LE(files.length, 10);
  end.writeUInt32LE(directorySize, 12);
  end.writeUInt32LE(offset, 16);
  return Buffer.concat([...records, ...directory, end]);
}

module.exports = { createZip };
