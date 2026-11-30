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
function canonicalRole(role) {
  const value = String(role || '').trim().toLowerCase();
  if (value === 'member' || value === 'customer') return 'resident';
  return value;
}
function sanitizeUser(user) {
  const clean = Object.assign({}, user);
  clean.role = canonicalRole(clean.role);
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
  return sheetToJSON('Users').find(u => String(u.user_id) === String(userId)) || null;
}
function requireRole(user, roles) {
  return !!user && roles.map(canonicalRole).indexOf(canonicalRole(user.role)) >= 0;
}
function handleRequest(e) {
  try {
    let payload = {};
    if (e && e.postData && e.postData.contents) payload = JSON.parse(e.postData.contents);
    const action = payload.action || (e && e.parameter && e.parameter.action) || '';
    if (action === 'login') return jsonOutput(loginUser(payload.username, payload.password));
    const requester = getSessionUser(payload.session_token);
    if (action === 'logout') {
      if (payload.session_token) CacheService.getScriptCache().remove('water_session_' + payload.session_token);
      return jsonOutput({ status: 'success' });
    }
    if (!requester) return jsonOutput({ status: 'error', message: 'Session หมดอายุหรือไม่ได้เข้าสู่ระบบ กรุณาเข้าสู่ระบบใหม่' });
    let result;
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
        result = requester.role === 'staff' ? saveResidentSecure(payload.data) : saveUserSecure(payload.data); break;
      case 'updateMeterReading':
        if (!requireRole(requester, ['admin','staff'])) return jsonOutput({status:'error',message:'ไม่มีสิทธิ์แก้ไขเลขมิเตอร์'});
        result = updateMeterReading(payload.user_id, payload.last_meter); break;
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
        if (!requireRole(requester, ['admin','staff'])) return jsonOutput({status:'error',message:'ไม่มีสิทธิ์ออกบิล'});
        result = saveBillData(payload.data); break;
      case 'deleteBill':
        if (!requireRole(requester, ['admin'])) return jsonOutput({status:'error',message:'ไม่มีสิทธิ์ลบบิล'});
        result = deleteRow('Bills', 'bill_id', payload.id); break;
      case 'payBill':
        if (!requireRole(requester, ['resident'])) return jsonOutput({status:'error',message:'เฉพาะสมาชิกผู้ใช้น้ำเท่านั้นที่แจ้งชำระบิลได้'});
        result = updateBillPayment(requester, payload.bill_id, payload.payment_method, payload.slip_base64); break;
      case 'approveBill':
        if (!requireRole(requester, ['admin','staff','treasurer'])) return jsonOutput({status:'error',message:'ไม่มีสิทธิ์อนุมัติการชำระ'});
        result = approveBillStatus(requester, payload.bill_id, payload.status, payload.payment_method, payload.collected_by); break;
      default: return jsonOutput({status:'error',message:'ไม่รองรับ action: ' + action});
    }
    return jsonOutput(result);
  } catch (err) {
    return jsonOutput({ status: 'error', message: String(err && err.message || err) });
  }
}
function loginUser(username, password) {
  const sheet = SS.getSheetByName('Users');
  if (!sheet) return {status:'error',message:'ไม่พบชีต Users'};
  const values = sheet.getDataRange().getDisplayValues();
  if (values.length < 2) return {status:'error',message:'ไม่พบผู้ใช้งาน'};
  const headers = values[0], ui = headers.indexOf('username'), hi = headers.indexOf('house_no'), pi = headers.indexOf('password');
  if ([ui,hi,pi].some(i => i < 0)) return {status:'error',message:'โครงสร้างชีต Users ไม่ถูกต้อง'};
  for (let r = 1; r < values.length; r++) {
    const row = values[r], u = String(row[ui] || '').trim(), h = String(row[hi] || '').trim();
    if ((u === String(username || '').trim() || h === String(username || '').trim()) && verifyPassword(password, row[pi])) {
      if (!String(row[pi]).startsWith('SHA256:')) sheet.getRange(r + 1, pi + 1).setValue(hashPassword(password));
      const user = {}; headers.forEach((key, i) => user[key] = row[i]);
      const safe = sanitizeUser(user);
      return {status:'success', user:safe, session_token:createSession(user)};
    }
  }
  return {status:'error',message:'ชื่อผู้ใช้/บ้านเลขที่ หรือรหัสผ่านไม่ถูกต้อง'};
}
function getAllData(user, includeSlips) {
  let users = sheetToJSON('Users').map(sanitizeUser), bills = sheetToJSON('Bills');
  if (canonicalRole(user.role) === 'staff') users = users.filter(u => canonicalRole(u.role) === 'resident');
  else if (canonicalRole(user.role) === 'resident') {
    users = users.filter(u => String(u.house_no) === String(user.house_no));
    bills = bills.filter(b => String(b.house_no) === String(user.house_no));
  }
  bills = bills.map(b => {
    if (!includeSlips && String(b.slip_url || '').startsWith('data:image')) b.slip_url = 'HAS_SLIP';
    return b;
  });
  const canViewFinance = requireRole(user, ['admin','treasurer']);
  return {status:'success', users, bank:sheetToJSON('Bank')[0] || {}, village:sheetToJSON('Village')[0] || {}, rates:sheetToJSON('Rates')[0] || {}, bills,
    remittances:canViewFinance ? optionalSheetToJSON('Remittances') : [],
    other_transactions:canViewFinance ? optionalSheetToJSON('OtherTransactions') : [],
    reconciliations:canViewFinance ? optionalSheetToJSON('Reconciliations') : [],
    audit_logs:canViewFinance ? optionalSheetToJSON('AuditLogs') : []};
}
function getBillSlip(user, billId) {
  const bill = sheetToJSON('Bills').find(b => String(b.bill_id) === String(billId));
  if (!bill) return {status:'error',message:'ไม่พบบิล'};
  if (canonicalRole(user.role) === 'resident' && String(bill.house_no) !== String(user.house_no)) return {status:'error',message:'ไม่มีสิทธิ์ดูสลิปของบ้านอื่น'};
  return {status:'success',slip_url:bill.slip_url || ''};
}
function withWriteLock(callback) {
  const lock = LockService.getScriptLock();
  if (!lock.tryLock(10000)) return {status:'error',message:'มีรายการอื่นกำลังบันทึก กรุณาลองใหม่'};
  try { return callback(); } finally { lock.releaseLock(); }
}
function upsertRow(sheetName, idField, obj) {
  return withWriteLock(() => {
    const sheet = SS.getSheetByName(sheetName), values = sheet.getDataRange().getDisplayValues(), headers = getHeaders(sheet);
    const idIndex = headers.indexOf(idField);
    if (idIndex < 0) throw new Error('ไม่พบคอลัมน์ ' + idField);
    const rowIndex = values.findIndex((row, i) => i > 0 && String(row[idIndex]) === String(obj[idField] || ''));
    if (!obj[idField] || rowIndex < 0) {
      obj[idField] = obj[idField] || (sheetName === 'Bills' ? 'BILL-' : 'U-') + Utilities.getUuid();
      sheet.appendRow(headers.map(h => obj[h] !== undefined ? obj[h] : ''));
    } else {
      const old = values[rowIndex];
      sheet.getRange(rowIndex + 1, 1, 1, headers.length).setValues([headers.map((h,i) => obj[h] !== undefined ? obj[h] : old[i])]);
    }
    return {status:'success',id:obj[idField]};
  });
}
function saveUserSecure(obj) {
  if (!obj || typeof obj !== 'object') return {status:'error',message:'ข้อมูลผู้ใช้ไม่ถูกต้อง'};
  if (obj.password) obj.password = hashPassword(obj.password);
  else delete obj.password;
  if (!obj.user_id && !obj.password) return {status:'error',message:'ต้องกำหนดรหัสผ่านสำหรับผู้ใช้ใหม่'};
  return upsertRow('Users','user_id',obj);
}
function adminResetPassword(id, password) {
  if (!password || String(password).length < 4) return {status:'error',message:'รหัสผ่านต้องมีอย่างน้อย 4 ตัวอักษร'};
  return withWriteLock(() => {
    const sheet=SS.getSheetByName('Users'), values=sheet.getDataRange().getDisplayValues(), headers=getHeaders(sheet);
    const i=headers.indexOf('user_id'), p=headers.indexOf('password');
    for(let r=1;r<values.length;r++) if(String(values[r][i])===String(id)){sheet.getRange(r+1,p+1).setValue(hashPassword(password));return {status:'success'};}
    return {status:'error',message:'ไม่พบผู้ใช้งาน'};
  });
}
function updateSingleRow(name,obj) {
  return withWriteLock(() => {
    const sheet=SS.getSheetByName(name), headers=getHeaders(sheet);
    const row=headers.map(h => obj && obj[h] !== undefined ? obj[h] : '');
    if(sheet.getLastRow()<2) sheet.appendRow(row); else sheet.getRange(2,1,1,headers.length).setValues([row]);
    return {status:'success'};
  });
}
function deleteRow(name,key,id) {
  return withWriteLock(() => {
    const sheet=SS.getSheetByName(name), values=sheet.getDataRange().getDisplayValues(), headers=getHeaders(sheet), idx=headers.indexOf(key);
    for(let r=values.length-1;r>=1;r--) if(String(values[r][idx])===String(id)){sheet.deleteRow(r+1);return {status:'success'};}
    return {status:'error',message:'ไม่พบรายการที่ต้องการลบ'};
  });
}
function saveBillData(bill) {
  if (!bill || !bill.bill_id || !bill.house_no || !bill.user_id) return {status:'error',message:'ข้อมูลบิลไม่ครบถ้วน'};
  return withWriteLock(() => {
    const billSheet = SS.getSheetByName('Bills');
    const userSheet = SS.getSheetByName('Users');
    if (!billSheet || !userSheet) return {status:'error',message:'ไม่พบชีต Bills หรือ Users'};
    const billValues = billSheet.getDataRange().getDisplayValues();
    const billHeaders = getHeaders(billSheet);
    const userValues = userSheet.getDataRange().getDisplayValues();
    const userHeaders = getHeaders(userSheet);
    const billIdIndex = billHeaders.indexOf('bill_id');
    const userIdIndex = userHeaders.indexOf('user_id');
    const meterIndex = userHeaders.indexOf('last_meter');
    const currMeter = bill.curr_meter;
    const userRow = userValues.findIndex((row, index) => index > 0 && String(row[userIdIndex]) === String(bill.user_id));
    if (billIdIndex < 0 || userIdIndex < 0 || meterIndex < 0 || userRow < 1) return {status:'error',message:'ไม่พบผู้ใช้น้ำหรือคอลัมน์ที่จำเป็น'};
    const billRow = billValues.findIndex((row, index) => index > 0 && String(row[billIdIndex]) === String(bill.bill_id));
    const nextBillRow = billHeaders.map(header => bill[header] !== undefined ? String(bill[header]) : '');
    if (billRow < 1) billSheet.appendRow(nextBillRow);
    else billSheet.getRange(billRow + 1, 1, 1, billHeaders.length).setValues([billHeaders.map((header, i) => bill[header] !== undefined ? String(bill[header]) : billValues[billRow][i])]);
    const previousBillMeterIndex = billHeaders.indexOf('curr_meter');
    const priorBillMeter = billRow >= 1 && previousBillMeterIndex >= 0 ? Number(billValues[billRow][previousBillMeterIndex] || 0) : null;
    const latestUserMeter = Number(userValues[userRow][meterIndex] || 0);
    if (billRow < 1 || latestUserMeter === priorBillMeter) userSheet.getRange(userRow + 1, meterIndex + 1).setNumberFormat('@').setValue(String(currMeter));
    return {status:'success',id:bill.bill_id};
  });
}
function updateBillPayment(user,id,method,slip) {
  return withWriteLock(() => {
    const sheet=SS.getSheetByName('Bills'), values=sheet.getDataRange().getDisplayValues(), headers=getHeaders(sheet);
    const idIdx=headers.indexOf('bill_id'), houseIdx=headers.indexOf('house_no'), statusIdx=headers.indexOf('status');
    for(let r=1;r<values.length;r++) if(String(values[r][idIdx])===String(id)){
      if(canonicalRole(user.role)==='resident' && String(values[r][houseIdx])!==String(user.house_no)) return {status:'error',message:'ไม่มีสิทธิ์แจ้งชำระบิลของบ้านอื่น'};
      const row=values[r]; row[statusIdx]='รอตรวจสอบ';
      const set=(key,val)=>{const i=headers.indexOf(key);if(i>=0)row[i]=val;};
      set('slip_ref',slip || ''); set('paid_date',Utilities.formatDate(new Date(),'Asia/Bangkok','dd/MM/yyyy HH:mm:ss')); set('payment_method',method || 'โอนเงิน'); set('collected_by','โอนเข้าบัญชีหมู่บ้าน');
      sheet.getRange(r+1,1,1,headers.length).setValues([row]); return {status:'success'};
    }
    return {status:'error',message:'ไม่พบบิล'};
  });
}
function approveBillStatus(user,id,status,method,collectedBy) {
  return withWriteLock(() => {
    const sheet=SS.getSheetByName('Bills'), values=sheet.getDataRange().getDisplayValues(), headers=getHeaders(sheet);
    const idIdx=headers.indexOf('bill_id'), statusIdx=headers.indexOf('status');
    for(let r=1;r<values.length;r++) if(String(values[r][idIdx])===String(id)){
      const row=values[r]; row[statusIdx]=status;
      const set=(key,val)=>{const i=headers.indexOf(key);if(i>=0)row[i]=val;};
      if(status==='ชำระแล้ว'){const paidIndex=headers.indexOf('paid_date');set('paid_date',paidIndex>=0 && row[paidIndex] ? row[paidIndex] : Utilities.formatDate(new Date(),'Asia/Bangkok','dd/MM/yyyy HH:mm:ss'));if(method)set('payment_method',method);if(collectedBy)set('collected_by',collectedBy);set('verified_by',String(user.full_name || user.username || ''));} else {set('verified_by','');}
      sheet.getRange(r+1,1,1,headers.length).setValues([row]); return {status:'success'};
    }
    return {status:'error',message:'ไม่พบบิล'};
  });
}

