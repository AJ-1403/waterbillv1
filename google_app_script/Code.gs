const SS = SpreadsheetApp.getActiveSpreadsheet();
const SESSION_TTL_SECONDS = 21600;
const PASSWORD_SALT = 'VILLAGE_WATER_SECURE_SALT_2026_#99';

function doGet(e) { return handleRequest(e); }
function doPost(e) { return handleRequest(e); }

function jsonOutput(value) {
  return ContentService.createTextOutput(JSON.stringify(value)).setMimeType(ContentService.MimeType.JSON);
}

function hashPassword(value) {
  const text = String(value || '');
  if (!text) return '';
  if (text.startsWith('SHA256:')) return text;
  const bytes = Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, PASSWORD_SALT + text, Utilities.Charset.UTF_8);
  return 'SHA256:' + bytes.map(b => ('0' + ((b < 0 ? b + 256 : b).toString(16))).slice(-2)).join('');
}

function verifyPassword(input, stored) {
  const raw = String(input || ''), saved = String(stored || '');
  return !!raw && !!saved && (saved.startsWith('SHA256:') ? hashPassword(raw) === saved : raw === saved);
}

function sheetToJSON(name) {
  const sheet = SS.getSheetByName(name);
  if (!sheet) throw new Error('ไม่พบชีต ' + name);
  const values = sheet.getDataRange().getDisplayValues();
  if (values.length < 2) return [];
  const headers = values[0].map(v => String(v).trim());
  return values.slice(1).filter(row => row.some(v => v !== '')).map(row => {
    const obj = {}; headers.forEach((h, i) => { if (h) obj[h] = row[i]; }); return obj;
  });
}

function getHeaders(sheet) {
  if (!sheet || sheet.getLastColumn() < 1) throw new Error('ไม่พบหัวคอลัมน์');
  return sheet.getRange(1, 1, 1, sheet.getLastColumn()).getDisplayValues()[0].map(v => String(v).trim());
}

function sanitizeUser(user) {
  const clean = Object.assign({}, user);
  clean.has_password = !!String(clean.password || '');
  delete clean.password;
  return clean;
}

function createSession(user) {
  const token = Utilities.getUuid().replace(/-/g, '') + Utilities.getUuid().replace(/-/g, '');
  CacheService.getScriptCache().put('water_session_' + token, String(user.user_id), SESSION_TTL_SECONDS);
  return token;
}

function getSessionUser(token) {
  if (!token) return null;
  const userId = CacheService.getScriptCache().get('water_session_' + token);
  if (!userId) return null;
  // ค้นหาใน Users sheet ก่อน (admin, staff, treasurer)
  let found = sheetToJSON('Users').find(u => String(u.user_id) === String(userId));
  if (found) return found;
  // ถ้าไม่เจอ ค้นหาใน Members sheet (สมาชิกผู้ใช้น้ำ)
  found = sheetToJSON('Members').find(m => String(m.user_id) === String(userId) || String(m.member_id) === String(userId));
  return found || null;
}

function requireRole(user, roles) {
  return !!user && roles.indexOf(String(user.role)) >= 0;
}

function withWriteLock(fn) {
  const lock = LockService.getScriptLock();
  lock.tryLock(30000);
  try {
    return fn();
  } finally {
    lock.releaseLock();
  }
}

