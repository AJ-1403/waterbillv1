/**
 * Data.gs — ข้อมูลที่ส่งให้หน้าเว็บ (กรองตาม role) และการตั้งค่าธีมของทั้งระบบ
 */
function getAllData(user, includeSlips) {
  const role = canonicalRole(user.role);
  let users = sheetToJSON('Users').map(sanitizeUser), bills = sheetToJSON('Bills');
  if (role === 'staff') users = users.filter(u => canonicalRole(u.role) === 'resident');
  else if (role === 'resident') {
    users = users.filter(u => String(u.house_no) === String(user.house_no));
    bills = bills.filter(b => String(b.house_no) === String(user.house_no));
  }
  bills = bills.map(b => {
    if (!includeSlips && String(b.slip_url || '').startsWith('data:image')) b.slip_url = 'HAS_SLIP';
    return b;
  });
  const canViewFinance = requireRole(user, ['admin', 'treasurer']);
  return { status: 'success', users, bills,
    bank: getConfigRow('Bank'), village: getConfigRow('Village'), rates: getConfigRow('Rates'),
    remittances: canViewFinance ? optionalSheetToJSON('Remittances') : [],
    other_transactions: canViewFinance ? optionalSheetToJSON('OtherTransactions') : [],
    reconciliations: canViewFinance ? optionalSheetToJSON('Reconciliations') : [],
    audit_logs: canViewFinance ? optionalSheetToJSON('AuditLogs') : [] };
}

/* สีธีมเก็บที่ชีต Village คอลัมน์ theme_color → ทุกคนที่เปิดเว็บ/รีเฟรชข้อมูลจะได้สีเดียวกัน */
function saveThemeColor(hex) {
  if (!/^#[0-9A-Fa-f]{6}$/.test(String(hex || ''))) return { status: 'error', message: 'รหัสสีไม่ถูกต้อง (เช่น #1d4ed8)' };
  return withWriteLock(() => {
    const sheet = SS.getSheetByName('Village');
    if (!sheet) return { status: 'error', message: 'ไม่พบชีต Village' };
    const headers = ensureColumns(sheet, ['theme_color']);
    if (sheet.getLastRow() < 2) sheet.appendRow(headers.map(() => ''));
    sheet.getRange(2, headers.indexOf('theme_color') + 1).setValue(String(hex).toLowerCase());
    invalidateConfigCache('Village');
    return { status: 'success', theme_color: String(hex).toLowerCase() };
  });
}
