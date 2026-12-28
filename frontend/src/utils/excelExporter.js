import * as XLSX from 'xlsx';

const getLocalDateStamp = (date = new Date()) => {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const day = String(date.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
};

const sanitizeFileName = (fileName) => String(fileName || 'rapor')
  .replace(/[\\/:*?"<>|]+/g, ' ')
  .replace(/\s+/g, '_')
  .replace(/_+/g, '_')
  .replace(/^_+|_+$/g, '') || 'rapor';

export const buildExcelFileName = (fileName, date = new Date()) => (
  `${sanitizeFileName(fileName)}_${getLocalDateStamp(date)}.xlsx`
);

const downloadFile = (blob, fileName) => {
  const link = document.createElement('a');
  const objectUrl = URL.createObjectURL(blob);
  link.href = objectUrl;
  link.download = buildExcelFileName(fileName);
  link.style.display = 'none';
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  setTimeout(() => URL.revokeObjectURL(objectUrl), 1000);
};

const createExcelBlob = (buffer) => new Blob([buffer], {
  type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
});

export const exportSectionedToExcel = (sections, sheetName, fileName) => {
  try {
    const allRows = [];
    sections.forEach((section, index) => {
      if (section.title) allRows.push([section.title]);
      if (section.headers?.length > 0) allRows.push(section.headers);
      if (section.rows?.length > 0) {
        section.rows.forEach((row) => allRows.push(row));
      } else {
        allRows.push(['Veri yok']);
      }
      if (index < sections.length - 1) allRows.push([]);
    });

    const worksheet = XLSX.utils.aoa_to_sheet(allRows);
    const colWidths = [];

    allRows.forEach((row) => {
      row.forEach((cell, colIndex) => {
        const cellLength = String(cell ?? '').length;
        colWidths[colIndex] = Math.max(colWidths[colIndex] || 0, cellLength);
      });
    });

    worksheet['!cols'] = colWidths.map((wch) => ({ wch: Math.min(wch + 2, 60) }));
    const workbook = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(workbook, worksheet, sheetName);

    const blob = createExcelBlob(XLSX.write(workbook, { bookType: 'xlsx', type: 'array' }));
    downloadFile(blob, fileName);

    return true;
  } catch (error) {
    console.error('Excel export hatası:', error);
    return false;
  }
};
