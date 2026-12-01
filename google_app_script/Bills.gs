/**
 * Bills.gs — ออกบิล, ลบบิล, แจ้งชำระ, รับเงิน/อนุมัติ
 */

/* "1/2569" และ "01/2569" ถือเป็นรอบบิลเดียวกัน */
function normalizeBillingMonth(value) {
  const m = String(value || '').trim().match(/^(\d{1,2})\s*\/\s*(\d{4})$/);
  return m ? ('0' + parseInt(m[1], 10)).slice(-2) + '/' + m[2] : String(value || '').trim();
}

function saveBillData(bill) {
  if (!bill || !bill.bill_id || !bill.house_no || !bill.user_id) return { status: 'error', message: 'ข้อมูลบิลไม่ครบถ้วน' };
  return withWriteLock(() => {
    const billSheet = SS.getSheetByName('Bills');
    const userSheet = SS.getSheetByName('Users');
    if (!billSheet || !userSheet) return { status: 'error', message: 'ไม่พบชีต Bills หรือ Users' };
    const billValues = billSheet.getDataRange().getDisplayValues();
    const billHeaders = getHeaders(billSheet);
    const userValues = userSheet.getDataRange().getDisplayValues();
    const userHeaders = getHeaders(userSheet);
    const billIdIndex = billHeaders.indexOf('bill_id');
    const userIdIndex = userHeaders.indexOf('user_id');
    const meterIndex = userHeaders.indexOf('last_meter');
    const currMeter = bill.curr_meter;
    const userRow = userValues.findIndex((row, index) => index > 0 && String(row[userIdIndex]) === String(bill.user_id));
    if (billIdIndex < 0 || userIdIndex < 0 || meterIndex < 0 || userRow < 1) return { status: 'error', message: 'ไม่พบผู้ใช้น้ำหรือคอลัมน์ที่จำเป็น' };
    const billRow = billValues.findIndex((row, index) => index > 0 && String(row[billIdIndex]) === String(bill.bill_id));
    const latestUserMeter = Number(userValues[userRow][meterIndex] || 0);

    if (!(Number(currMeter) >= Number(bill.prev_meter))) return { status: 'error', message: 'เลขมิเตอร์ครั้งนี้ต้องไม่น้อยกว่าครั้งก่อน' };

    if (billRow < 1) {
      // ---- บิลใหม่: กันออกบิลซ้ำในรอบเดียวกัน (ตรวจที่เซิร์ฟเวอร์ ภายใน lock จึงกัน 2 เครื่องกดพร้อมกันได้) ----
      const monthIdx = billHeaders.indexOf('billing_month'), houseIdx = billHeaders.indexOf('house_no');
      const wantedMonth = normalizeBillingMonth(bill.billing_month);
      const dup = billValues.find((row, i) => i > 0 && String(row[houseIdx]).trim() === String(bill.house_no).trim()
        && normalizeBillingMonth(row[monthIdx]) === wantedMonth);
      if (dup) {
        return { status: 'error', code: 'DUPLICATE_BILL', existing_bill_id: dup[billIdIndex],
          message: 'บ้านเลขที่ ' + bill.house_no + ' ออกบิลรอบ ' + wantedMonth + ' ไปแล้ว (เลขที่บิล ' + dup[billIdIndex] + ')' };
      }
      // เลขมิเตอร์ครั้งก่อนต้องตรงกับค่าล่าสุดในระบบ (กันข้อมูลหน้าเว็บที่ค้างเก่า)
      if (Number(bill.prev_meter) !== latestUserMeter) {
        return { status: 'error', code: 'STALE_METER',
          message: 'เลขมิเตอร์ครั้งก่อนของบ้าน ' + bill.house_no + ' ในระบบคือ ' + latestUserMeter + ' กรุณารีเฟรชข้อมูลแล้วลองใหม่' };
      }
    }

    const nextBillRow = billHeaders.map(header => bill[header] !== undefined ? String(bill[header]) : '');
    if (billRow < 1) billSheet.appendRow(nextBillRow);
    else billSheet.getRange(billRow + 1, 1, 1, billHeaders.length).setValues([billHeaders.map((header, i) => bill[header] !== undefined ? String(bill[header]) : billValues[billRow][i])]);
    const previousBillMeterIndex = billHeaders.indexOf('curr_meter');
    const priorBillMeter = billRow >= 1 && previousBillMeterIndex >= 0 ? Number(billValues[billRow][previousBillMeterIndex] || 0) : null;
    if (billRow < 1 || latestUserMeter === priorBillMeter) userSheet.getRange(userRow + 1, meterIndex + 1).setNumberFormat('@').setValue(String(currMeter));
    return { status: 'success', id: bill.bill_id };
  });
}

