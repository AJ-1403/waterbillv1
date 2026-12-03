/**
 * Bills.gs — ออกบิล, แก้ไข/ลบบิล, แจ้งชำระ, รับเงิน/อนุมัติ
 * หลักการด้านการเงิน:
 *  - ยอดเงินในบิลคำนวณที่เซิร์ฟเวอร์จากอัตราของรอบบิลนั้นเท่านั้น (ไม่เชื่อยอดที่หน้าเว็บส่งมา)
 *  - ทุกการเปลี่ยนสถานะตรวจสถานะปัจจุบันภายใน lock (กันสองเครื่องกดพร้อมกัน/ข้อมูลหน้าจอค้าง)
 *  - ผู้รับเงินสด = ผู้ที่ล็อกอินอยู่จริง (ไม่รับชื่อจากหน้าเว็บ)
 *  - ทุกการเปลี่ยนแปลงด้านการเงินบันทึก Audit Log ที่เซิร์ฟเวอร์
 */

/* "1/2569" และ "01/2569" ถือเป็นรอบบิลเดียวกัน */
function normalizeBillingMonth(value) {
  const m = String(value || '').trim().match(/^(\d{1,2})\s*\/\s*(\d{4})$/);
  return m ? ('0' + parseInt(m[1], 10)).slice(-2) + '/' + m[2] : String(value || '').trim();
}

function writeBillRow(sheet, headers, rowIndex, obj, oldRow) {
  // ค่าเงินที่อ่านจากชีตเป็นข้อความ (getDisplayValues) แปลงกลับเป็นตัวเลขก่อนเขียน เพื่อให้ SUM ในชีตใช้ได้
  const out = Object.assign({}, obj);
  ['prev_meter', 'curr_meter', 'units', 'water_cost', 'service_fee', 'meter_fee', 'vat', 'total_amount', 'price_per_unit', 'vat_percent', 'transfer_amount']
    .forEach(k => { if (out[k] !== undefined && out[k] !== '' && isFinite(toNum(out[k]))) out[k] = toNum(out[k]); });
  setRowObject(sheet, rowIndex + 1, headers, out, oldRow);
}