function handleRequest(e) {
  try {
    let payload = {};
    if (e && e.postData && e.postData.contents) payload = JSON.parse(e.postData.contents);
    const action = payload.action || (e && e.parameter && e.parameter.action) || '';

    // รองรับทั้ง session_token (ใหม่) และ requester_id (เก่า, fallback)
    let requester = null;
    if (payload.session_token) {
      requester = getSessionUser(payload.session_token);
    } else if (payload.requester_id) {
      const users = sheetToJSON('Users');
      requester = users.find(u => String(u.user_id) === String(payload.requester_id)) || null;
      if (!requester) {
        const members = sheetToJSON('Members');
        requester = members.find(m => String(m.user_id) === String(payload.requester_id) || String(m.member_id) === String(payload.requester_id)) || null;
      }
    }

    if (action === 'login') {
      const loginResult = loginUser(payload.username, payload.password);
      if (loginResult.status === 'success' && loginResult.user) {
        const token = createSession(loginResult.user);
        loginResult.session_token = token;
        loginResult.user.session_token = token;
      }
      return jsonOutput(loginResult);
    }
    if (action === 'logout') {
      if (payload.session_token) CacheService.getScriptCache().remove('water_session_' + payload.session_token);
      return jsonOutput({ status: 'success' });
    }
    if (!requester) return jsonOutput({ status: 'error', message: 'Session หมดอายุหรือไม่ได้เข้าสู่ระบบ กรุณาเข้าสู่ระบบใหม่' });

    let result = {};

    switch (action) {
      case 'getAllData': result = getAllData(requester, payload.includeSlips); break;
      case 'saveFinanceRecord':
        if (!requireRole(requester, ['admin','treasurer'])) return jsonOutput({status:'error',message:'เฉพาะ Admin หรือ Treasurer เท่านั้น'});
        result = saveFinanceRecord(payload.record_type, payload.data); break;
      case 'recordAuditLog': result = appendAuditLog(requester, payload.action_name, payload.detail, payload.log_status); break;
      case 'getSlip': result = getBillSlip(requester, payload.bill_id); break;
      case 'saveUser':
        if (!requireRole(requester, ['admin']) && !(requester.role === 'staff' && payload.data && payload.data.role === 'resident')) {
          return jsonOutput({status:'error',message:'ไม่มีสิทธิ์จัดการบัญชีผู้ใช้นี้'});
        }
        result = saveUserSecure(payload.data); break;
      case 'resetPassword':
        if (!requireRole(requester, ['admin'])) return jsonOutput({status:'error',message:'เฉพาะ Admin เท่านั้น'});
        result = adminResetPassword(payload.target_user_id, payload.new_password); break;
      case 'deleteUser':
        if (!requireRole(requester, ['admin'])) return jsonOutput({status:'error',message:'เฉพาะ Admin เท่านั้น'});
        result = deleteRow('Users', 'user_id', payload.id); break;
      case 'saveBank':
        if (!requireRole(requester, ['admin'])) return jsonOutput({status:'error',message:'เฉพาะ Admin เท่านั้น'});
        result = updateSingleRow('Bank', payload.data); break;
      case 'saveVillage':
        if (!requireRole(requester, ['admin'])) return jsonOutput({status:'error',message:'เฉพาะ Admin เท่านั้น'});
        result = updateSingleRow('Village', payload.data); break;
      case 'saveRates':
        if (!requireRole(requester, ['admin'])) return jsonOutput({status:'error',message:'เฉพาะ Admin เท่านั้น'});
        result = updateSingleRow('Rates', payload.data); break;
      case 'saveBill':
        if (!requireRole(requester, ['admin','staff'])) return jsonOutput({status:'error',message:'ไม่มีสิทธิ์ออกบิลหรือแก้ไขบิล'});
        result = saveBillData(payload.data); break;
      case 'deleteBill':
        if (!requireRole(requester, ['admin','staff'])) return jsonOutput({status:'error',message:'ไม่มีสิทธิ์ลบบิล'});
        result = deleteRow('Bills', 'bill_id', payload.id); break;
      case 'payBill':
        result = updateBillPayment(requester, payload.bill_id, payload.payment_method, payload.slip_base64); break;
      case 'approveBill':
        if (!requireRole(requester, ['admin','staff','treasurer'])) return jsonOutput({status:'error',message:'ไม่มีสิทธิ์ยืนยันการชำระ'});
        result = approveBillStatus(payload.bill_id, payload.status, payload.payment_method); break;
      case 'updateMeter':
        result = updateMeterReading(payload.user_id, payload.last_meter); break;
      case 'saveResident':
        if (!requireRole(requester, ['admin','staff'])) return jsonOutput({status:'error',message:'ไม่มีสิทธิ์จัดการข้อมูลผู้ใช้น้ำ'});
        result = saveResidentSecure(payload.data); break;
      default:
        return jsonOutput({ status: 'error', message: 'Invalid action' });
    }

    return jsonOutput(result);
  } catch (err) {
    return jsonOutput({ status: 'error', message: err.toString() });
  }
}

