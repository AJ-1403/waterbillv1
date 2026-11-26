const SS = SpreadsheetApp.getActiveSpreadsheet();

function doGet(e) { return handleRequest(e); }
function doPost(e) { return handleRequest(e); }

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

    let result = {};
    switch (action) {
      case 'login':
        result = loginUser(payload.username, payload.password);
        break;
      case 'getAllData':
        result = getAllData(payload.includeSlips);
        break;
      case 'getSlip':
        result = getBillSlip(payload.bill_id);
        break;
      case 'saveUser':
        result = upsertRow('Users', 'user_id', payload.data);
        break;
      case 'deleteUser':
        result = deleteRow('Users', 'user_id', payload.id);
        break;
      case 'saveBank':
        result = updateSingleRow('Bank', payload.data);
        break;
      case 'saveVillage':
        result = updateSingleRow('Village', payload.data);
        break;
      case 'saveRates':
        result = updateSingleRow('Rates', payload.data);
        break;
      case 'saveBill':
        result = saveBillData(payload.data);
        break;
      case 'deleteBill':
        result = deleteRow('Bills', 'bill_id', payload.id);
        break;
      case 'payBill':
        result = updateBillPayment(payload.bill_id, payload.payment_method, payload.slip_base64);
        break;
      case 'approveBill':
        result = approveBillStatus(payload.bill_id, payload.status, payload.payment_method);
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

function loginUser(username, password) {
  const users = sheetToJSON('Users');
  const user = users.find(u =>
    (String(u.username).trim() === String(username).trim() || String(u.house_no).trim() === String(username).trim()) &&
    String(u.password).trim() === String(password).trim()
  );
  if (user) {
    const safeUser = Object.assign({}, user);
    delete safeUser.password;
    return { status: 'success', user: safeUser };
  }
  return { status: 'error', message: 'ชื่อผู้ใช้/บ้านเลขที่ หรือรหัสผ่านไม่ถูกต้อง' };
}

// โหลดข้อมูลทั้งหมดแบบรวดเร็ว (ตัด Base64 สลิปขนาดใหญ่ออกในรอบแรก และโหลดเฉพาะเมื่อกดดูสลิป)
function getAllData(includeSlips) {
  const bills = sheetToJSON('Bills').map(b => {
    const hasSlip = Boolean(b.slip_url && String(b.slip_url).length > 10);
    if (!includeSlips && hasSlip && String(b.slip_url).startsWith('data:image')) {
      b.slip_url = 'HAS_SLIP';
    }
    return b;
  });

  return {
    status: 'success',
    users: sheetToJSON('Users'),
    bank: sheetToJSON('Bank')[0] || {},
    village: sheetToJSON('Village')[0] || {},
    rates: sheetToJSON('Rates')[0] || {},
    bills: bills
  };
}

function getBillSlip(billId) {
  const bills = sheetToJSON('Bills');
  const b = bills.find(x => String(x.bill_id) === String(billId));
  return { status: 'success', slip_url: b ? (b.slip_url || '') : '' };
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

function updateBillPayment(billId, method, slipData) {
  const sheet = SS.getSheetByName('Bills');
  const data = sheet.getDataRange().getValues();
  const headers = data[0];
  const idIdx = headers.indexOf('bill_id');
  const statusIdx = headers.indexOf('status');
  const slipIdx = headers.indexOf('slip_url');
  const dateIdx = headers.indexOf('paid_date');
  const methodIdx = headers.indexOf('payment_method');

  const nowStr = Utilities.formatDate(new Date(), 'Asia/Bangkok', 'dd/MM/yyyy HH:mm:ss');
  for (let i = 1; i < data.length; i++) {
    if (String(data[i][idIdx]) === String(billId)) {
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
