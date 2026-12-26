// generateDocx writes a real Word file: the logos in it, in development and in the installed app
// (where the app's own images are in dist/renderer, not in public/), and its page.
const fs = require('fs');
const os = require('os');
const path = require('path');
const PizZip = require('pizzip');
const { app } = require('electron');
const { generateDocx } = require('../../src/main/exportManager');

const LOGO = path.join(__dirname, '..', '..', 'public', 'g247.png');

describe('logos in the Word export', () => {
  let dir;
  const original = {};

  beforeEach(() => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'docx-export-'));
    ['isPackaged', 'getAppPath', 'getPath'].forEach((key) => (original[key] = app[key]));
    fs.mkdirSync(path.join(dir, 'userData'));
    app.isPackaged = false;
    app.getPath = () => path.join(dir, 'userData');
  });

  afterEach(() => {
    Object.assign(app, original);
    fs.rmSync(dir, { recursive: true, force: true });
  });

  async function exportWith(headerData) {
    const file = path.join(dir, 'export.docx');
    await generateDocx('الطلاب', [{ header: 'الاسم', key: 'name' }], [{ name: 'أحمد' }], file, {
      nationalAssociationName: 'الرابطة',
      ...headerData,
    });
    return new PizZip(fs.readFileSync(file));
  }

  const imagesIn = (zip) => Object.keys(zip.files).filter((name) => /^word\/media\/.+/.test(name));
  const imagesInExport = async (headerData) => imagesIn(await exportWith(headerData)).length;

  it('finds the bundled national logo in the installed app', async () => {
    const renderer = path.join(dir, 'app', 'dist', 'renderer');
    fs.mkdirSync(renderer, { recursive: true });
    fs.copyFileSync(LOGO, path.join(renderer, 'bundled-only.png'));
    app.isPackaged = true;
    app.getAppPath = () => path.join(dir, 'app');

    expect(await imagesInExport({ nationalLogoPath: 'bundled-only.png' })).toBe(1);
  });

  it('finds the bundled logo in development and the one the user added', async () => {
    fs.copyFileSync(LOGO, path.join(dir, 'userData', 'added.png'));

    expect(await imagesInExport({ nationalLogoPath: 'g247.png' })).toBe(1);
    expect(await imagesInExport({ regionalLocalLogoPath: 'added.png' })).toBe(1);
  });

  it('writes the file without a logo that is missing, unsupported or outside those folders', async () => {
    fs.copyFileSync(LOGO, path.join(dir, 'secret.png'));
    fs.writeFileSync(path.join(dir, 'userData', 'logo.svg'), '<svg/>');

    for (const nationalLogoPath of ['nothing.png', 'logo.svg', '../secret.png', '']) {
      expect(await imagesInExport({ nationalLogoPath })).toBe(0);
    }
  });

  // Word refuses a file with a part that [Content_Types].xml does not declare. An image added
  // without its type was such a part: « word/media/….undefined ».
  it.each(['png', 'jpg', 'jpeg', 'gif', 'PNG'])('declares a .%s logo in the file', async (ext) => {
    fs.copyFileSync(LOGO, path.join(dir, 'userData', `branch.${ext}`));

    const zip = await exportWith({
      nationalLogoPath: 'g247.png',
      regionalLocalLogoPath: `branch.${ext}`,
    });

    const types = zip.file('[Content_Types].xml').asText();
    const declared = [
      ...[...types.matchAll(/<Default [^>]*Extension="([^"]+)"/g)].map((m) => `.${m[1]}`),
      ...[...types.matchAll(/PartName="\/([^"]+)"/g)].map((m) => m[1]),
    ];
    const parts = Object.keys(zip.files).filter((name) => !zip.files[name].dir);
    const undeclared = parts.filter(
      (name) => name !== '[Content_Types].xml' && !declared.some((end) => name.endsWith(end)),
    );
    expect(imagesIn(zip).length).toBeGreaterThan(0);
    expect(undeclared).toEqual([]);
  });
});

describe('the page of the Word export', () => {
  let dir;
  beforeEach(() => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'docx-export-'));
  });
  afterEach(() => fs.rmSync(dir, { recursive: true, force: true }));

  // [width, height] of the page of an export with this many columns, in twips.
  async function pageSize(columnCount) {
    const file = path.join(dir, 'export.docx');
    const columns = Array.from({ length: columnCount }, (_, i) => ({
      header: `عمود ${i + 1}`,
      key: `column_${i + 1}`,
    }));
    await generateDocx('الطلاب', columns, [{ column_1: 'أحمد' }], file, {});
    const xml = new PizZip(fs.readFileSync(file)).file('word/document.xml').asText();
    const [size] = /<w:pgSz [^>]*>/.exec(xml);
    return ['w', 'h'].map((side) => Number(new RegExp(` w:${side}="([0-9]+)"`).exec(size)[1]));
  }

  // The export window: «سيتم إنشاء التقرير بالوضع الأفقي» when more than four columns are ticked.
  it.each([5, 30])('is landscape with %i columns, as the export window says', async (columns) => {
    const [width, height] = await pageSize(columns);
    expect(width).toBeGreaterThan(height);
  });

  it('is portrait with four columns', async () => {
    const [width, height] = await pageSize(4);
    expect(height).toBeGreaterThan(width);
  });
});
