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

/** V7.1: ชีต/คอลัมน์ใหม่ (อัตราค่าน้ำตามรอบ, สวิตช์ระบบ, ไฟล์แนบ, ถังกู้คืน, ชุดสำรอง) */
function setupV71() {
  const out = [];
  const make = (name, headers) => {
    let sheet = SS.getSheetByName(name);
    if (!sheet) { sheet = SS.insertSheet(name); out.push('สร้างชีต ' + name); }
    if (sheet.getLastRow() === 0) sheet.getRange(1, 1, 1, headers.length).setValues([headers]);
    else ensureColumns(sheet, headers);
    return sheet;
  };
  const rs = make('RateSchedule', RATE_HEADERS);
  if (rs.getLastRow() < 2) {
    // ย้ายอัตราเดิมในชีต Rates มาเป็นอัตราเริ่มต้น (มีผลตั้งแต่รอบแรกสุด) → บิลเก่าไม่เปลี่ยน
    const r = getConfigRow('Rates');
    appendObjectRow(rs, getHeaders(rs), { rate_id: 'RATE-BASE', effective_cycle: '01/2500', price_per_unit: toNum(r.price_per_unit) || 0,
      service_fee: toNum(r.service_fee) || 0, meter_fee: toNum(r.meter_fee) || 0, vat_percent: toNum(r.vat_percent) || 0,
      note: 'อัตราเดิมก่อน V7.1', created_by: 'setupV71', created_at: nowText() });
    out.push('ย้ายอัตราเดิมไป RateSchedule');
  }
  make('Settings', ['key', 'value', 'updated_by', 'updated_at']);
  make('Attachments', ATTACHMENT_HEADERS);
  make('DeletedRecords', DELETED_HEADERS);
  make('Backups', BACKUP_HEADERS);
  Object.keys(FINANCE_TYPES).forEach(k => { const c = FINANCE_TYPES[k], sh = SS.getSheetByName(c.sheet); if (sh) ensureColumns(sh, c.headers.concat(FINANCE_EXTRA_COLUMNS)); });   // V7.4: channel, expected_amount, system_cash/bank
  ensureColumns(SS.getSheetByName('Bills'), ['price_per_unit', 'vat_percent', 'created_at', 'updated_by', 'updated_at', 'transfer_at', 'transfer_amount', 'reject_reason']);
  ensureColumns(SS.getSheetByName('Users'), ['status', 'position']);
  // คอลัมน์ข้อความ: ตั้งรูปแบบเป็น Plain text ทั้งคอลัมน์ กัน "12/2569" / "99/1" กลายเป็นวันที่
  ['Bills', 'Users'].forEach(n => {
    const sh = SS.getSheetByName(n), headers = getHeaders(sh);
    headers.forEach((h, i) => { if (TEXT_COLUMNS.indexOf(h) >= 0) sh.getRange(2, i + 1, Math.max(1, sh.getMaxRows() - 1), 1).setNumberFormat('@'); });
  });
  bumpDataVersion();
  return out.length ? out.join(', ') : 'ชีต V7.1 พร้อมแล้ว';
}

/** ติดตั้งสำรองข้อมูลอัตโนมัติทุกวันเวลา ~02:00 (รันครั้งเดียว) */
function installDailyBackupTrigger() {
  ScriptApp.getProjectTriggers().filter(t => t.getHandlerFunction() === 'dailyBackupJob').forEach(t => ScriptApp.deleteTrigger(t));
  ScriptApp.newTrigger('dailyBackupJob').timeBased().everyDays(1).atHour(2).inTimezone('Asia/Bangkok').create();
  return 'ติดตั้งสำรองข้อมูลอัตโนมัติรายวันแล้ว (ประมาณ 02:00 น.)';
}

/** รันครั้งเดียวหลังอัปเดตโค้ด: ตรวจ/เพิ่มคอลัมน์และชีตทั้งหมดที่ต้องใช้ (รันซ้ำได้ ไม่ทับข้อมูลเดิม) */
function setupAll() {
  return [setupFinanceSheets(), migrateBillsPaymentMethodColumn(), migrateThemeColumn(), setupV71()].join(' | ');
}
