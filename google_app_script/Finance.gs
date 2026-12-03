/**
 * Finance.gs — รายการการเงิน (นำส่งเงินสด, รายรับ-รายจ่ายอื่น, กระทบยอด) และ Audit Log
 * - เหรัญญิก/Admin: เพิ่มรายการใหม่
 * - Admin เท่านั้น: แก้ไข/ลบรายการเดิม (ต้องระบุเหตุผล, บันทึกค่าเดิม→ค่าใหม่ใน Audit Log, ลบแล้วกู้คืนได้)
 * - ผู้บันทึก/เวลา กำหนดที่เซิร์ฟเวอร์ ยอด "ควรมี" ตอนกระทบยอดคำนวณที่เซิร์ฟเวอร์
 * V7.4: แยกเงินกองทุนเป็น ธนาคาร / เงินสดกับเหรัญญิก / อยู่กับผู้เก็บเงิน (computeFundSplit)
 *       รายรับ-รายจ่ายระบุช่องทาง (เงินสด/ธนาคาร) + รายการฝากเงินสดเข้าธนาคาร / ถอนเงินสด
 *       รับเงินนำส่ง: ห้ามเกินยอดที่ผู้เก็บเงินถืออยู่ และถ้ารับไม่ครบต้องระบุเหตุผล
 */
const FINANCE_TYPES = {
  remittance: { sheet: 'Remittances', key: 'remittance_id', prefix: 'REM-', label: 'รับเงินสดนำส่ง',
    headers: ['remittance_id', 'date', 'collector_name', 'amount', 'note', 'status', 'received_by', 'expected_amount'] },
  transaction: { sheet: 'OtherTransactions', key: 'transaction_id', prefix: 'TRX-', label: 'รายรับ-รายจ่ายอื่น',
    headers: ['transaction_id', 'date', 'type', 'category', 'amount', 'note', 'recorded_by', 'channel'] },
  reconciliation: { sheet: 'Reconciliations', key: 'reconciliation_id', prefix: 'REC-', label: 'กระทบยอด',
    headers: ['reconciliation_id', 'date', 'system_balance', 'counted_cash', 'bank_balance', 'diff', 'note', 'auditor', 'system_cash', 'system_bank'] }
};
const FINANCE_EXTRA_COLUMNS = ['attachment_id', 'updated_by', 'updated_at'];
const TXN = { INCOME: 'รายรับ', EXPENSE: 'รายจ่าย', DEPOSIT: 'ฝากธนาคาร', WITHDRAW: 'ถอนเงินสด' };
const TXN_TYPES = [TXN.INCOME, TXN.EXPENSE, TXN.DEPOSIT, TXN.WITHDRAW];
const CHANNEL = { CASH: 'เงินสด', BANK: 'ธนาคาร' };

function money(v) { const n = toNum(v); return isFinite(n) ? round2(n) : NaN; }

/* ช่องทางของรายรับ-รายจ่าย: รายการเก่าที่ไม่ได้ระบุ นับเป็นธนาคาร (ตรงกับหน้าเว็บ txnChannel) */
function txnChannel(t) { return String(t.channel || '') === CHANNEL.CASH ? CHANNEL.CASH : CHANNEL.BANK; }

/* เงินสดที่ผู้เก็บเงินแต่ละคนถืออยู่ = เงินสดค่าน้ำที่รับ − ยอดที่เหรัญญิกรับนำส่งแล้ว
   (เหรัญญิกรับเงินสดเองเข้ากระเป๋าเหรัญญิกโดยตรง ไม่ต้องนำส่ง) excludeRemitId: ไม่นับรายการที่กำลังแก้ไข */
function collectorHoldings(bills, users, remits, excludeRemitId) {
  const treasurers = users.filter(u => canonicalRole(u.role) === 'treasurer').map(u => String(u.full_name));
  const out = {};
  bills.filter(b => b.status === BILL_STATUS.PAID && b.payment_method === PAY_METHOD.CASH && b.collected_by && treasurers.indexOf(String(b.collected_by)) < 0)
    .forEach(b => { const n = String(b.collected_by); out[n] = (out[n] || 0) + (toNum(b.total_amount) || 0); });
  remits.filter(r => r.status === 'รับยอดแล้ว' && String(r.remittance_id) !== String(excludeRemitId || ''))
    .forEach(r => { const n = String(r.collector_name); out[n] = (out[n] || 0) - (toNum(r.amount) || 0); });
  Object.keys(out).forEach(n => { out[n] = round2(out[n]); });
  return { holdings: out, treasurers };
}