/* ---------- ออกบิลใหม่ (Admin / ผู้ออกบิล) ---------- */
function saveBillData(user, bill) {
  if (!bill || !bill.user_id || !bill.billing_month) return { status: 'error', message: 'ข้อมูลบิลไม่ครบถ้วน' };
  const cycle = normalizeBillingMonth(bill.billing_month);
  if (!/^\d{2}\/\d{4}$/.test(cycle) || Number(cycle.slice(0, 2)) < 1 || Number(cycle.slice(0, 2)) > 12) return { status: 'error', message: 'รอบบิลไม่ถูกต้อง' };
  const currMeter = toNum(bill.curr_meter);
  if (!isFinite(currMeter) || currMeter < 0 || currMeter > 1e9) return { status: 'error', message: 'เลขมิเตอร์ครั้งนี้ไม่ถูกต้อง' };
  const billId = String(bill.bill_id || ('BILL-' + cycle.slice(3) + cycle.slice(0, 2) + '-' + new Date().getTime()));
  if (!/^BILL-[A-Za-z0-9-]{1,60}$/.test(billId)) return { status: 'error', message: 'เลขที่บิลไม่ถูกต้อง' };

  const settings = publicSettings();
  if (!settings.billing_enabled) return { status: 'error', code: 'BILLING_DISABLED', message: 'ผู้ดูแลระบบปิดการออกบิลอยู่ในขณะนี้' };

  return withWriteLock(() => {
    if (isCycleClosed(cycle)) return { status: 'error', code: 'CYCLE_CLOSED', message: 'รอบบิล ' + cycle + ' ปิดแล้ว ไม่สามารถออกบิลเพิ่มได้ (ผู้ดูแลระบบเปิดรอบได้ที่ ตั้งค่า → เปิด/ปิดระบบ)' };
    const bills = readTable('Bills'), users = readTable('Users');
    const bh = bills.headers, uh = users.headers;
    const need = ['bill_id', 'billing_month', 'house_no', 'curr_meter', 'status'];
    if (need.some(h => bh.indexOf(h) < 0) || ['user_id', 'last_meter', 'house_no'].some(h => uh.indexOf(h) < 0)) return { status: 'error', message: 'โครงสร้างชีต Bills/Users ไม่ครบ กรุณารัน setupAll' };
    if (findRowIndex(bills, 'bill_id', billId) > 0) return { status: 'error', code: 'BILL_EXISTS', message: 'เลขที่บิลนี้มีอยู่แล้ว (การแก้ไขบิลทำได้โดยผู้ดูแลระบบเท่านั้น)' };

    const uRow = findRowIndex(users, 'user_id', bill.user_id);
    if (uRow < 1) return { status: 'error', message: 'ไม่พบผู้ใช้น้ำ' };
    const member = rowToObject(uh, users.values[uRow]);
    if (canonicalRole(member.role) !== 'resident') return { status: 'error', message: 'ออกบิลได้เฉพาะบัญชีผู้ใช้น้ำ' };
    if (String(member.status || '').toLowerCase() === 'inactive') return { status: 'error', message: 'บัญชีผู้ใช้น้ำนี้ถูกปิดใช้งาน' };
    const houseNo = String(member.house_no).trim();

    const mi = bh.indexOf('billing_month'), hi = bh.indexOf('house_no'), idI = bh.indexOf('bill_id');
    const dup = bills.values.find((row, i) => i > 0 && String(row[hi]).trim() === houseNo && normalizeBillingMonth(row[mi]) === cycle);
    if (dup) return { status: 'error', code: 'DUPLICATE_BILL', existing_bill_id: dup[idI], message: 'บ้านเลขที่ ' + houseNo + ' ออกบิลรอบ ' + cycle + ' ไปแล้ว (เลขที่บิล ' + dup[idI] + ')' };

    const prevMeter = toNum(member.last_meter) || 0;
    if (bill.prev_meter !== undefined && toNum(bill.prev_meter) !== prevMeter) {
      return { status: 'error', code: 'STALE_METER', message: 'เลขมิเตอร์ครั้งก่อนของบ้าน ' + houseNo + ' ในระบบคือ ' + prevMeter + ' กรุณารีเฟรชข้อมูลแล้วลองใหม่' };
    }
    if (currMeter < prevMeter) return { status: 'error', message: 'เลขมิเตอร์ครั้งนี้ต้องไม่น้อยกว่าครั้งก่อน (' + prevMeter + ')' };

    const rate = getRateForCycle(cycle);
    const calc = computeBillAmounts(prevMeter, currMeter, rate);
    const rec = Object.assign({
      bill_id: billId, billing_month: cycle, house_no: houseNo, user_id: member.user_id, full_name: member.full_name,
      prev_meter: prevMeter, curr_meter: currMeter, status: BILL_STATUS.UNPAID, slip_url: '', paid_date: '',
      created_by: actorName(user), created_at: nowText(), payment_method: '', verified_by: '', collected_by: '', slip_ref: ''
    }, calc);
    appendObjectRow(bills.sheet, bh, rec);
    users.sheet.getRange(uRow + 1, uh.indexOf('last_meter') + 1).setNumberFormat('@').setValue(String(currMeter));
    appendAuditRow(user, 'ออกบิลค่าน้ำใหม่', 'เลขที่ ' + billId + ' บ้าน ' + houseNo + ' รอบ ' + cycle + ' ' + calc.units + ' หน่วย × ' + rate.price_per_unit + ' = ยอด ' + calc.total_amount + ' บาท');

    // ปิดรอบอัตโนมัติเมื่อออกบิลครบทุกหลัง (ผู้ใช้น้ำที่ยังใช้งาน)
    let autoClosed = false;
    if (settings.billing_auto_close) {
      const ri = uh.indexOf('role'), si = uh.indexOf('status'), uhi = uh.indexOf('house_no');
      const houses = new Set();
      for (let r = 1; r < users.values.length; r++) {
        const row = users.values[r];
        if (canonicalRole(row[ri]) === 'resident' && String(si >= 0 ? row[si] : '').toLowerCase() !== 'inactive' && String(row[uhi]).trim()) houses.add(String(row[uhi]).trim());
      }
      const billed = new Set([houseNo]);
      for (let r = 1; r < bills.values.length; r++) if (normalizeBillingMonth(bills.values[r][mi]) === cycle) billed.add(String(bills.values[r][hi]).trim());
      if (houses.size && [...houses].every(h => billed.has(h))) {
        const list = closedCycles().filter(c => c !== cycle); list.push(cycle);
        writeSettingNoLock(user, 'closed_cycles', JSON.stringify(list));
        appendAuditRow({ full_name: 'ระบบอัตโนมัติ' }, 'ปิดรอบบิลอัตโนมัติ', 'รอบ ' + cycle + ' ออกบิลครบ ' + houses.size + ' หลังแล้ว');
        autoClosed = true;
      }
    }
    return { status: 'success', id: billId, bill: rec, auto_closed: autoClosed };
  });
}