/* ลบบิล: ถ้าเป็นบิลล่าสุดของบ้านนั้น ให้ย้อนเลขมิเตอร์กลับเป็นค่าก่อนหน้า เพื่อให้ออกบิลรอบนั้นใหม่ได้ถูกต้อง */
function deleteBillRecord(billId) {
  return withWriteLock(() => {
    const billSheet = SS.getSheetByName('Bills'), userSheet = SS.getSheetByName('Users');
    const billValues = billSheet.getDataRange().getDisplayValues(), bh = getHeaders(billSheet);
    const idIdx = bh.indexOf('bill_id');
    let rowNo = -1;
    for (let r = billValues.length - 1; r >= 1; r--) if (String(billValues[r][idIdx]) === String(billId)) { rowNo = r; break; }
    if (rowNo < 0) return { status: 'error', message: 'ไม่พบรายการที่ต้องการลบ' };
    const row = billValues[rowNo];
    const get = key => { const i = bh.indexOf(key); return i >= 0 ? row[i] : ''; };
    const userId = get('user_id'), curr = Number(get('curr_meter') || 0), prev = Number(get('prev_meter') || 0);
    const userValues = userSheet.getDataRange().getDisplayValues(), uh = getHeaders(userSheet);
    const uIdIdx = uh.indexOf('user_id'), meterIdx = uh.indexOf('last_meter');
    const uRow = userValues.findIndex((r, i) => i > 0 && String(r[uIdIdx]) === String(userId));
    let rolledBack = false;
    if (uRow > 0 && meterIdx >= 0 && Number(userValues[uRow][meterIdx] || 0) === curr) {
      userSheet.getRange(uRow + 1, meterIdx + 1).setNumberFormat('@').setValue(String(prev));
      rolledBack = true;
    }
    billSheet.deleteRow(rowNo + 1);
    return { status: 'success', meter_rolled_back: rolledBack, last_meter: rolledBack ? prev : null };
  });
}

function updateBillPayment(user, id, method, slip) {
  return withWriteLock(() => {
    const sheet = SS.getSheetByName('Bills'), values = sheet.getDataRange().getDisplayValues(), headers = getHeaders(sheet);
    const idIdx = headers.indexOf('bill_id'), houseIdx = headers.indexOf('house_no'), statusIdx = headers.indexOf('status');
    for (let r = 1; r < values.length; r++) if (String(values[r][idIdx]) === String(id)) {
      if (canonicalRole(user.role) === 'resident' && String(values[r][houseIdx]) !== String(user.house_no)) return { status: 'error', message: 'ไม่มีสิทธิ์แจ้งชำระบิลของบ้านอื่น' };
      if (values[r][statusIdx] === BILL_STATUS.PAID) return { status: 'error', message: 'บิลนี้ชำระเงินเรียบร้อยแล้ว' };
      const row = values[r]; row[statusIdx] = BILL_STATUS.PENDING;
      const set = (key, val) => { const i = headers.indexOf(key); if (i >= 0) row[i] = val; };
      set('slip_ref', slip || ''); set('paid_date', Utilities.formatDate(new Date(), 'Asia/Bangkok', 'dd/MM/yyyy HH:mm:ss'));
      set('payment_method', PAY_METHOD.TRANSFER); set('collected_by', 'โอนเข้าบัญชีหมู่บ้าน');
      sheet.getRange(r + 1, 1, 1, headers.length).setValues([row]); return { status: 'success' };
    }
    return { status: 'error', message: 'ไม่พบบิล' };
  });
}

