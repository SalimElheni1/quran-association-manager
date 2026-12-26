/**
 * @fileoverview Writes an export as a Word file.
 */

const fs = require('fs');
const path = require('path');
const { error: logError } = require('../logger');
const { findImageFile } = require('../imagePaths');
const { localizeData } = require('./localizeData');

let docx;

const docxLib = () => (docx ??= require('docx'));

// The logos a Word file can hold, by file extension. An image added without its type is a part that
// the file does not declare, and Word can call the whole file damaged.
const LOGO_TYPES = { '.png': 'png', '.jpg': 'jpg', '.jpeg': 'jpg', '.gif': 'gif' };

async function generateDocx(title, columns, data, outputPath, headerData) {
  const {
    Document,
    Packer,
    Paragraph,
    TextRun,
    Table,
    TableCell,
    TableRow,
    WidthType,
    AlignmentType,
    VerticalAlign,
    PageOrientation,
    ImageRun,
    Header,
    BorderStyle,
  } = docxLib();
  const localizedData = localizeData(data);

  const titleMap = {
    students: 'تقرير الطلاب',
    teachers: 'تقرير المعلمين',
    admins: 'تقرير المستخدمين',
    attendance: 'تقرير الحضور',
  };
  const exportType = title.split(' ')[0].toLowerCase();
  const arabicTitle = titleMap[exportType] || title;

  const gregorianDate = new Date().toLocaleDateString('ar-TN-u-ca-gregory', {
    year: 'numeric',
    month: 'long',
    day: 'numeric',
  });
  const hijriDate = new Intl.DateTimeFormat('ar-TN-u-ca-islamic', {
    year: 'numeric',
    month: 'long',
    day: 'numeric',
  }).format(new Date());

  const tableHeader = new TableRow({
    // Reverse columns so that the first logical column appears on the right in RTL Word docs
    children: [...columns].reverse().map(
      (col) =>
        new TableCell({
          children: [
            new Paragraph({
              text: col.header,
              alignment: AlignmentType.CENTER,
              bidirectional: true,
            }),
          ],
          verticalAlign: VerticalAlign.CENTER,
        }),
    ),
    tableHeader: true,
  });

  const dataRows = localizedData.map(
    (item) =>
      new TableRow({
        // Reverse column order for RTL
        children: [...columns]
          .slice()
          .reverse()
          .map(
            (col) =>
              new TableCell({
                children: [
                  new Paragraph({
                    // Preserve numeric 0 and boolean false (only convert null/undefined to empty)
                    children: (() => {
                      const cellValue =
                        item[col.key] === undefined || item[col.key] === null ? '' : item[col.key];

                      return [new TextRun(String(cellValue))];
                    })(),
                    bidirectional: true,
                  }),
                ],
              }),
          ),
      }),
  );

  const mainTable = new Table({
    // For RTL documents the visual order in Word places the first logical column on the right.
    // To ensure columns appear in the logical order expected, reverse the column order in each row
    // when creating the docx Table so that Word lays them out correctly.
    rows: [tableHeader, ...dataRows.map((r) => r)],
    width: {
      size: 100,
      type: WidthType.PERCENTAGE,
    },
    bidirectional: true,
  });

  // A logo is an absolute path, or one relative to the user's files or the app's own images.
  const getLogo = (logoPath) => {
    if (!logoPath) return null;
    const file = path.isAbsolute(logoPath) ? logoPath : findImageFile(logoPath);
    // Word needs the size and type of the image: other formats (svg, webp) are left out.
    const type = file && LOGO_TYPES[path.extname(file).toLowerCase()];
    if (!type) return null;
    try {
      const data = fs.readFileSync(file);
      if (data.length === 0) return null;
      return new ImageRun({ type, data, transformation: { width: 100, height: 50 } });
    } catch (error) {
      logError(`The logo ${logoPath} could not be read for the Word export:`, error);
      return null;
    }
  };

  const nationalLogo = getLogo(headerData.nationalLogoPath);
  const branchLogo = getLogo(headerData.regionalLocalLogoPath);

  const headerTable = new Table({
    rows: [
      new TableRow({
        children: [
          new TableCell({
            children: [
              (() => {
                const children = [];
                if (branchLogo) children.push(branchLogo);
                // docx requires paragraphs to have at least one child; add a fallback empty TextRun so packer
                // doesn't produce empty paragraphs which can trigger Word recovery warnings.
                children.push(new TextRun(''));
                return new Paragraph({ children, bidirectional: true });
              })(),
            ],
            verticalAlign: VerticalAlign.CENTER,
          }),
          new TableCell({
            children: [
              new Paragraph({
                text: headerData.nationalAssociationName || '',
                alignment: AlignmentType.CENTER,
                bidirectional: true,
              }),
              new Paragraph({
                text: headerData.localBranchName || headerData.regionalAssociationName || '',
                alignment: AlignmentType.CENTER,
                bidirectional: true,
              }),
            ],
            verticalAlign: VerticalAlign.CENTER,
          }),
          new TableCell({
            children: [
              (() => {
                const children = [];
                if (nationalLogo) children.push(nationalLogo);
                children.push(new TextRun(''));
                return new Paragraph({ children, bidirectional: true });
              })(),
            ],
            verticalAlign: VerticalAlign.CENTER,
          }),
        ],
      }),
    ],
    width: { size: 100, type: WidthType.PERCENTAGE },
    borders: {
      top: { style: BorderStyle.NONE, size: 0, color: 'FFFFFF' },
      bottom: { style: BorderStyle.NONE, size: 0, color: 'FFFFFF' },
      left: { style: BorderStyle.NONE, size: 0, color: 'FFFFFF' },
      right: { style: BorderStyle.NONE, size: 0, color: 'FFFFFF' },
      insideHorizontal: { style: BorderStyle.NONE, size: 0, color: 'FFFFFF' },
      insideVertical: { style: BorderStyle.NONE, size: 0, color: 'FFFFFF' },
    },
  });

  const doc = new Document({
    sections: [
      {
        properties: {
          page: {
            margin: { top: 720, right: 720, bottom: 720, left: 720 },
            // From five columns on, as the export window announces.
            size: {
              orientation:
                columns.length > 4 ? PageOrientation.LANDSCAPE : PageOrientation.PORTRAIT,
            },
          },
        },
        headers: {
          default: new Header({
            children: [headerTable],
          }),
        },
        children: [
          new Paragraph({
            children: [new TextRun({ text: arabicTitle, bold: true, size: 28 })],
            alignment: AlignmentType.CENTER,
          }),
          new Paragraph({
            children: [new TextRun({ text: `${gregorianDate} م / ${hijriDate}`, size: 20 })],
            alignment: AlignmentType.CENTER,
          }),
          new Paragraph({ text: '' }), // Spacer
          mainTable,
        ],
      },
    ],
  });

  // Pack document and write only if packing succeeds. Catch errors and surface them
  try {
    const buffer = await Packer.toBuffer(doc);
    if (!buffer || buffer.length === 0) {
      throw new Error('Packer produced empty buffer for DOCX document');
    }
    fs.writeFileSync(outputPath, buffer);
  } catch (err) {
    // Provide helpful diagnostics in console; do not write an empty/corrupt file
    console.warn('Failed to generate DOCX:', err && err.message ? err.message : err);
    throw err; // let caller handle the error
  }
}

module.exports = {
  generateDocx,
};