/* ---------- แก้ไขบิล (Admin เท่านั้น ต้องระบุเหตุผล) ---------- */
function editBillRecord(user, data) {
  if (!data || !data.bill_id) return { status: 'error', message: 'ไม่พบเลขที่บิล' };
  const reason = cleanText(data.reason, 300);
  if (reason.length < 3) return { status: 'error', message: 'กรุณาระบุเหตุผลในการแก้ไขบิล (บันทึกใน Audit Log)' };
  return withWriteLock(() => {
    const bills = readTable('Bills'), users = readTable('Users');
    const r = findRowIndex(bills, 'bill_id', data.bill_id);
    if (r < 1) return { status: 'error', message: 'ไม่พบบิล' };
    const old = rowToObject(bills.headers, bills.values[r]);
    const next = Object.assign({}, old);
    const changes = [];
    const prev = toNum(old.prev_meter) || 0;

    if (data.curr_meter !== undefined && String(data.curr_meter) !== '') {
      const curr = toNum(data.curr_meter);
      if (!isFinite(curr) || curr < prev) return { status: 'error', message: 'เลขมิเตอร์ครั้งนี้ต้องไม่น้อยกว่าครั้งก่อน (' + prev + ')' };
      if (curr !== toNum(old.curr_meter)) {
        const rate = getRateForCycle(old.billing_month);
        Object.assign(next, computeBillAmounts(prev, curr, rate), { curr_meter: curr });
        changes.push('มิเตอร์ ' + old.curr_meter + '→' + curr + ', ยอด ' + old.total_amount + '→' + next.total_amount);
      }
    }
    if (data.status && data.status !== old.status) {
      if ([BILL_STATUS.UNPAID, BILL_STATUS.PENDING, BILL_STATUS.PAID].indexOf(data.status) < 0) return { status: 'error', message: 'สถานะบิลไม่ถูกต้อง' };
      next.status = data.status;
      if (data.status === BILL_STATUS.UNPAID) Object.assign(next, { paid_date: '', payment_method: '', verified_by: '', collected_by: '', slip_ref: '', slip_url: '', transfer_at: '', transfer_amount: '' });
      if (data.status === BILL_STATUS.PAID) {
        const method = data.payment_method === PAY_METHOD.TRANSFER ? PAY_METHOD.TRANSFER : PAY_METHOD.CASH;
        Object.assign(next, { payment_method: method, paid_date: old.paid_date || nowText(), verified_by: actorName(user),
          collected_by: method === PAY_METHOD.CASH ? (old.collected_by || actorName(user)) : 'โอนเข้าบัญชีหมู่บ้าน' });
      }
      changes.push('สถานะ ' + old.status + '→' + next.status);
    }
    if (!changes.length) return { status: 'error', message: 'ไม่มีข้อมูลที่เปลี่ยนแปลง' };
    next.updated_by = actorName(user); next.updated_at = nowText();
    writeBillRow(bills.sheet, bills.headers, r, next, bills.values[r]);

    // ถ้าเลขมิเตอร์ของบ้านยังเท่ากับเลขเดิมของบิลนี้ (เป็นบิลล่าสุด) ให้ปรับตาม
    const uRow = findRowIndex(users, 'user_id', old.user_id), mIdx = users.headers.indexOf('last_meter');
    if (uRow > 0 && mIdx >= 0 && toNum(users.values[uRow][mIdx]) === toNum(old.curr_meter) && next.curr_meter !== old.curr_meter) {
      users.sheet.getRange(uRow + 1, mIdx + 1).setNumberFormat('@').setValue(String(next.curr_meter));
    }
    appendAuditRow(user, 'แก้ไขใบแจ้งหนี้ (Admin)', 'บิล ' + old.bill_id + ' บ้าน ' + old.house_no + ': ' + changes.join('; ') + ' | เหตุผล: ' + reason);
    return { status: 'success', bill: next };
  });
}

