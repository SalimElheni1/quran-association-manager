/**
 * @fileoverview Writes an export as PDF.
 */

const fs = require('fs');
const { localizeData } = require('./localizeData');

// pdfmake (~80 ms) is loaded, and its fonts configured, on the first PDF export.
let pdfMakeModule;

// undefined: not loaded yet, null: could not be loaded
let arabicFontAvailable = false;

function loadPdfMake() {
  if (pdfMakeModule !== undefined) return pdfMakeModule;
  let pdfMake;

  console.log('=== Initializing pdfMake and fonts ===');

  try {
    pdfMake = require('pdfmake/build/pdfmake');
    if (!pdfMake.fonts) pdfMake.fonts = {};

    const fonts = {
      Roboto: {
        normal: 'Roboto-Regular.ttf',
        bold: 'Roboto-Medium.ttf',
        italics: 'Roboto-Italic.ttf',
        bolditalics: 'Roboto-MediumItalic.ttf',
      },
    };

    // Try to load Arabic fonts with fallback chain
    let arabicFontLoaded = false;

    // Try Cairo fonts first
    try {
      const cairoRegularPath =
        require.resolve('@fontsource/cairo-play/files/cairo-play-arabic-400-normal.woff2');
      const cairoBoldPath =
        require.resolve('@fontsource/cairo-play/files/cairo-play-arabic-700-normal.woff2');
      fonts.Arabic = {
        normal: cairoRegularPath,
        bold: cairoBoldPath,
        italics: cairoRegularPath,
        bolditalics: cairoBoldPath,
      };
      arabicFontLoaded = true;
      console.log('✓ Cairo Arabic fonts configured');
    } catch (cairoError) {
      // Fallback to Amiri
      try {
        const amiriRegularPath =
          require.resolve('@fontsource/amiri/files/amiri-latin-400-normal.woff2');
        const amiriBoldPath =
          require.resolve('@fontsource/amiri/files/amiri-latin-700-normal.woff2');
        fonts.Arabic = {
          normal: amiriRegularPath,
          bold: amiriBoldPath,
          italics: amiriRegularPath,
          bolditalics: amiriBoldPath,
        };
        arabicFontLoaded = true;
        console.log('✓ Amiri fonts configured (fallback)');
      } catch (amiriError) {
        // Fallback to Noto Sans Arabic
        try {
          const notoRegularPath =
            require.resolve('@fontsource/noto-sans-arabic/files/noto-sans-arabic-arabic-400-normal.woff2');
          const notoBoldPath =
            require.resolve('@fontsource/noto-sans-arabic/files/noto-sans-arabic-arabic-700-normal.woff2');
          fonts.Arabic = {
            normal: notoRegularPath,
            bold: notoBoldPath,
            italics: notoRegularPath,
            bolditalics: notoBoldPath,
          };
          arabicFontLoaded = true;
          console.log('✓ Noto Sans Arabic fonts configured (fallback)');
        } catch (notoError) {
          console.warn('✗ No Arabic fonts available, using Roboto only');
          arabicFontAvailable = false;
        }
      }
    }

    // Use pdfMake.setFonts() with filesystem paths (correct approach for Node.js/Electron)
    pdfMake.setFonts(fonts);
    arabicFontAvailable = arabicFontLoaded;

    console.log(`PDF font initialization complete. Arabic fonts available: ${arabicFontAvailable}`);
  } catch (error) {
    console.warn('pdfmake not available:', error.message);
    pdfMake = null;
  }
  pdfMakeModule = pdfMake;
  return pdfMakeModule;
}