function loginUser(username, password) {
  // ค้นหาใน Users sheet ก่อน (admin, staff, treasurer)
  const userResult = loginUserInSheet('Users', username, password);
  if (userResult.status === 'success') return userResult;

  // ถ้าไม่เจอ ค้นหาใน Members sheet (สมาชิกผู้ใช้น้ำ)
  const memberResult = loginUserInSheet('Members', username, password);
  if (memberResult.status === 'success') return memberResult;

  return { status: 'error', message: 'ชื่อผู้ใช้/บ้านเลขที่ หรือรหัสผ่านไม่ถูกต้อง' };
}

function loginUserInSheet(sheetName, username, password) {
  const sheet = SS.getSheetByName(sheetName);
  if (!sheet) return { status: 'error', message: 'ไม่พบชีต ' + sheetName };
  const data = sheet.getDataRange().getDisplayValues();
  if (data.length <= 1) return { status: 'error', message: 'ไม่พบข้อมูลในชีต ' + sheetName };

  const headers = data[0];
  const userIdx = headers.indexOf('username');
  const houseIdx = headers.indexOf('house_no');
  const passIdx = headers.indexOf('password');
  const roleIdx = headers.indexOf('role');

  for (let i = 1; i < data.length; i++) {
    const row = data[i];
    const uName = String(row[userIdx] || '').trim();
    const hNo = String(row[houseIdx] || '').trim();
    const storedPass = String(row[passIdx] || '').trim();

    if ((uName === String(username).trim() || hNo === String(username).trim()) && verifyPassword(password, storedPass)) {
      // Auto-migrate plaintext password to SHA256 on first successful login
      if (!storedPass.startsWith('SHA256:')) {
        sheet.getRange(i + 1, passIdx + 1).setValue(hashPassword(password));
      }
      let userObj = {};
      headers.forEach((h, idx) => userObj[h] = row[idx]);
      // ถ้าเป็นสมาชิกและยังไม่มี role ให้กำหนดเป็น resident
      if (sheetName === 'Members' && !userObj.role) userObj.role = 'resident';
      return { status: 'success', user: sanitizeUser(userObj) };
    }
  }
  return { status: 'error', message: 'ไม่พบใน sheet ' + sheetName };
}

function getAllData(requester, includeSlips) {
  if (!requester) return { status: 'error', message: 'Unauthorized' };

  const allUsers = sheetToJSON('Users').map(sanitizeUser);
  let visibleUsers = [];
  let allBills = sheetToJSON('Bills');

  // --- อ่านข้อมูลสมาชิกจาก Members sheet ---
  let allMembers = [];
  try {
    allMembers = sheetToJSON('Members').map(m => {
      const clean = Object.assign({}, m);
      delete clean.password;
      return clean;
    });
  } catch (e) {
    // Members sheet อาจยังไม่มี สร้าง array ว่าง
    allMembers = [];
  }

  let visibleMembers = [];
  if (requester.role === 'admin' || requester.role === 'treasurer' || requester.role === 'staff') {
    visibleMembers = allMembers;
  } else {
    // Resident เห็นเฉพาะบ้านของตนเอง
    visibleMembers = allMembers.filter(m => String(m.house_no) === String(requester.house_no));
  }

  if (requester.role === 'admin' || requester.role === 'treasurer') {
    visibleUsers = allUsers;
  } else if (requester.role === 'staff') {
    // Staff เห็นเฉพาะข้อมูลลูกบ้านเพื่อออกบิล ไม่เห็นบัญชี Admin
    visibleUsers = allUsers.filter(u => u.role === 'resident');
  } else {
    // Resident เห็นเฉพาะข้อมูลบ้านของตนเองเท่านั้น (ป้องกันข้อมูลรั่วไหล)
    visibleUsers = allUsers.filter(u => String(u.house_no) === String(requester.house_no));
    allBills = allBills.filter(b => String(b.house_no) === String(requester.house_no));
  }

  const bills = allBills.map(b => {
    const hasSlip = Boolean(b.slip_url && String(b.slip_url).length > 10);
    if (!includeSlips && hasSlip && String(b.slip_url).startsWith('data:image')) {
      b.slip_url = 'HAS_SLIP';
    }
    return b;
  });

  return {
    status: 'success',
    users: visibleUsers,
    members: visibleMembers,
    bank: sheetToJSON('Bank')[0] || {},
    village: sheetToJSON('Village')[0] || {},
    rates: sheetToJSON('Rates')[0] || {},
    bills: bills
  };
}

