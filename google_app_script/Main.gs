/**
 * Main.gs — จุดเข้า (doGet/doPost) และตัวกระจายคำสั่ง (router)
 * สิทธิ์ของแต่ละ action ดูที่ ACTION_ROLES ที่เดียว แก้ที่นี่จุดเดียวพอ
 */
function doGet(e) { return handleRequest(e); }
function doPost(e) { return handleRequest(e); }

function jsonOutput(value) {
  return ContentService.createTextOutput(JSON.stringify(value)).setMimeType(ContentService.MimeType.JSON);
}

// null = ผู้ที่ล็อกอินแล้วทุก role ใช้ได้ (ข้อมูลถูกกรองตาม role ใน getAllData)
const ACTION_ROLES = {
  getAllData: null,
  getSlip: null,
  recordAuditLog: null,
  saveFinanceRecord: ['admin', 'treasurer'],
  saveUser: ['admin', 'staff'],              // staff จัดการได้เฉพาะบัญชี resident (ตรวจใน handler)
  updateMeterReading: ['admin', 'staff'],
  resetPassword: ['admin'],
  deleteUser: ['admin'],
  saveBank: ['admin'],
  saveVillage: ['admin'],
  saveRates: ['admin'],
  saveTheme: ['admin'],
  saveBill: ['admin', 'staff'],
  deleteBill: ['admin'],
  payBill: ['resident'],
  approveBill: ['admin', 'staff', 'treasurer']  // staff ยืนยันได้เฉพาะ "เงินสด" (ตรวจใน handler)
};

const ACTION_HANDLERS = {
  getAllData: (u, p) => getAllData(u, p.includeSlips),
  getSlip: (u, p) => getBillSlip(u, p.bill_id),
  recordAuditLog: (u, p) => appendAuditLog(u, p.action_name, p.detail, p.log_status),
  saveFinanceRecord: (u, p) => saveFinanceRecord(p.record_type, p.data),
  saveUser: (u, p) => (canonicalRole(u.role) === 'staff' ? saveResidentSecure(p.data) : saveUserSecure(p.data)),
  updateMeterReading: (u, p) => updateMeterReading(p.user_id, p.last_meter),
  resetPassword: (u, p) => adminResetPassword(p.target_user_id, p.new_password),
  deleteUser: (u, p) => deleteUserAccount(u, p.id),
  saveBank: (u, p) => updateSingleRow('Bank', p.data),
  saveVillage: (u, p) => updateSingleRow('Village', p.data),
  saveRates: (u, p) => updateSingleRow('Rates', p.data),
  saveTheme: (u, p) => saveThemeColor(p.theme_color),
  saveBill: (u, p) => saveBillData(p.data),
  deleteBill: (u, p) => deleteBillRecord(p.id),
  payBill: (u, p) => updateBillPayment(u, p.bill_id, p.payment_method, p.slip_base64),
  approveBill: (u, p) => approveBillStatus(u, p.bill_id, p.status, p.payment_method, p.collected_by)
};

function handleRequest(e) {
  try {
    let payload = {};
    if (e && e.postData && e.postData.contents) payload = JSON.parse(e.postData.contents);
    const action = payload.action || (e && e.parameter && e.parameter.action) || '';

    // --- action ที่ไม่ต้องมี session ---
    if (action === 'login') return jsonOutput(loginUser(payload.username, payload.password, payload.with_data));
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
    return jsonOutput({ status: 'error', message: String(err && err.message || err) });
  }
}