/* ลบบิล: ถ้าเป็นบิลล่าสุดของบ้านนั้น ให้ย้อนเลขมิเตอร์กลับ — เก็บสำเนาไว้ในถังกู้คืน (DeletedRecords) */
function deleteBillRecord(user, billId) {
  return withWriteLock(() => {
    const bills = readTable('Bills'), users = readTable('Users');
    const r = findRowIndex(bills, 'bill_id', billId);
    if (r < 0) return { status: 'error', message: 'ไม่พบรายการที่ต้องการลบ' };
    const rec = rowToObject(bills.headers, bills.values[r]);
    const uRow = findRowIndex(users, 'user_id', rec.user_id), mIdx = users.headers.indexOf('last_meter');
    let rolledBack = false;
    if (uRow > 0 && mIdx >= 0 && toNum(users.values[uRow][mIdx]) === toNum(rec.curr_meter)) {
      users.sheet.getRange(uRow + 1, mIdx + 1).setNumberFormat('@').setValue(String(toNum(rec.prev_meter) || 0));
      rolledBack = true;
    }
    recycleRecord(user, 'Bills', 'bill_id', rec);
    bills.sheet.deleteRow(r + 1);
    appendAuditRow(user, 'ลบใบแจ้งหนี้', 'บิล ' + rec.bill_id + ' บ้าน ' + rec.house_no + ' รอบ ' + rec.billing_month + ' ยอด ' + rec.total_amount + ' สถานะ ' + rec.status + (rolledBack ? ' (ย้อนเลขมิเตอร์)' : ''));
    return { status: 'success', meter_rolled_back: rolledBack, last_meter: rolledBack ? (toNum(rec.prev_meter) || 0) : null };
  });
}

/* ---------- ลูกบ้านแจ้งโอนเงิน ---------- */
/* วัน-เวลาที่โอนตามสลิป (เวลาไทย) รับรูปแบบ "YYYY-MM-DD HH:mm" หรือ "YYYY-MM-DDTHH:mm"
   ไม่บังคับ (แอปรุ่นเก่าไม่ส่งมา) แต่ถ้าส่งมาต้องเป็นวันที่จริง ไม่อยู่ในอนาคต และไม่เก่าเกิน 400 วัน */
function cleanTransferAt(value) {
  const s = String(value || '').trim();
  if (!s) return { value: '' };
  const m = /^(\d{4})-(\d{2})-(\d{2})[ T](\d{2}):(\d{2})$/.exec(s);
  if (!m) return { error: 'รูปแบบวันที่/เวลาโอนไม่ถูกต้อง' };
  const y = Number(m[1]), mo = Number(m[2]), d = Number(m[3]), h = Number(m[4]), mi = Number(m[5]);
  const day = new Date(Date.UTC(y, mo - 1, d));
  if (day.getUTCFullYear() !== y || day.getUTCMonth() !== mo - 1 || day.getUTCDate() !== d || h > 23 || mi > 59) return { error: 'วันที่/เวลาโอนไม่ถูกต้อง' };
  const at = Date.UTC(y, mo - 1, d, h - 7, mi);                     // เวลาไทย UTC+7
  if (at > Date.now() + 10 * 60000) return { error: 'วันที่/เวลาโอนอยู่ในอนาคต กรุณาตรวจสอบ' };
  if (Date.now() - at > 400 * 86400000) return { error: 'วันที่โอนเก่าเกินไป กรุณาตรวจสอบ' };
  return { value: m[1] + '-' + m[2] + '-' + m[3] + ' ' + m[4] + ':' + m[5] };
}

/* จำนวนเงินที่ลูกบ้านกรอกว่าโอนจริง (ไม่บังคับสำหรับแอปรุ่นเก่า) — ให้เหรัญญิกเทียบกับยอดบิล */
function cleanTransferAmount(value) {
  const s = String(value === undefined || value === null ? '' : value).replace(/,/g, '').trim();
  if (!s) return { value: '' };
  if (!/^\d{1,7}(\.\d{1,2})?$/.test(s)) return { error: 'จำนวนเงินที่โอนไม่ถูกต้อง' };
  const n = Number(s);
  if (!(n > 0) || n > 1000000) return { error: 'จำนวนเงินที่โอนไม่ถูกต้อง' };
  return { value: Math.round(n * 100) / 100 };
}

