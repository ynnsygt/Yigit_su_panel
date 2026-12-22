/**
 * Excel template helpers
 */

import { exportSectionedToExcel } from './excelExporter';

export const exportSectionedExcelWithToast = (sections, sheetName, fileName, notify) => {
  const success = exportSectionedToExcel(sections, sheetName, fileName);
  if (typeof notify !== 'function') return success;

  if (success) {
    setTimeout(() => notify('Excel dosyası indirildi', 'success'), 500);
  } else {
    notify('Excel indirme başarısız', 'error');
  }
  return success;
};

const normalizeRows = (data) => {
  if (!data) return [];
  if (Array.isArray(data)) return data;
  return Object.entries(data);
};

export const addSummarySection = (summaryRows, options = {}) => {
  const {
    title = 'ÖZET',
    headers = ['Metrik', 'Değer']
  } = options;

  const rows = normalizeRows(summaryRows);
  return {
    title,
    headers,
    rows: rows.length > 0 ? rows : [['Veri yok']]
  };
};

export const addFilterInfo = (filters, options = {}) => {
  const {
    title = 'FİLTRE BİLGİSİ',
    headers = ['Filtre', 'Değer']
  } = options;

  const rows = normalizeRows(filters);
  return {
    title,
    headers,
    rows: rows.length > 0 ? rows : [['Veri yok']]
  };
};
