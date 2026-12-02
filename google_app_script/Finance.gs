/**
 * Finance.gs — รายการการเงิน (นำส่งเงินสด, รายรับ-รายจ่ายอื่น, กระทบยอด) และ Audit Log
 * - เหรัญญิก/Admin: เพิ่มรายการใหม่
 * - Admin เท่านั้น: แก้ไข/ลบรายการเดิม (ต้องระบุเหตุผล, บันทึกค่าเดิม→ค่าใหม่ใน Audit Log, ลบแล้วกู้คืนได้)
 * - ผู้บันทึก/เวลา กำหนดที่เซิร์ฟเวอร์ ยอด "ควรมี" ตอนกระทบยอดคำนวณที่เซิร์ฟเวอร์
 */
const FINANCE_TYPES = {
  remittance: { sheet: 'Remittances', key: 'remittance_id', prefix: 'REM-', label: 'รับเงินสดนำส่ง',
    headers: ['remittance_id', 'date', 'collector_name', 'amount', 'note', 'status', 'received_by'] },
  transaction: { sheet: 'OtherTransactions', key: 'transaction_id', prefix: 'TRX-', label: 'รายรับ-รายจ่ายอื่น',
    headers: ['transaction_id', 'date', 'type', 'category', 'amount', 'note', 'recorded_by'] },
  reconciliation: { sheet: 'Reconciliations', key: 'reconciliation_id', prefix: 'REC-', label: 'กระทบยอด',
    headers: ['reconciliation_id', 'date', 'system_balance', 'counted_cash', 'bank_balance', 'diff', 'note', 'auditor'] }
};
const FINANCE_EXTRA_COLUMNS = ['attachment_id', 'updated_by', 'updated_at'];

function money(v) { const n = toNum(v); return isFinite(n) ? round2(n) : NaN; }

/* ยอดที่ควรมี (เงินสดในมือเหรัญญิก + ธนาคาร) คำนวณจากข้อมูลจริงในชีต — ตรงกับ computeFinancialMetrics บนหน้าเว็บ */
function computeExpectedBalance() {
  const bills = sheetToJSON('Bills'), users = sheetToJSON('Users');
  const remits = optionalSheetToJSON('Remittances'), trx = optionalSheetToJSON('OtherTransactions');
  const paid = bills.filter(b => b.status === BILL_STATUS.PAID);
  const paidWater = paid.reduce((s, b) => s + (toNum(b.total_amount) || 0), 0);
  const income = trx.filter(t => t.type === 'รายรับ').reduce((s, t) => s + (toNum(t.amount) || 0), 0);
  const expense = trx.filter(t => t.type === 'รายจ่าย').reduce((s, t) => s + (toNum(t.amount) || 0), 0);
  const treasurers = users.filter(u => canonicalRole(u.role) === 'treasurer').map(u => String(u.full_name));
  const collectors = {};
  paid.filter(b => b.payment_method === PAY_METHOD.CASH && b.collected_by && treasurers.indexOf(String(b.collected_by)) < 0)
    .forEach(b => { collectors[b.collected_by] = (collectors[b.collected_by] || 0) + (toNum(b.total_amount) || 0); });
  let outstanding = 0;
  Object.keys(collectors).forEach(name => {
    const remitted = remits.filter(r => String(r.collector_name) === name && r.status === 'รับยอดแล้ว').reduce((s, r) => s + (toNum(r.amount) || 0), 0);
    outstanding += Math.max(0, collectors[name] - remitted);
  });
  return round2(paidWater + income - expense - outstanding);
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
    const staff = sheetToJSON('Users').filter(u => STAFF_ROLES.indexOf(canonicalRole(u.role)) >= 0).map(u => String(u.full_name));
    if (!name || staff.indexOf(name) < 0) return { error: 'ไม่พบเจ้าหน้าที่ผู้นำส่งในระบบ' };
    Object.assign(rec, { collector_name: name, amount, note: cleanText(data.note, 300), status: 'รับยอดแล้ว' });
    if (!old) rec.received_by = actorName(user);
  } else if (type === 'transaction') {
    const amount = money(data.amount);
    if (!(amount > 0)) return { error: 'จำนวนเงินต้องมากกว่า 0' };
    if (['รายรับ', 'รายจ่าย'].indexOf(data.type) < 0) return { error: 'ประเภทรายการไม่ถูกต้อง' };
    const category = cleanText(data.category, 150);
    if (!category) return { error: 'กรุณาระบุรายการ' };
    Object.assign(rec, { type: data.type, category, amount, note: cleanText(data.note, 300) });
    if (!old) rec.recorded_by = actorName(user);
  } else if (type === 'reconciliation') {
    const cash = money(data.counted_cash), bank = money(data.bank_balance);
    if (!(cash >= 0) || !(bank >= 0)) return { error: 'ยอดเงินสด/ธนาคารต้องเป็นตัวเลขตั้งแต่ 0 ขึ้นไป' };
    const system = old ? money(old.system_balance) : computeExpectedBalance();
    Object.assign(rec, { system_balance: system, counted_cash: cash, bank_balance: bank, diff: round2(cash + bank - system), note: cleanText(data.note, 300) });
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
  const built = buildFinanceRecord(recordType, data, user, null);
  if (built.error) return { status: 'error', message: built.error };
  return withWriteLock(() => {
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
  if (type === 'remittance') return (rec.remittance_id || '') + ' จาก ' + rec.collector_name + ' จำนวน ' + rec.amount + ' บาท';
  if (type === 'transaction') return (rec.transaction_id || '') + ' ' + rec.type + ' ' + rec.category + ' จำนวน ' + rec.amount + ' บาท';
  return (rec.reconciliation_id || '') + ' ยอดระบบ ' + rec.system_balance + ' นับได้ ' + rec.counted_cash + ' + ธนาคาร ' + rec.bank_balance + ' ผลต่าง ' + rec.diff;
}

/* Audit log จากหน้าเว็บ (เช่น ล็อกหน้าจอ/ส่งออกรายงาน) — ระบุว่ามาจากหน้าเว็บ */
function appendAuditLog(user, actionName, detail, logStatus) {
  if (!SS.getSheetByName('AuditLogs')) return { status: 'error', message: 'ยังไม่มีชีต AuditLogs กรุณารัน setupAll หลังสำรองข้อมูล' };
  appendAuditRow(user, actionName, detail, logStatus);
  return { status: 'success' };
}