function updateBillPayment(user, id, method, slipRef, attachmentId, transferAt, transferAmount) {
  if (!publicSettings().transfer_enabled) return { status: 'error', code: 'TRANSFER_DISABLED', message: 'ขณะนี้ปิดรับชำระด้วยการโอน กรุณาชำระเงินสดกับผู้เก็บเงิน' };
  const ref = cleanText(slipRef, 120);
  if (!ref && !attachmentId) return { status: 'error', message: 'กรุณากรอกเลขอ้างอิงหรือแนบสลิป' };
  const when = cleanTransferAt(transferAt);
  if (when.error) return { status: 'error', message: when.error };
  const amount = cleanTransferAmount(transferAmount);
  if (amount.error) return { status: 'error', message: amount.error };
  return withWriteLock(() => {
    ensureColumns(SS.getSheetByName('Bills'), ['transfer_at', 'transfer_amount']);     // ชีตเดิมที่ยังไม่มีคอลัมน์นี้
    const bills = readTable('Bills');
    const r = findRowIndex(bills, 'bill_id', id);
    if (r < 1) return { status: 'error', message: 'ไม่พบบิล' };
    const old = rowToObject(bills.headers, bills.values[r]);
    if (String(old.house_no) !== String(user.house_no)) return { status: 'error', message: 'ไม่มีสิทธิ์แจ้งชำระบิลของบ้านอื่น' };
    if (old.status === BILL_STATUS.PAID) return { status: 'error', message: 'บิลนี้ชำระเงินเรียบร้อยแล้ว' };
    let slipUrl = old.slip_url || '';
    if (attachmentId) {
      const att = findAttachment(attachmentId);
      if (!att || att.ref_type !== 'bill' || String(att.ref_id) !== String(id)) return { status: 'error', message: 'ไฟล์สลิปไม่ถูกต้อง' };
      slipUrl = 'ATT:' + att.attachment_id;
    }
    const next = Object.assign({}, old, { status: BILL_STATUS.PENDING, slip_ref: ref, slip_url: slipUrl, paid_date: nowText(), transfer_at: when.value, transfer_amount: amount.value,
      payment_method: PAY_METHOD.TRANSFER, collected_by: 'โอนเข้าบัญชีหมู่บ้าน', verified_by: '' });
    if (old.reject_reason !== undefined) next.reject_reason = '';
    writeBillRow(bills.sheet, bills.headers, r, next, bills.values[r]);
    appendAuditRow(user, 'แจ้งโอนเงินชำระค่าน้ำ', 'บิล ' + id + ' บ้าน ' + old.house_no + ' ยอด ' + old.total_amount + ' อ้างอิง ' + (ref || '-') + (when.value ? ' โอนเมื่อ ' + when.value : '') + (amount.value !== '' ? ' จำนวน ' + amount.value : '') + (attachmentId ? ' (แนบสลิป)' : ''));
    return { status: 'success', bill: next };
  });
}

/* ---------- รับเงินสด / อนุมัติหรือปฏิเสธสลิป ----------
   - ผู้เก็บเงิน (และผู้ออกบิล ถ้า Admin เปิดสิทธิ์): รับได้เฉพาะเงินสด จากบิลที่ "รอชำระเงิน"
   - เหรัญญิก/Admin: รับเงินสด, อนุมัติสลิป (ต้องอยู่สถานะ "รอตรวจสอบ"), ปฏิเสธสลิป (กลับเป็น "รอชำระเงิน")
   - กดซ้ำบิลที่ชำระแล้วไม่ทำซ้ำ (idempotent) */