function getBillSlip(requester, billId) {
  if (!requester) return { status: 'error', message: 'Unauthorized' };
  const bills = sheetToJSON('Bills');
  const b = bills.find(x => String(x.bill_id) === String(billId));
  if (!b) return { status: 'error', message: 'ไม่พบบิล' };
  if (requester.role === 'resident' && String(b.house_no) !== String(requester.house_no)) {
    return { status: 'error', message: 'ไม่มีสิทธิ์ดูสลิปของบ้านหลังอื่น' };
  }
  return { status: 'success', slip_url: b.slip_url || '' };
}

function saveUserSecure(dataObj) {
  const sheet = SS.getSheetByName('Users');
  const values = sheet.getDataRange().getDisplayValues();
  const headers = getHeaders(sheet);
  const idIndex = headers.indexOf('user_id');

  // เข้ารหัสรหัสผ่านด้วย SHA-256 + Salt ก่อนบันทึกลง Sheet
  if (dataObj.password && String(dataObj.password).trim() !== '') {
    dataObj.password = hashPassword(dataObj.password);
  } else {
    delete dataObj.password; // ถ้าไม่กรอกรหัสใหม่ในการแก้ไข ให้คงรหัสเดิมไว้
  }

  if (!dataObj.user_id) {
    if (!dataObj.password) {
      return { status: 'error', message: 'กรุณากำหนดรหัสผ่านสำหรับผู้ใช้งานใหม่' };
    }
    dataObj.user_id = 'U-' + new Date().getTime();
    const newRow = headers.map(h => dataObj[h] !== undefined ? dataObj[h] : '');
    sheet.appendRow(newRow);
  } else {
    for (let i = 1; i < values.length; i++) {
      if (String(values[i][idIndex]) === String(dataObj.user_id)) {
        const updatedRow = headers.map((h, colIndex) => {
          return (dataObj[h] !== undefined && dataObj[h] !== '') ? dataObj[h] : values[i][colIndex];
        });
        sheet.getRange(i + 1, 1, 1, headers.length).setValues([updatedRow]);
        break;
      }
    }
  }
  return { status: 'success' };
}

function adminResetPassword(targetUserId, newPassword) {
  if (!targetUserId || !newPassword || String(newPassword).trim().length < 4) {
    return { status: 'error', message: 'รหัสผ่านใหม่ต้องมีอย่างน้อย 4 ตัวอักษร' };
  }
  const sheet = SS.getSheetByName('Users');
  const values = sheet.getDataRange().getDisplayValues();
  const headers = getHeaders(sheet);
  const idIdx = headers.indexOf('user_id');
  const passIdx = headers.indexOf('password');

  for (let i = 1; i < values.length; i++) {
    if (String(values[i][idIdx]) === String(targetUserId)) {
      sheet.getRange(i + 1, passIdx + 1).setValue(hashPassword(newPassword));
      return { status: 'success', message: 'รีเซ็ตรหัสผ่านและเข้ารหัสเรียบร้อยแล้ว' };
    }
  }
  return { status: 'error', message: 'ไม่พบผู้ใช้งานที่ต้องการรีเซ็ต' };
}