/* เงินกองทุนอยู่ที่ไหน — ตรงกับ computeFinancialMetrics บนหน้าเว็บ
   bank = โอนที่อนุมัติแล้ว + รายรับ(ธนาคาร) − รายจ่าย(ธนาคาร) + ฝาก − ถอน
   cash = เงินสดที่เหรัญญิกรับเอง + รับนำส่ง + รายรับ(เงินสด) − รายจ่าย(เงินสด) − ฝาก + ถอน */
function computeFundSplit() {
  const bills = sheetToJSON('Bills'), users = sheetToJSON('Users');
  const remits = optionalSheetToJSON('Remittances'), trx = optionalSheetToJSON('OtherTransactions');
  const h = collectorHoldings(bills, users, remits, '');
  let bank = 0, cash = 0;
  bills.filter(b => b.status === BILL_STATUS.PAID).forEach(b => {
    const amt = toNum(b.total_amount) || 0;
    if (b.payment_method === PAY_METHOD.CASH) { if (h.treasurers.indexOf(String(b.collected_by)) >= 0) cash += amt; }
    else bank += amt;
  });
  remits.filter(r => r.status === 'รับยอดแล้ว').forEach(r => { cash += toNum(r.amount) || 0; });
  trx.forEach(t => {
    const amt = toNum(t.amount) || 0;
    if (t.type === TXN.INCOME) { if (txnChannel(t) === CHANNEL.CASH) cash += amt; else bank += amt; }
    else if (t.type === TXN.EXPENSE) { if (txnChannel(t) === CHANNEL.CASH) cash -= amt; else bank -= amt; }
    else if (t.type === TXN.DEPOSIT) { cash -= amt; bank += amt; }
    else if (t.type === TXN.WITHDRAW) { cash += amt; bank -= amt; }
  });
  const collectors = Object.keys(h.holdings).reduce((s, n) => s + Math.max(0, h.holdings[n]), 0);
  return { bank: round2(bank), cash: round2(cash), collectors: round2(collectors) };
}

/* ยอดที่ควรมี (เงินสดในมือเหรัญญิก + ธนาคาร) */
function computeExpectedBalance() {
  const s = computeFundSplit();
  return round2(s.bank + s.cash);
}

function ensureFinanceSheet(cfg) {
  let sheet = SS.getSheetByName(cfg.sheet);
  if (!sheet) { sheet = SS.insertSheet(cfg.sheet); sheet.getRange(1, 1, 1, cfg.headers.length).setValues([cfg.headers]); }
  ensureColumns(sheet, cfg.headers.concat(FINANCE_EXTRA_COLUMNS));
  return sheet;
}