function approveBillStatus(user, id, status, method, reason) {
  const valid = [BILL_STATUS.UNPAID, BILL_STATUS.PAID];
  if (valid.indexOf(status) < 0) return { status: 'error', message: 'สถานะบิลไม่ถูกต้อง' };
  if (status === BILL_STATUS.PAID && [PAY_METHOD.CASH, PAY_METHOD.TRANSFER].indexOf(method) < 0) return { status: 'error', message: 'ช่องทางชำระไม่ถูกต้อง' };
  const role = canonicalRole(user.role);
  const cashOnly = role === 'collector' || role === 'staff';
  if (role === 'staff' && !publicSettings().biller_can_collect) return { status: 'error', message: 'ผู้ออกบิลไม่มีสิทธิ์รับเงิน (ผู้ดูแลระบบปิดสิทธิ์นี้ไว้)' };
  if (cashOnly && (status !== BILL_STATUS.PAID || method !== PAY_METHOD.CASH)) return { status: 'error', message: 'บัญชีนี้รับชำระได้เฉพาะเงินสด การตรวจสลิปโอนเป็นหน้าที่ของเหรัญญิก' };

  // ปฏิเสธสลิปต้องมีเหตุผล (ลูกบ้านเห็นเหตุผลนี้ และบันทึกใน Audit Log)
  const rejectReason = status === BILL_STATUS.UNPAID ? cleanText(reason, 200) : '';
  if (status === BILL_STATUS.UNPAID && rejectReason.length < 3) return { status: 'error', message: 'กรุณาระบุเหตุผลที่ปฏิเสธสลิป (ลูกบ้านจะเห็นเหตุผลนี้)' };

  return withWriteLock(() => {
    if (status === BILL_STATUS.UNPAID) ensureColumns(SS.getSheetByName('Bills'), ['reject_reason']);   // ชีตเดิมที่ยังไม่มีคอลัมน์นี้
    const bills = readTable('Bills');
    const r = findRowIndex(bills, 'bill_id', id);
    if (r < 1) return { status: 'error', message: 'ไม่พบบิล' };
    const old = rowToObject(bills.headers, bills.values[r]);
    const current = old.status, actor = actorName(user);
    if (current === BILL_STATUS.PAID && status === BILL_STATUS.PAID) return { status: 'success', already_paid: true, bill: old };
    let next, logAction;

    if (status === BILL_STATUS.PAID && method === PAY_METHOD.CASH) {
      if (current === BILL_STATUS.PENDING && cashOnly) return { status: 'error', code: 'STATE_CHANGED', message: 'บิลนี้ลูกบ้านแจ้งโอนไว้แล้ว รอเหรัญญิกตรวจสลิป' };
      if (current !== BILL_STATUS.UNPAID && current !== BILL_STATUS.PENDING) return { status: 'error', code: 'STATE_CHANGED', message: 'สถานะบิลเปลี่ยนไปแล้ว กรุณารีเฟรช' };
      next = Object.assign({}, old, { status: BILL_STATUS.PAID, payment_method: PAY_METHOD.CASH, paid_date: nowText(), collected_by: actor,
        verified_by: role === 'treasurer' ? actor : '', slip_ref: current === BILL_STATUS.PENDING ? '' : old.slip_ref, transfer_at: current === BILL_STATUS.PENDING ? '' : old.transfer_at, transfer_amount: current === BILL_STATUS.PENDING ? '' : old.transfer_amount });
      logAction = 'รับชำระค่าน้ำด้วยเงินสด';
    } else if (status === BILL_STATUS.PAID) {
      if (current !== BILL_STATUS.PENDING) return { status: 'error', code: 'STATE_CHANGED', message: 'บิลนี้ไม่ได้อยู่ในสถานะรอตรวจสอบแล้ว กรุณารีเฟรช' };
      next = Object.assign({}, old, { status: BILL_STATUS.PAID, payment_method: PAY_METHOD.TRANSFER, verified_by: actor, paid_date: old.paid_date || nowText() });
      logAction = 'อนุมัติสลิปโอนเงิน';
    } else {
      if (current !== BILL_STATUS.PENDING) return { status: 'error', code: 'STATE_CHANGED', message: 'ปฏิเสธได้เฉพาะบิลที่รอตรวจสอบ กรุณารีเฟรช' };
      next = Object.assign({}, old, { status: BILL_STATUS.UNPAID, verified_by: '', paid_date: '', payment_method: '', collected_by: '', transfer_at: '', transfer_amount: '', reject_reason: rejectReason });
      logAction = 'ปฏิเสธสลิปโอนเงิน';
    }
    if (status === BILL_STATUS.PAID && old.reject_reason !== undefined) next.reject_reason = '';
    writeBillRow(bills.sheet, bills.headers, r, next, bills.values[r]);
    appendAuditRow(user, logAction, 'บิล ' + id + ' บ้าน ' + old.house_no + ' รอบ ' + old.billing_month + ' ยอด ' + old.total_amount + ' บาท' + (rejectReason ? ' | เหตุผล: ' + rejectReason : ''));
    return { status: 'success', bill: next };
  });
}

function getBillSlip(user, billId) {
  const bill = sheetToJSON('Bills').find(b => String(b.bill_id) === String(billId));
  if (!bill) return { status: 'error', message: 'ไม่พบบิล' };
  if (canonicalRole(user.role) === 'resident' && String(bill.house_no) !== String(user.house_no)) return { status: 'error', message: 'ไม่มีสิทธิ์ดูสลิปของบ้านอื่น' };
  return { status: 'success', slip_url: bill.slip_url || '' };
}
