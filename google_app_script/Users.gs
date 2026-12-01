/**
 * Users.gs — บัญชีผู้ใช้ (admin/treasurer/staff) และทะเบียนผู้ใช้น้ำ (resident)
 */
function saveUserSecure(obj) {
  if (!obj || typeof obj !== 'object') return { status: 'error', message: 'ข้อมูลผู้ใช้ไม่ถูกต้อง' };
  if (obj.password) obj.password = hashPassword(obj.password);
  else delete obj.password;
  if (!obj.user_id && !obj.password) return { status: 'error', message: 'ต้องกำหนดรหัสผ่านสำหรับผู้ใช้ใหม่' };
  return upsertRow('Users', 'user_id', obj);
}

function saveResidentSecure(obj) {
  if (!obj || typeof obj !== 'object' || canonicalRole(obj.role) !== 'resident') {
    return { status: 'error', message: 'เจ้าหน้าที่เพิ่มหรือแก้ไขได้เฉพาะบัญชีผู้ใช้น้ำ' };
  }
  const sheet = SS.getSheetByName('Users');
  const values = sheet.getDataRange().getDisplayValues();
  const headers = getHeaders(sheet);
  const idIndex = headers.indexOf('user_id'), roleIndex = headers.indexOf('role');
  const existing = values.findIndex((row, index) => index > 0 && String(row[idIndex]) === String(obj.user_id || ''));
  if (existing > 0 && canonicalRole(values[existing][roleIndex]) !== 'resident') {
    return { status: 'error', message: 'ไม่อนุญาตให้เจ้าหน้าที่แก้ไขบัญชีที่ไม่ใช่ผู้ใช้น้ำ' };
  }
  if (existing < 0 && !obj.password) return { status: 'error', message: 'ต้องกำหนดรหัสผ่านสำหรับผู้ใช้น้ำใหม่' };
  if (obj.password) obj.password = hashPassword(obj.password); else delete obj.password;
  return upsertRow('Users', 'user_id', obj);
}

function adminResetPassword(id, password) {
  if (!password || String(password).length < 4) return { status: 'error', message: 'รหัสผ่านต้องมีอย่างน้อย 4 ตัวอักษร' };
  return withWriteLock(() => {
    const sheet = SS.getSheetByName('Users'), values = sheet.getDataRange().getDisplayValues(), headers = getHeaders(sheet);
    const i = headers.indexOf('user_id'), p = headers.indexOf('password');
    for (let r = 1; r < values.length; r++) {
      if (String(values[r][i]) === String(id)) { sheet.getRange(r + 1, p + 1).setValue(hashPassword(password)); return { status: 'success' }; }
    }
    return { status: 'error', message: 'ไม่พบผู้ใช้งาน' };
  });
}

/* ลบบัญชี: กันลบตัวเอง และกันลบ admin คนสุดท้าย (ไม่งั้นไม่มีใครเข้าระบบได้อีก) */
function deleteUserAccount(requester, id) {
  if (String(id) === String(requester.user_id)) return { status: 'error', message: 'ไม่สามารถลบบัญชีที่กำลังใช้งานอยู่ได้' };
  const users = sheetToJSON('Users');
  const target = users.find(u => String(u.user_id) === String(id));
  if (target && canonicalRole(target.role) === 'admin' && users.filter(u => canonicalRole(u.role) === 'admin').length <= 1) {
    return { status: 'error', message: 'ต้องมีผู้ดูแลระบบ (Admin) อย่างน้อย 1 บัญชี' };
  }
  return deleteRow('Users', 'user_id', id);
}

function updateMeterReading(userId, lastMeter) {
  if (!userId || lastMeter === undefined || Number(lastMeter) < 0) return { status: 'error', message: 'ข้อมูลเลขมิเตอร์ไม่ถูกต้อง' };
  return withWriteLock(() => {
    const sheet = SS.getSheetByName('Users'), values = sheet.getDataRange().getDisplayValues(), headers = getHeaders(sheet);
    const idIndex = headers.indexOf('user_id'), meterIndex = headers.indexOf('last_meter');
    if (idIndex < 0 || meterIndex < 0) return { status: 'error', message: 'ไม่พบคอลัมน์ user_id หรือ last_meter' };
    for (let row = 1; row < values.length; row++) {
      if (String(values[row][idIndex]) === String(userId)) {
        sheet.getRange(row + 1, meterIndex + 1).setNumberFormat('@').setValue(String(lastMeter));
        return { status: 'success' };
      }
    }
    return { status: 'error', message: 'ไม่พบผู้ใช้น้ำ' };
  });
}