/**
 * Run manually from the Apps Script editor after backing up the spreadsheet.
 * Adds the optional payment_method field required to retain payment channel.
 * This migration is intentionally NOT called automatically by the web app.
 */
function migrateBillsPaymentMethodColumn() {
  const sheet = SS.getSheetByName('Bills');
  if (!sheet) throw new Error('ไม่พบชีต Bills');
  const required = ['payment_method','verified_by','collected_by','slip_ref'];
  const headers = getHeaders(sheet);
  let nextColumn = headers.length + 1;
  const added = [];
  required.forEach(name => {
    if (headers.indexOf(name) < 0) {
      sheet.getRange(1, nextColumn).setValue(name);
      nextColumn++;
      added.push(name);
    }
  });
  return added.length ? 'เพิ่มคอลัมน์: ' + added.join(', ') : 'คอลัมน์เพิ่มเติมมีครบแล้ว';
}

function optionalSheetToJSON(name) {
  return SS.getSheetByName(name) ? sheetToJSON(name) : [];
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
  return upsertRow(config[0], config[1], data);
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

/**
 * Run manually in Apps Script after backing up the spreadsheet.
 * Creates the additional V5 financial tabs; it never runs automatically.
 */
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
  return 'สร้าง/ตรวจสอบชีตการเงินเรียบร้อยแล้ว';
}