/* ตรวจและทำความสะอาดข้อมูลตามประเภท คืน { rec } หรือ { error } */
function buildFinanceRecord(type, data, user, old) {
  const rec = {};
  if (type === 'remittance') {
    const amount = money(data.amount);
    if (!(amount > 0)) return { error: 'จำนวนเงินต้องมากกว่า 0' };
    const name = cleanText(data.collector_name, 100);
    const users = sheetToJSON('Users');
    const staff = users.filter(u => STAFF_ROLES.indexOf(canonicalRole(u.role)) >= 0).map(u => String(u.full_name));
    if (!name || staff.indexOf(name) < 0) return { error: 'ไม่พบเจ้าหน้าที่ผู้นำส่งในระบบ' };
    // ยอดที่ผู้เก็บเงินถืออยู่ (ไม่นับรายการที่กำลังแก้ไข) — รับเกินไม่ได้ รับขาดต้องมีเหตุผล
    const holding = Math.max(0, collectorHoldings(sheetToJSON('Bills'), users, optionalSheetToJSON('Remittances'), old ? old.remittance_id : '').holdings[name] || 0);
    if (amount > holding + 0.009) return { error: 'ยอดที่รับ (' + amount + ') มากกว่าเงินสดที่ ' + name + ' ถืออยู่ (' + holding + ' บาท) กรุณาตรวจสอบอีกครั้ง' };
    const note = cleanText(data.note, 300);
    if (!old && amount < holding - 0.009 && note.length < 3) return { error: 'รับเงินไม่ครบยอด ' + holding + ' บาท กรุณาระบุเหตุผล' };
    Object.assign(rec, { collector_name: name, amount, note, status: 'รับยอดแล้ว' });
    if (!old) { rec.received_by = actorName(user); rec.expected_amount = round2(holding); }
  } else if (type === 'transaction') {
    const amount = money(data.amount);
    if (!(amount > 0)) return { error: 'จำนวนเงินต้องมากกว่า 0' };
    if (TXN_TYPES.indexOf(data.type) < 0) return { error: 'ประเภทรายการไม่ถูกต้อง' };
    const transfer = data.type === TXN.DEPOSIT || data.type === TXN.WITHDRAW;
    const category = cleanText(data.category, 150) || (transfer ? data.type : '');
    if (!category) return { error: 'กรุณาระบุรายการ' };
    let channel = '';
    if (!transfer) {
      channel = String(data.channel || (old ? old.channel : '') || '');
      if ([CHANNEL.CASH, CHANNEL.BANK].indexOf(channel) < 0) return { error: 'กรุณาเลือกช่องทาง (เงินสด หรือ ธนาคาร)' };
    }
    Object.assign(rec, { type: data.type, category, amount, note: cleanText(data.note, 300), channel });
    if (!old) rec.recorded_by = actorName(user);
  } else if (type === 'reconciliation') {
    const cash = money(data.counted_cash), bank = money(data.bank_balance);
    if (!(cash >= 0) || !(bank >= 0)) return { error: 'ยอดเงินสด/ธนาคารต้องเป็นตัวเลขตั้งแต่ 0 ขึ้นไป' };
    // ยอดระบบคำนวณที่เซิร์ฟเวอร์ตอนบันทึก (แก้ไขภายหลังใช้ค่าเดิม) แยกเงินสด/ธนาคารเพื่อหาว่าผลต่างอยู่ที่ไหน
    const split = old ? null : computeFundSplit();
    const system = old ? money(old.system_balance) : round2(split.cash + split.bank);
    Object.assign(rec, { system_balance: system, counted_cash: cash, bank_balance: bank, diff: round2(cash + bank - system), note: cleanText(data.note, 300) });
    if (split) Object.assign(rec, { system_cash: split.cash, system_bank: split.bank });
    if (!old) rec.auditor = actorName(user);
  }
  if (old && data.date !== undefined) {
    const d = cleanText(data.date, 40);
    if (!d) return { error: 'กรุณาระบุวันที่' };
    rec.date = d;
  }
  if (data.attachment_id !== undefined) {
    const attId = String(data.attachment_id || '');
    if (attId && !findAttachment(attId)) return { error: 'ไม่พบไฟล์แนบ' };
    rec.attachment_id = attId;
  }
  return { rec };
}

/* เพิ่มรายการใหม่ (เหรัญญิก/Admin) — ถ้าส่ง id ที่มีอยู่แล้วมา จะไม่เขียนทับ (การแก้ไขต้องใช้ updateFinanceRecord) */
function saveFinanceRecord(user, recordType, data) {
  const cfg = FINANCE_TYPES[String(recordType || '')];
  if (!cfg) return { status: 'error', message: 'ไม่รองรับประเภทรายการนี้' };
  if (!data || typeof data !== 'object') return { status: 'error', message: 'ข้อมูลรายการไม่ถูกต้อง' };
  return withWriteLock(() => {
    // ตรวจข้อมูลภายใน lock: ยอดค้างนำส่ง/ยอดระบบที่ใช้ตรวจ ตรงกับข้อมูล ณ ตอนเขียนจริง (กันสองเครื่องบันทึกพร้อมกัน)
    const built = buildFinanceRecord(recordType, data, user, null);
    if (built.error) return { status: 'error', message: built.error };
    const sheet = ensureFinanceSheet(cfg);
    const table = readTable(cfg.sheet);
    const id = String(data[cfg.key] || (cfg.prefix + new Date().getTime() + '-' + Math.floor(Math.random() * 1000)));
    if (!/^[A-Z]{3}-[A-Za-z0-9-]{1,60}$/.test(id)) return { status: 'error', message: 'รหัสรายการไม่ถูกต้อง' };
    if (findRowIndex(table, cfg.key, id) > 0) return { status: 'success', id, duplicate: true };   // ส่งซ้ำ (เน็ตหลุดแล้วกดใหม่) ไม่บันทึกซ้ำ
    const rec = Object.assign({ date: nowText() }, built.rec);
    rec[cfg.key] = id;
    appendObjectRow(sheet, table.headers, rec);
    appendAuditRow(user, 'บันทึก' + cfg.label, financeSummary(recordType, rec));
    return { status: 'success', id, record: rec };
  });
}