function saveBillData(billObj) {
  const res = upsertRow('Bills', 'bill_id', billObj);
  if (billObj.user_id && billObj.curr_meter !== undefined) {
    const userSheet = SS.getSheetByName('Users');
    const uValues = userSheet.getDataRange().getDisplayValues();
    const uHeaders = getHeaders(userSheet);
    const idIdx = uHeaders.indexOf('user_id');
    const meterIdx = uHeaders.indexOf('last_meter');
    for (let i = 1; i < uValues.length; i++) {
      if (String(uValues[i][idIdx]) === String(billObj.user_id)) {
        userSheet.getRange(i + 1, meterIdx + 1).setNumberFormat('@').setValue(String(billObj.curr_meter));
        break;
      }
    }
  }
  return res;
}

function updateBillPayment(requester, billId, method, slipData) {
  const sheet = SS.getSheetByName('Bills');
  const values = sheet.getDataRange().getDisplayValues();
  const headers = getHeaders(sheet);
  const idIdx = headers.indexOf('bill_id');
  const houseIdx = headers.indexOf('house_no');
  const statusIdx = headers.indexOf('status');
  const slipIdx = headers.indexOf('slip_url');
  const dateIdx = headers.indexOf('paid_date');
  const methodIdx = headers.indexOf('payment_method');

  const nowStr = Utilities.formatDate(new Date(), 'Asia/Bangkok', 'dd/MM/yyyy HH:mm:ss');
  for (let i = 1; i < values.length; i++) {
    if (String(values[i][idIdx]) === String(billId)) {
      if (requester.role === 'resident' && String(values[i][houseIdx]) !== String(requester.house_no)) {
        return { status: 'error', message: 'ไม่มีสิทธิ์แจ้งชำระบิลของบ้านหลังอื่น' };
      }
      const row = values[i];
      row[statusIdx] = 'รอตรวจสอบ';
      if (slipIdx !== -1) row[slipIdx] = slipData || '';
      if (dateIdx !== -1) row[dateIdx] = nowStr;
      if (methodIdx !== -1) row[methodIdx] = method || 'โอนเงิน';
      sheet.getRange(i + 1, 1, 1, headers.length).setValues([row]);
      break;
    }
  }
  return { status: 'success' };
}

function approveBillStatus(billId, newStatus, method) {
  const sheet = SS.getSheetByName('Bills');
  const values = sheet.getDataRange().getDisplayValues();
  const headers = getHeaders(sheet);
  const idIdx = headers.indexOf('bill_id');
  const statusIdx = headers.indexOf('status');
  const dateIdx = headers.indexOf('paid_date');
  const methodIdx = headers.indexOf('payment_method');

  const nowStr = Utilities.formatDate(new Date(), 'Asia/Bangkok', 'dd/MM/yyyy HH:mm:ss');
  for (let i = 1; i < values.length; i++) {
    if (String(values[i][idIdx]) === String(billId)) {
      const row = values[i];
      row[statusIdx] = newStatus;
      if (newStatus === 'ชำระแล้ว') {
        if (dateIdx !== -1 && !row[dateIdx]) row[dateIdx] = nowStr;
        if (methodIdx !== -1 && method) row[methodIdx] = method;
      }
      sheet.getRange(i + 1, 1, 1, headers.length).setValues([row]);
      break;
    }
  }
  return { status: 'success' };
}

function updateMeterReading(userId, lastMeter) {
  if (!userId || lastMeter === undefined || Number(lastMeter) < 0) return {status:'error',message:'ข้อมูลเลขมิเตอร์ไม่ถูกต้อง'};
  return withWriteLock(() => {
    const sheet = SS.getSheetByName('Users');
    const values = sheet.getDataRange().getDisplayValues();
    const headers = getHeaders(sheet);
    const idIndex = headers.indexOf('user_id');
    const meterIndex = headers.indexOf('last_meter');
    if (idIndex < 0 || meterIndex < 0) return {status:'error',message:'ไม่พบคอลัมน์ user_id หรือ last_meter'};
    for (let row = 1; row < values.length; row++) {
      if (String(values[row][idIndex]) === String(userId)) {
        sheet.getRange(row + 1, meterIndex + 1).setNumberFormat('@').setValue(String(lastMeter));
        return {status:'success'};
      }
    }
    return {status:'error',message:'ไม่พบผู้ใช้น้ำ'};
  });
}

