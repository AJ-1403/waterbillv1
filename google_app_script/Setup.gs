/**
 * Setup.gs — ฟังก์ชันที่ต้อง "รันมือ" จาก Apps Script editor หลังสำรองสเปรดชีตแล้วเท่านั้น
 * (เว็บแอปไม่เรียกฟังก์ชันเหล่านี้เอง)
 */
function setupFinanceSheets() {
  const schemas = {
    Remittances: ['remittance_id', 'date', 'collector_name', 'amount', 'note', 'status', 'received_by'],
    OtherTransactions: ['transaction_id', 'date', 'type', 'category', 'amount', 'note', 'recorded_by'],
    Reconciliations: ['reconciliation_id', 'date', 'system_balance', 'counted_cash', 'bank_balance', 'diff', 'note', 'auditor'],
    AuditLogs: ['log_id', 'timestamp', 'actor', 'action', 'detail', 'status']
  };
  Object.keys(schemas).forEach(name => {
    let sheet = SS.getSheetByName(name);
    if (!sheet) sheet = SS.insertSheet(name);
    if (sheet.getLastRow() === 0) sheet.getRange(1, 1, 1, schemas[name].length).setValues([schemas[name]]);
  });
  return 'สร้าง/ตรวจสอบชีตการเงินเรียบร้อยแล้ว';
}

function migrateBillsPaymentMethodColumn() {
  const sheet = SS.getSheetByName('Bills');
  if (!sheet) throw new Error('ไม่พบชีต Bills');
  const before = getHeaders(sheet).length;
  const headers = ensureColumns(sheet, ['payment_method', 'verified_by', 'collected_by', 'slip_ref']);
  return headers.length > before ? 'เพิ่มคอลัมน์ ' + (headers.length - before) + ' รายการ' : 'คอลัมน์เพิ่มเติมมีครบแล้ว';
}

/** เพิ่มคอลัมน์ theme_color ในชีต Village (สีธีมที่ใช้ร่วมกันทุกผู้ใช้) */
function migrateThemeColumn() {
  const sheet = SS.getSheetByName('Village');
  if (!sheet) throw new Error('ไม่พบชีต Village');
  const before = getHeaders(sheet).length;
  const headers = ensureColumns(sheet, ['theme_color']);
  return headers.length > before ? 'เพิ่มคอลัมน์ theme_color แล้ว' : 'มีคอลัมน์ theme_color อยู่แล้ว';
}

/** รันครั้งเดียวหลังอัปเดตโค้ดเป็น V7: ตรวจ/เพิ่มคอลัมน์และชีตทั้งหมดที่ต้องใช้ */
function setupAll() {
  return [setupFinanceSheets(), migrateBillsPaymentMethodColumn(), migrateThemeColumn()].join(' | ');
}
