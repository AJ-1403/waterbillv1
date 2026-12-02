/**
 * Data.gs — ข้อมูลที่ส่งให้หน้าเว็บ (กรองตาม role ที่เซิร์ฟเวอร์) และการตั้งค่าธีมของทั้งระบบ
 */
function getAllData(user, includeSlips) {
  // อ่านเลขเวอร์ชัน "ก่อน" อ่านชีต: ข้อมูลที่ส่งไปจึงใหม่เท่ากับหรือใหม่กว่าเวอร์ชันนี้เสมอ
  // (ถ้าอ่านทีหลัง อาจได้เวอร์ชันใหม่แต่ข้อมูลเก่า → อีกเครื่องคิดว่าเป็นปัจจุบันแล้วทั้งที่ขาดบิลใหม่)
  const dataVersion = getDataVersion();
  const role = canonicalRole(user.role);
  let users = sheetToJSON('Users').map(sanitizeUser), bills = sheetToJSON('Bills');
  if (role === 'staff' || role === 'collector') users = users.filter(u => u.role === 'resident' || String(u.user_id) === String(user.user_id));
  else if (role === 'resident') {
    users = users.filter(u => String(u.house_no) === String(user.house_no));
    bills = bills.filter(b => String(b.house_no) === String(user.house_no));
  }
  bills = bills.map(b => {
    if (!includeSlips && String(b.slip_url || '').startsWith('data:image')) b.slip_url = 'HAS_SLIP';
    return b;
  });
  const canViewFinance = role === 'admin' || role === 'treasurer';
  const schedule = getRateSchedule();
  let remittances = [];
  if (canViewFinance) remittances = optionalSheetToJSON('Remittances');
  else if (role === 'collector' || role === 'staff') remittances = optionalSheetToJSON('Remittances').filter(r => String(r.collector_name) === String(user.full_name));
  return { status: 'success', users, bills,
    bank: getConfigRow('Bank'), village: getConfigRow('Village'),
    rates: getRateForCycle(currentCycleKey(), schedule), rate_schedule: schedule.length ? schedule : [legacyRate()],
    settings: publicSettings(), data_version: dataVersion, server_cycle: currentCycleKey(),
    remittances,
    other_transactions: canViewFinance ? optionalSheetToJSON('OtherTransactions') : [],
    reconciliations: canViewFinance ? optionalSheetToJSON('Reconciliations') : [],
    audit_logs: canViewFinance ? optionalSheetToJSON('AuditLogs').slice(-300).reverse() : [],
    attachments: listAttachmentsFor(user, bills) };
}

/* ตรวจความสดใหม่ของข้อมูลแบบเบา (ไม่อ่านชีตข้อมูลหลัก) — หน้าเว็บเรียกทุกไม่กี่วินาที
   ถ้า data_version เปลี่ยน หน้าเว็บจะโหลด getAllData ใหม่ทันที; settings ส่งมาด้วยเพื่อให้สวิตช์ปิด/เปิดมีผลทันที */
function getSyncState() {
  return { status: 'success', data_version: getDataVersion(), settings: publicSettings() };
}

/* สีธีมเก็บที่ชีต Village คอลัมน์ theme_color → ทุกคนที่เปิดเว็บ/รีเฟรชข้อมูลจะได้สีเดียวกัน */
function saveThemeColor(user, hex) {
  if (!/^#[0-9A-Fa-f]{6}$/.test(String(hex || ''))) return { status: 'error', message: 'รหัสสีไม่ถูกต้อง (เช่น #1d4ed8)' };
  return withWriteLock(() => {
    const sheet = SS.getSheetByName('Village');
    if (!sheet) return { status: 'error', message: 'ไม่พบชีต Village' };
    const headers = ensureColumns(sheet, ['theme_color']);
    if (sheet.getLastRow() < 2) sheet.appendRow(headers.map(() => ''));
    sheet.getRange(2, headers.indexOf('theme_color') + 1).setValue(String(hex).toLowerCase());
    invalidateConfigCache('Village');
    appendAuditRow(user, 'เปลี่ยนสีธีมเว็บไซต์', String(hex).toLowerCase());
    return { status: 'success', theme_color: String(hex).toLowerCase() };
  });
}

/* ข้อมูลหมู่บ้าน/ธนาคาร (Admin) — รับเฉพาะคอลัมน์ที่รู้จัก */
function saveConfigSheet(user, name, data) {
  const allowed = { Village: ['village_name', 'address', 'phone', 'tax_id', 'bill_header'], Bank: ['bank_id', 'bank_name', 'account_name', 'account_no', 'qr_url'] }[name];
  if (!allowed || !data || typeof data !== 'object') return { status: 'error', message: 'ข้อมูลไม่ถูกต้อง' };
  const clean = {};
  allowed.forEach(k => { if (data[k] !== undefined) clean[k] = cleanText(data[k], k === 'bill_header' ? 500 : 200); });
  if (clean.qr_url && !/^https:\/\//i.test(clean.qr_url)) return { status: 'error', message: 'ลิงก์ QR ต้องขึ้นต้นด้วย https://' };
  const res = updateSingleRow(name, clean);
  if (res.status === 'success') appendAuditRow(user, name === 'Bank' ? 'แก้ไขบัญชีธนาคารรับชำระ' : 'แก้ไขข้อมูลหมู่บ้าน', Object.keys(clean).map(k => k + '=' + clean[k]).join(', ').slice(0, 1000));
  return res;
}