/* รับเงินสด / อนุมัติสลิป
   - Staff: รับได้เฉพาะ "เงินสด" และเฉพาะบิลที่ยังรอชำระ (การตรวจสลิปโอนเป็นหน้าที่ Admin/เหรัญญิก)
   - เงินสดที่ Staff/Admin รับ ยังไม่มีผู้ตรวจรับ → verified_by ว่าง จนกว่าเหรัญญิกรับยอดนำส่ง
   - กดซ้ำบิลที่ชำระแล้วไม่ทำซ้ำ (idempotent) */
function approveBillStatus(user, id, status, method, collectedBy) {
  const valid = [BILL_STATUS.UNPAID, BILL_STATUS.PENDING, BILL_STATUS.PAID];
  if (valid.indexOf(status) < 0) return { status: 'error', message: 'สถานะบิลไม่ถูกต้อง' };
  const role = canonicalRole(user.role);
  return withWriteLock(() => {
    const sheet = SS.getSheetByName('Bills'), values = sheet.getDataRange().getDisplayValues(), headers = getHeaders(sheet);
    const idIdx = headers.indexOf('bill_id'), statusIdx = headers.indexOf('status');
    for (let r = 1; r < values.length; r++) if (String(values[r][idIdx]) === String(id)) {
      const row = values[r], current = row[statusIdx];
      if (role === 'staff') {
        if (status !== BILL_STATUS.PAID || method !== PAY_METHOD.CASH) return { status: 'error', message: 'เจ้าหน้าที่รับชำระได้เฉพาะเงินสด การตรวจสลิปโอนเป็นหน้าที่ของเหรัญญิก' };
        if (current !== BILL_STATUS.UNPAID && current !== BILL_STATUS.PAID) return { status: 'error', message: 'บิลนี้อยู่ระหว่างตรวจสลิป ไม่สามารถรับเงินสดได้' };
      }
      if (current === BILL_STATUS.PAID && status === BILL_STATUS.PAID) return { status: 'success', already_paid: true };
      row[statusIdx] = status;
      const set = (key, val) => { const i = headers.indexOf(key); if (i >= 0) row[i] = val; };
      if (status === BILL_STATUS.PAID) {
        const paidIndex = headers.indexOf('paid_date');
        set('paid_date', paidIndex >= 0 && row[paidIndex] ? row[paidIndex] : Utilities.formatDate(new Date(), 'Asia/Bangkok', 'dd/MM/yyyy HH:mm:ss'));
        if (method) set('payment_method', method);
        const actor = String(user.full_name || user.username || '');
        if (method === PAY_METHOD.CASH) set('collected_by', collectedBy || actor);
        else if (collectedBy) set('collected_by', collectedBy);
        set('verified_by', method === PAY_METHOD.CASH && role !== 'treasurer' ? '' : actor);
      } else { set('verified_by', ''); }
      sheet.getRange(r + 1, 1, 1, headers.length).setValues([row]); return { status: 'success' };
    }
    return { status: 'error', message: 'ไม่พบบิล' };
  });
}

function getBillSlip(user, billId) {
  const bill = sheetToJSON('Bills').find(b => String(b.bill_id) === String(billId));
  if (!bill) return { status: 'error', message: 'ไม่พบบิล' };
  if (canonicalRole(user.role) === 'resident' && String(bill.house_no) !== String(user.house_no)) return { status: 'error', message: 'ไม่มีสิทธิ์ดูสลิปของบ้านอื่น' };
  return { status: 'success', slip_url: bill.slip_url || '' };
}