/* แก้ไขรายการเดิม (Admin เท่านั้น) */
function updateFinanceRecord(user, recordType, id, data) {
  const cfg = FINANCE_TYPES[String(recordType || '')];
  if (!cfg) return { status: 'error', message: 'ไม่รองรับประเภทรายการนี้' };
  const reason = cleanText(data && data.reason, 300);
  if (reason.length < 3) return { status: 'error', message: 'กรุณาระบุเหตุผลในการแก้ไข (บันทึกใน Audit Log)' };
  return withWriteLock(() => {
    ensureFinanceSheet(cfg);
    const table = readTable(cfg.sheet);
    const r = findRowIndex(table, cfg.key, id);
    if (r < 1) return { status: 'error', message: 'ไม่พบรายการที่ต้องการแก้ไข' };
    const old = rowToObject(table.headers, table.values[r]);
    const built = buildFinanceRecord(recordType, data, user, old);
    if (built.error) return { status: 'error', message: built.error };
    const next = Object.assign({}, old, built.rec, { updated_by: actorName(user), updated_at: nowText() });
    const changed = Object.keys(built.rec).filter(k => String(old[k] === undefined ? '' : old[k]).replace(/,/g, '') !== String(built.rec[k]));
    if (!changed.length) return { status: 'error', message: 'ไม่มีข้อมูลที่เปลี่ยนแปลง' };
    setRowObject(table.sheet, r + 1, table.headers, next, table.values[r]);
    appendAuditRow(user, 'แก้ไข' + cfg.label + ' (Admin)', id + ': ' + changed.map(k => k + ' ' + (old[k] || '-') + '→' + built.rec[k]).join(', ') + ' | เหตุผล: ' + reason);
    return { status: 'success', record: next };
  });
}

/* ลบรายการ (Admin เท่านั้น) — เก็บสำเนาไว้ในถังกู้คืน */
function deleteFinanceRecord(user, recordType, id, reason) {
  const cfg = FINANCE_TYPES[String(recordType || '')];
  if (!cfg) return { status: 'error', message: 'ไม่รองรับประเภทรายการนี้' };
  const why = cleanText(reason, 300);
  if (why.length < 3) return { status: 'error', message: 'กรุณาระบุเหตุผลในการลบ (บันทึกใน Audit Log)' };
  return withWriteLock(() => {
    const table = readTable(cfg.sheet);
    const r = findRowIndex(table, cfg.key, id);
    if (r < 1) return { status: 'error', message: 'ไม่พบรายการที่ต้องการลบ' };
    const rec = rowToObject(table.headers, table.values[r]);
    recycleRecord(user, cfg.sheet, cfg.key, rec);
    table.sheet.deleteRow(r + 1);
    appendAuditRow(user, 'ลบ' + cfg.label + ' (Admin)', financeSummary(recordType, rec) + ' | เหตุผล: ' + why);
    return { status: 'success' };
  });
}

function financeSummary(type, rec) {
  if (type === 'remittance') return (rec.remittance_id || '') + ' จาก ' + rec.collector_name + ' จำนวน ' + rec.amount + ' บาท' + (rec.expected_amount !== undefined && rec.expected_amount !== '' && money(rec.expected_amount) !== money(rec.amount) ? ' (ยอดค้าง ' + rec.expected_amount + ')' : '') + (rec.note ? ' หมายเหตุ: ' + rec.note : '');
  if (type === 'transaction') return (rec.transaction_id || '') + ' ' + rec.type + ' ' + rec.category + ' จำนวน ' + rec.amount + ' บาท' + (rec.channel ? ' (' + rec.channel + ')' : '');
  return (rec.reconciliation_id || '') + ' ยอดระบบ ' + rec.system_balance + ' นับได้ ' + rec.counted_cash + ' + ธนาคาร ' + rec.bank_balance + ' ผลต่าง ' + rec.diff;
}

/* Audit log จากหน้าเว็บ (เช่น ล็อกหน้าจอ/ส่งออกรายงาน) — ระบุว่ามาจากหน้าเว็บ */
function appendAuditLog(user, actionName, detail, logStatus) {
  if (!SS.getSheetByName('AuditLogs')) return { status: 'error', message: 'ยังไม่มีชีต AuditLogs กรุณารัน setupAll หลังสำรองข้อมูล' };
  appendAuditRow(user, actionName, detail, logStatus);
  return { status: 'success' };
}