function updateMeterReading(userId, lastMeter) {
  if (!userId || lastMeter === undefined || Number(lastMeter) < 0) return {status:'error',message:'ข้อมูลเลขมิเตอร์ไม่ถูกต้อง'};
  return withWriteLock(() => {
    const sheet = SS.getSheetByName('Users'), values = sheet.getDataRange().getDisplayValues(), headers = getHeaders(sheet);
    const idIndex = headers.indexOf('user_id'), meterIndex = headers.indexOf('last_meter');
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
  const values = sheet.getDataRange().getDisplayValues();
  const headers = getHeaders(sheet);
  const idIndex = headers.indexOf('user_id'), roleIndex = headers.indexOf('role');
  const existing = values.findIndex((row, index) => index > 0 && String(row[idIndex]) === String(obj.user_id || ''));
  if (existing > 0 && String(values[existing][roleIndex]) !== 'resident') return {status:'error',message:'ไม่อนุญาตให้เจ้าหน้าที่แก้ไขบัญชีที่ไม่ใช่ผู้ใช้น้ำ'};
  if (existing < 0 && !obj.password) return {status:'error',message:'ต้องกำหนดรหัสผ่านสำหรับผู้ใช้น้ำใหม่'};
  if (obj.password) obj.password = hashPassword(obj.password);
  else delete obj.password;
  return upsertRow('Users','user_id',obj);
}