function saveResidentSecure(obj) {
  if (!obj || typeof obj !== 'object' || String(obj.role) !== 'resident') return {status:'error',message:'เจ้าหน้าที่เพิ่มหรือแก้ไขได้เฉพาะบัญชีผู้ใช้น้ำ'};
  const sheet = SS.getSheetByName('Users');
  const values = sheet.getDataRange().getValues();
  const headers = getHeaders(sheet);
  const idIndex = headers.indexOf('user_id');
  const roleIndex = headers.indexOf('role');
  const existing = values.findIndex((row, index) => index > 0 && String(row[idIndex]) === String(obj.user_id || ''));
  if (existing > 0 && String(values[existing][roleIndex]) !== 'resident') return {status:'error',message:'ไม่อนุญาตให้เจ้าหน้าที่แก้ไขบัญชีที่ไม่ใช่ผู้ใช้น้ำ'};
  if (existing < 0 && !obj.password) return {status:'error',message:'ต้องกำหนดรหัสผ่านสำหรับผู้ใช้น้ำใหม่'};
  if (obj.password) obj.password = hashPassword(obj.password);
  else delete obj.password;
  return upsertRow('Users','user_id',obj);
}

function saveFinanceRecord(recordType, data) {
  if (!data || typeof data !== 'object') return {status:'error',message:'ข้อมูลรายการไม่ถูกต้อง'};
  const config = {
    remittance: ['Remittances', 'remittance_id'],
    transaction: ['OtherTransactions', 'transaction_id'],
    reconciliation: ['Reconciliations', 'reconciliation_id']
  }[String(recordType || '')];
  if (!config) return {status:'error',message:'ไม่รองรับประเภทรายการนี้'};
  if (!SS.getSheetByName(config[0])) return {status:'error',message:'ยังไม่มีชีต ' + config[0] + ' กรุณารัน setupFinanceSheets หลังสำรองข้อมูล'};
  return withWriteLock(() => upsertRow(config[0], config[1], data));
}

function appendAuditLog(user, actionName, detail, logStatus) {
  const sheet = SS.getSheetByName('AuditLogs');
  if (!sheet) return {status:'error',message:'ยังไม่มีชีต AuditLogs กรุณารัน setupFinanceSheets หลังสำรองข้อมูล'};
  return withWriteLock(() => {
    sheet.appendRow([
      'LOG-' + Utilities.getUuid(), Utilities.formatDate(new Date(),'Asia/Bangkok','dd/MM/yyyy HH:mm:ss'),
      String(user.full_name || user.username || ''), String(actionName || ''), String(detail || ''), String(logStatus || 'สำเร็จ')
    ]);
    return {status:'success'};
  });
}

function setupFinanceSheets() {
  const schemas = {
    Remittances: ['remittance_id','date','collector_name','amount','note','status','received_by'],
    OtherTransactions: ['transaction_id','date','type','category','amount','note','recorded_by'],
    Reconciliations: ['reconciliation_id','date','system_balance','counted_cash','bank_balance','diff','note','auditor'],
    AuditLogs: ['log_id','timestamp','actor','action','detail','status']
  };
  Object.keys(schemas).forEach(name => {
    let sheet = SS.getSheetByName(name);
    if (!sheet) sheet = SS.insertSheet(name);
    if (sheet.getLastRow() === 0) sheet.getRange(1,1,1,schemas[name].length).setValues([schemas[name]]);
  });
  return 'สร้าง/ตรวจสอบชีตการเงิน V5 เรียบร้อยแล้ว';
}
