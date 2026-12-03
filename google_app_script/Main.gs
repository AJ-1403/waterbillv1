/**
 * Main.gs — จุดเข้า (doGet/doPost) และตัวกระจายคำสั่ง (router)
 * สิทธิ์ของแต่ละ action ดูที่ ACTION_ROLES ที่เดียว แก้ที่นี่จุดเดียวพอ
 * บทบาท: admin=แอดมิน, treasurer=เหรัญญิก, collector=ผู้เก็บเงิน, staff=ผู้ออกบิล, resident=ผู้ใช้น้ำ
 */
function doGet(e) { return handleRequest(e); }
function doPost(e) { return handleRequest(e); }

function jsonOutput(value) {
  return ContentService.createTextOutput(JSON.stringify(value)).setMimeType(ContentService.MimeType.JSON);
}

// null = ผู้ที่ล็อกอินแล้วทุก role ใช้ได้ (ข้อมูลถูกกรองตาม role ใน handler)
const ACTION_ROLES = {
  getAllData: null,
  getSyncState: null,
  getSlip: null,
  recordAuditLog: null,
  // การเงิน: เหรัญญิก/Admin เพิ่ม, Admin เท่านั้นแก้ไข/ลบ
  saveFinanceRecord: ['admin', 'treasurer'],
  updateFinanceRecord: ['admin'],
  deleteFinanceRecord: ['admin'],
  // บัญชีผู้ใช้
  saveUser: ['admin', 'staff'],              // staff จัดการได้เฉพาะบัญชี resident (ตรวจใน handler)
  importResidents: ['admin'],
  resetPassword: ['admin'],
  deleteUser: ['admin'],
  // ตั้งค่า
  saveBank: ['admin'],
  saveVillage: ['admin'],
  saveTheme: ['admin'],
  saveRateSchedule: ['admin'],
  deleteRateSchedule: ['admin'],
  saveSettings: ['admin'],
  setCycleClosed: ['admin'],
  // บิล
  saveBill: ['admin', 'staff'],              // ออกบิลใหม่เท่านั้น
  editBill: ['admin'],
  deleteBill: ['admin'],
  payBill: ['resident'],
  approveBill: ['admin', 'treasurer', 'collector', 'staff'],   // collector/staff รับได้เฉพาะเงินสด (ตรวจใน handler)
  // ไฟล์แนบ
  uploadAttachment: ['admin', 'treasurer', 'resident'],
  getAttachment: ['admin', 'treasurer', 'resident'],
  deleteAttachment: ['admin'],
  // กู้คืนข้อมูล
  listRecovery: ['admin'],
  restoreDeleted: ['admin'],
  createBackup: ['admin'],
  restoreBackup: ['admin']
};

const ACTION_HANDLERS = {
  getAllData: (u, p) => getAllData(u, p.includeSlips),
  getSyncState: () => getSyncState(),
  getSlip: (u, p) => getBillSlip(u, p.bill_id),
  recordAuditLog: (u, p) => appendAuditLog(u, '[หน้าเว็บ] ' + String(p.action_name || ''), p.detail, p.log_status),
  saveFinanceRecord: (u, p) => saveFinanceRecord(u, p.record_type, p.data),
  updateFinanceRecord: (u, p) => updateFinanceRecord(u, p.record_type, p.id, p.data),
  deleteFinanceRecord: (u, p) => deleteFinanceRecord(u, p.record_type, p.id, p.reason),
  saveUser: (u, p) => (canonicalRole(u.role) === 'staff' ? saveResidentSecure(u, p.data) : saveUserSecure(u, p.data)),
  importResidents: (u, p) => importResidents(u, p.rows, p.default_password, p.mode, !!p.dry_run),
  resetPassword: (u, p) => adminResetPassword(u, p.target_user_id, p.new_password),
  deleteUser: (u, p) => deleteUserAccount(u, p.id),
  saveBank: (u, p) => saveConfigSheet(u, 'Bank', p.data),
  saveVillage: (u, p) => saveConfigSheet(u, 'Village', p.data),
  saveTheme: (u, p) => saveThemeColor(u, p.theme_color),
  saveRateSchedule: (u, p) => saveRateSchedule(u, p.data),
  deleteRateSchedule: (u, p) => deleteRateSchedule(u, p.rate_id),
  saveSettings: (u, p) => saveSystemSettings(u, p.settings),
  setCycleClosed: (u, p) => setCycleClosed(u, p.cycle, !!p.closed),
  saveBill: (u, p) => saveBillData(u, p.data),
  editBill: (u, p) => editBillRecord(u, p.data),
  deleteBill: (u, p) => deleteBillRecord(u, p.id),
  payBill: (u, p) => updateBillPayment(u, p.bill_id, p.payment_method, p.slip_ref || p.slip_base64, p.attachment_id, p.transfer_at, p.transfer_amount),
  approveBill: (u, p) => approveBillStatus(u, p.bill_id, p.status, p.payment_method, p.reason),
  uploadAttachment: (u, p) => uploadAttachment(u, p),
  getAttachment: (u, p) => getAttachment(u, p.attachment_id),
  deleteAttachment: (u, p) => deleteAttachment(u, p.attachment_id, p.reason),
  listRecovery: () => listRecovery(),
  restoreDeleted: (u, p) => restoreDeletedRecord(u, p.deleted_id),
  createBackup: (u) => createBackup(u),
  restoreBackup: (u, p) => restoreBackup(u, p.file_id, p.confirm_text)
};

function handleRequest(e) {
  try {
    let payload = {};
    if (e && e.postData && e.postData.contents) payload = JSON.parse(e.postData.contents);
    const action = payload.action || (e && e.parameter && e.parameter.action) || '';

    // --- action ที่ไม่ต้องมี session ---
    if (action === 'login') return jsonOutput(loginUser(payload.username, payload.password, payload.with_data, payload.turnstile_token));
    if (action === 'getPublicInfo') return jsonOutput(getPublicInfo());

    // --- ต้องมี session ---
    if (action === 'logout') {
      if (payload.session_token) CacheService.getScriptCache().remove('water_session_' + payload.session_token);
      return jsonOutput({ status: 'success' });
    }
    const requester = getSessionUser(payload.session_token);
    if (!requester) return jsonOutput({ status: 'error', message: 'Session หมดอายุหรือไม่ได้เข้าสู่ระบบ กรุณาเข้าสู่ระบบใหม่' });
    if (!Object.prototype.hasOwnProperty.call(ACTION_HANDLERS, action)) {
      return jsonOutput({ status: 'error', message: 'ไม่รองรับ action: ' + action });
    }
    const allowed = ACTION_ROLES[action];
    if (allowed && !requireRole(requester, allowed)) {
      return jsonOutput({ status: 'error', message: 'บัญชีของคุณไม่มีสิทธิ์ทำรายการนี้' });
    }
    return jsonOutput(ACTION_HANDLERS[action](requester, payload));
  } catch (err) {
    console.error(err && err.stack || err);
    return jsonOutput({ status: 'error', message: 'เกิดข้อผิดพลาดที่เซิร์ฟเวอร์: ' + String(err && err.message || err) });
  }
}
