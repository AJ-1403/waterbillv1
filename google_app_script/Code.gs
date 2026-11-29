const SS = SpreadsheetApp.getActiveSpreadsheet();
const PASSWORD_SALT = 'VILLAGE_WATER_SECURE_SALT_2026_#99';

function doGet(e) { return handleRequest(e); }
function doPost(e) { return handleRequest(e); }

function hashPassword(plainText) {
  const str = String(plainText || '').trim();
  if (!str) return '';
  if (str.startsWith('SHA256:')) return str;
  const rawHash = Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, PASSWORD_SALT + str, Utilities.Charset.UTF_8);
  const hex = rawHash.map(b => ('0' + ((b < 0 ? b + 256 : b).toString(16))).slice(-2)).join('');
  return 'SHA256:' + hex;
}

function verifyPassword(inputPlain, storedPass) {
  const input = String(inputPlain || '').trim();
  const stored = String(storedPass || '').trim();
  if (!input || !stored) return false;
  if (stored.startsWith('SHA256:')) {
    return hashPassword(input) === stored;
  }
  // รองรับรหัสผ่านเดิมที่ยังไม่เข้ารหัสในครั้งแรก และจะอัปเกรดเป็น SHA256 อัตโนมัติเมื่อล็อกอิน
  return input === stored;
}

function getRequester(requesterId) {
  if (!requesterId) return null;
  // ค้นหาใน Users sheet ก่อน (admin, staff, treasurer)
  const users = sheetToJSON('Users');
  let found = users.find(u => String(u.user_id) === String(requesterId)) || null;
  if (found) return found;
  // ถ้าไม่เจอ ค้นหาใน Members sheet (สมาชิกผู้ใช้น้ำ)
  const members = sheetToJSON('Members');
  return members.find(m => String(m.user_id) === String(requesterId) || String(m.member_id) === String(requesterId)) || null;
}

function handleRequest(e) {
  const lock = LockService.getScriptLock();
  lock.tryLock(10000);
  try {
    let action = e.parameter ? e.parameter.action : '';
    let payload = {};
    if (e.postData && e.postData.contents) {
      payload = JSON.parse(e.postData.contents);
      if (payload.action) action = payload.action;
    }

    const requester = getRequester(payload.requester_id);
    let result = {};

    switch (action) {
      case 'login':
        result = loginUser(payload.username, payload.password);
        break;
      case 'getAllData':
        result = getAllData(requester, payload.includeSlips);
        break;
      case 'getSlip':
        result = getBillSlip(requester, payload.bill_id);
        break;
      case 'saveUser':
        if (!requester || requester.role !== 'admin') {
          result = { status: 'error', message: 'เฉพาะ Admin เท่านั้นที่สามารถเพิ่มหรือแก้ไขข้อมูลผู้ใช้งานได้' };
        } else {
          result = saveUserSecure(payload.data);
        }
        break;
      case 'resetPassword':
        if (!requester || requester.role !== 'admin') {
          result = { status: 'error', message: 'เฉพาะ Admin เท่านั้นที่มีสิทธิ์รีเซ็ตหรือเปลี่ยนรหัสผ่าน' };
        } else {
          result = adminResetPassword(payload.target_user_id, payload.new_password);
        }
        break;
      case 'deleteUser':
        if (!requester || requester.role !== 'admin') {
          result = { status: 'error', message: 'เฉพาะ Admin เท่านั้นที่สามารถลบผู้ใช้งานได้' };
        } else {
          result = deleteRow('Users', 'user_id', payload.id);
        }
        break;
      case 'saveBank':
        if (!requester || requester.role !== 'admin') {
          result = { status: 'error', message: 'เฉพาะ Admin เท่านั้นที่แก้ไขข้อมูลธนาคารได้' };
        } else {
          result = updateSingleRow('Bank', payload.data);
        }
        break;
      case 'saveVillage':
        if (!requester || requester.role !== 'admin') {
          result = { status: 'error', message: 'เฉพาะ Admin เท่านั้นที่แก้ไขข้อมูลหมู่บ้านได้' };
        } else {
          result = updateSingleRow('Village', payload.data);
        }
        break;
      case 'saveRates':
        if (!requester || requester.role !== 'admin') {
          result = { status: 'error', message: 'เฉพาะ Admin เท่านั้นที่แก้ไขเรทค่าน้ำได้' };
        } else {
          result = updateSingleRow('Rates', payload.data);
        }
        break;
      case 'saveBill':
        if (!requester || (requester.role !== 'admin' && requester.role !== 'staff')) {
          result = { status: 'error', message: 'ไม่มีสิทธิ์ออกบิลหรือแก้ไขบิล' };
        } else {
          result = saveBillData(payload.data);
        }
        break;
      case 'deleteBill':
        if (!requester || (requester.role !== 'admin' && requester.role !== 'staff')) {
          result = { status: 'error', message: 'ไม่มีสิทธิ์ลบบิล' };
        } else {
          result = deleteRow('Bills', 'bill_id', payload.id);
        }
        break;
      case 'payBill':
        if (!requester) {
          result = { status: 'error', message: 'กรุณาเข้าสู่ระบบก่อนแจ้งชำระเงิน' };
        } else {
          result = updateBillPayment(requester, payload.bill_id, payload.payment_method, payload.slip_base64);
        }
        break;
      case 'approveBill':
        if (!requester || !['admin', 'staff', 'treasurer'].includes(requester.role)) {
          result = { status: 'error', message: 'เฉพาะ Admin เหรัญญิก หรือพนักงานออกบิลเท่านั้นที่ยืนยันการชำระได้' };
        } else {
          result = approveBillStatus(payload.bill_id, payload.status, payload.payment_method);
        }
        break;
      default:
        result = { status: 'error', message: 'Invalid action' };
    }

    return ContentService.createTextOutput(JSON.stringify(result))
      .setMimeType(ContentService.MimeType.JSON);
  } catch (err) {
    return ContentService.createTextOutput(JSON.stringify({ status: 'error', message: err.toString() }))
      .setMimeType(ContentService.MimeType.JSON);
  } finally {
    lock.releaseLock();
  }
}