async function generatePdf(title, columns, data, outputPath, headerData) {
  const pdfMake = loadPdfMake();
  const localizedData = localizeData(data);

  const fontToUse = pdfMake && pdfMake.fonts && pdfMake.fonts.Arabic ? 'Arabic' : 'Roboto';
  console.log(`[PDF] Generating PDF with font: ${fontToUse}`);
  // Create pdfmake document definition
  const docDefinition = {
    pageOrientation: columns.length > 4 ? 'landscape' : 'portrait',
    pageSize: 'A4',
    pageMargins: [40, 60, 40, 40], // left, top, right, bottom

    // Font configuration - use Arabic font if available, fallback to Roboto
    // Check if Arabic font is actually registered (which means files are in VFS)
    defaultStyle: {
      font: pdfMake && pdfMake.fonts && pdfMake.fonts.Arabic ? 'Arabic' : 'Roboto',
      fontSize: 10,
      alignment: 'right', // RTL default alignment
    },

    styles: {
      header: {
        fontSize: 16,
        bold: true,
        alignment: 'center',
        margin: [0, 0, 0, 10],
      },
      subheader: {
        fontSize: 14,
        bold: true,
        alignment: 'center',
        margin: [0, 0, 0, 5],
      },
      title: {
        fontSize: 18,
        bold: true,
        alignment: 'center',
        margin: [0, 20, 0, 15],
      },
      tableHeader: {
        fontSize: 11,
        bold: true,
        fillColor: '#2980b9',
        color: 'white',
        alignment: 'center',
      },
      tableCell: {
        fontSize: 9,
        margin: [4, 4, 4, 4],
      },
      tableCellCenter: {
        fontSize: 9,
        margin: [4, 4, 4, 4],
        alignment: 'center',
      },
      tableCellRight: {
        fontSize: 9,
        margin: [4, 4, 4, 4],
        alignment: 'right',
      },
    },

    content: [],
  };

  // Add header content
  if (headerData?.nationalAssociationName) {
    docDefinition.content.push({
      text: headerData.nationalAssociationName,
      style: 'header',
    });
  }

  if (headerData?.localBranchName) {
    docDefinition.content.push({
      text: headerData.localBranchName,
      style: 'subheader',
    });
  }

  // Add main title
  docDefinition.content.push({
    text: title,
    style: 'title',
  });

  // Prepare table data
  const tableHeaders = columns.map((col) => ({
    text: col.header,
    style: 'tableHeader',
  }));

  const tableBody = localizedData.map((row) =>
    columns.map((col, index) => {
      const value = row[col.key] || '';
      const isIdColumn = index === 0 && (col.key === 'matricule' || col.key === 'id');

      return {
        text: String(value),
        style: isIdColumn ? 'tableCellCenter' : 'tableCellRight',
      };
    }),
  );

  // Create table definition
  const tableWidths = columns.map(() => 'auto'); // Auto-width columns

  const table = {
    table: {
      headerRows: 1,
      widths: tableWidths,
      body: [
        tableHeaders, // Header row
        ...tableBody, // Data rows
      ],
    },
    layout: {
      fillColor: (rowIndex) => {
        // Alternate row colors
        return rowIndex % 2 === 1 ? '#f5f5f5' : null;
      },
      hLineWidth: () => 0.5,
      vLineWidth: () => 0.5,
      hLineColor: () => '#aaa',
      vLineColor: () => '#aaa',
      paddingLeft: () => 8,
      paddingRight: () => 8,
      paddingTop: () => 4,
      paddingBottom: () => 4,
    },
  };

  docDefinition.content.push(table);

  // Generate and save PDF. getStream() without a callback lays the document out at once, so a
  // missing font or image throws here. getBuffer(callback) turns that error into an unhandled
  // rejection and never calls back, which left the export waiting forever.
  return new Promise((resolve, reject) => {
    try {
      if (!pdfMake) {
        throw new Error('PDF generation library not available');
      }

      // Create and generate PDF document
      const pdfDoc = pdfMake.createPdf(docDefinition).getStream();
      const chunks = [];
      pdfDoc.on('data', (chunk) => chunks.push(chunk));
      pdfDoc.on('error', (error) => reject(new Error(`PDF generation failed: ${error.message}`)));
      pdfDoc.on('end', () => {
        const buffer = Buffer.concat(chunks);
        if (buffer.length === 0) {
          reject(new Error('PDF generation produced empty buffer'));
          return;
        }

        try {
          // Write PDF to file
          fs.writeFileSync(outputPath, buffer);
          console.log(`✓ PDF generated successfully: ${outputPath}`);
          resolve();
        } catch (writeError) {
          console.error('PDF file write error:', writeError.message);
          reject(new Error(`Failed to save PDF file: ${writeError.message}`));
        }
      });
      pdfDoc.end();
    } catch (error) {
      // pdfmake throws plain strings ("File 'Roboto-Medium.ttf' not found in virtual file system").
      const message = error instanceof Error ? error.message : String(error);
      console.error('PDF generation setup error:', message);
      reject(new Error(`PDF generation failed: ${message}`));
    }
  });
}

module.exports = {
  generatePdf,
};