function sheetToJSON(sheetName) {
  const sheet = SS.getSheetByName(sheetName);
  if (!sheet) return [];
  const data = sheet.getDataRange().getValues();
  if (data.length <= 1) return [];
  const headers = data[0];
  return data.slice(1).map(row => {
    let obj = {};
    headers.forEach((h, i) => obj[h] = row[i]);
    return obj;
  });
}

function sanitizeUser(u) {
  const clean = Object.assign({}, u);
  clean.has_password = Boolean(clean.password && String(clean.password).trim() !== '');
  delete clean.password; // ไม่ส่งรหัสผ่านหรือค่าแฮชออกไปที่ Frontend เด็ดขาด
  return clean;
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
  if (!sheet) return { status: 'error', message: 'ไม่พบ sheet ' + sheetName };
  const data = sheet.getDataRange().getValues();
  if (data.length <= 1) return { status: 'error', message: 'ไม่พบข้อมูลใน sheet ' + sheetName };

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
  const data = sheet.getDataRange().getValues();
  const headers = data[0];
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
    for (let i = 1; i < data.length; i++) {
      if (String(data[i][idIndex]) === String(dataObj.user_id)) {
        const updatedRow = headers.map((h, colIndex) => {
          return (dataObj[h] !== undefined && dataObj[h] !== '') ? dataObj[h] : data[i][colIndex];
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
  const data = sheet.getDataRange().getValues();
  const headers = data[0];
  const idIdx = headers.indexOf('user_id');
  const passIdx = headers.indexOf('password');

  for (let i = 1; i < data.length; i++) {
    if (String(data[i][idIdx]) === String(targetUserId)) {
      sheet.getRange(i + 1, passIdx + 1).setValue(hashPassword(newPassword));
      return { status: 'success', message: 'รีเซ็ตรหัสผ่านและเข้ารหัสเรียบร้อยแล้ว' };
    }
  }
  return { status: 'error', message: 'ไม่พบผู้ใช้งานที่ต้องการรีเซ็ต' };
}

function upsertRow(sheetName, idField, dataObj) {
  const sheet = SS.getSheetByName(sheetName);
  const data = sheet.getDataRange().getValues();
  const headers = data[0];
  const idIndex = headers.indexOf(idField);

  if (!dataObj[idField]) {
    const prefix = sheetName === 'Bills' ? 'BILL-' : 'U-';
    dataObj[idField] = prefix + new Date().getTime();
    const newRow = headers.map(h => dataObj[h] !== undefined ? dataObj[h] : '');
    sheet.appendRow(newRow);
  } else {
    for (let i = 1; i < data.length; i++) {
      if (String(data[i][idIndex]) === String(dataObj[idField])) {
        const updatedRow = headers.map((h, colIndex) => {
          return (dataObj[h] !== undefined && dataObj[h] !== '') ? dataObj[h] : data[i][colIndex];
        });
        sheet.getRange(i + 1, 1, 1, headers.length).setValues([updatedRow]);
        break;
      }
    }
  }
  return { status: 'success' };
}

function updateSingleRow(sheetName, dataObj) {
  const sheet = SS.getSheetByName(sheetName);
  const data = sheet.getDataRange().getValues();
  const headers = data[0];
  const rowValues = headers.map(h => dataObj[h] !== undefined ? dataObj[h] : '');
  if (data.length <= 1) {
    sheet.appendRow(rowValues);
  } else {
    sheet.getRange(2, 1, 1, headers.length).setValues([rowValues]);
  }
  return { status: 'success' };
}

function deleteRow(sheetName, idField, idValue) {
  const sheet = SS.getSheetByName(sheetName);
  const data = sheet.getDataRange().getValues();
  const idIndex = data[0].indexOf(idField);
  for (let i = data.length - 1; i >= 1; i--) {
    if (String(data[i][idIndex]) === String(idValue)) {
      sheet.deleteRow(i + 1);
      break;
    }
  }
  return { status: 'success' };
}

function saveBillData(billObj) {
  const res = upsertRow('Bills', 'bill_id', billObj);
  if (billObj.user_id && billObj.curr_meter !== undefined) {
    const userSheet = SS.getSheetByName('Users');
    const uData = userSheet.getDataRange().getValues();
    const uHeaders = uData[0];
    const idIdx = uHeaders.indexOf('user_id');
    const meterIdx = uHeaders.indexOf('last_meter');
    for (let i = 1; i < uData.length; i++) {
      if (String(uData[i][idIdx]) === String(billObj.user_id)) {
        userSheet.getRange(i + 1, meterIdx + 1).setValue(billObj.curr_meter);
        break;
      }
    }
  }
  return res;
}

function updateBillPayment(requester, billId, method, slipData) {
  const sheet = SS.getSheetByName('Bills');
  const data = sheet.getDataRange().getValues();
  const headers = data[0];
  const idIdx = headers.indexOf('bill_id');
  const houseIdx = headers.indexOf('house_no');
  const statusIdx = headers.indexOf('status');
  const slipIdx = headers.indexOf('slip_url');
  const dateIdx = headers.indexOf('paid_date');
  const methodIdx = headers.indexOf('payment_method');

  const nowStr = Utilities.formatDate(new Date(), 'Asia/Bangkok', 'dd/MM/yyyy HH:mm:ss');
  for (let i = 1; i < data.length; i++) {
    if (String(data[i][idIdx]) === String(billId)) {
      if (requester.role === 'resident' && String(data[i][houseIdx]) !== String(requester.house_no)) {
        return { status: 'error', message: 'ไม่มีสิทธิ์แจ้งชำระบิลของบ้านหลังอื่น' };
      }
      const row = data[i];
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
  const data = sheet.getDataRange().getValues();
  const headers = data[0];
  const idIdx = headers.indexOf('bill_id');
  const statusIdx = headers.indexOf('status');
  const dateIdx = headers.indexOf('paid_date');
  const methodIdx = headers.indexOf('payment_method');

  const nowStr = Utilities.formatDate(new Date(), 'Asia/Bangkok', 'dd/MM/yyyy HH:mm:ss');
  for (let i = 1; i < data.length; i++) {
    if (String(data[i][idIdx]) === String(billId)) {
      const row = data[i];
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
