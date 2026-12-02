/**
 * Backup.gs — กู้คืนข้อมูล 2 ระดับ
 *  1) ถังกู้คืน (DeletedRecords): ทุกครั้งที่ลบบิล/บัญชี/รายการการเงิน/อัตราค่าน้ำ จะเก็บสำเนาไว้ กดกู้คืนทีละรายการได้
 *  2) สำรองทั้งระบบ (Backups): คัดลอกสเปรดชีตทั้งไฟล์ไว้ใน Google Drive (กดเอง หรืออัตโนมัติรายวัน)
 *     กู้คืนทั้งระบบจากชุดสำรองได้ โดยระบบสำรองสถานะปัจจุบันก่อนกู้คืนทุกครั้ง (ย้อนกลับได้)
 */
const DELETED_HEADERS = ['deleted_id', 'deleted_at', 'deleted_by', 'sheet_name', 'record_key', 'record_id', 'summary', 'record_json', 'restored_at', 'restored_by'];
const BACKUP_HEADERS = ['file_id', 'name', 'kind', 'created_at', 'created_by', 'status'];

/* เก็บสำเนาแถวที่ถูกลบ (เรียกภายใน lock) */
function recycleRecord(user, sheetName, key, rec) {
  let sheet = SS.getSheetByName('DeletedRecords');
  if (!sheet) { sheet = SS.insertSheet('DeletedRecords'); sheet.getRange(1, 1, 1, DELETED_HEADERS.length).setValues([DELETED_HEADERS]); }
  const copy = Object.assign({}, rec);
  if (String(copy.slip_url || '').indexOf('data:') === 0) copy.slip_url = '';   // รูปฝังแบบเก่ายาวเกินเซลล์
  if (copy.password) copy.password = String(copy.password);                    // เก็บ hash เดิมเพื่อให้กู้คืนแล้วล็อกอินได้
  let json = JSON.stringify(copy);
  if (json.length > 45000) json = json.slice(0, 45000);
  const summary = sheetName === 'Bills' ? 'บิล ' + rec.bill_id + ' บ้าน ' + rec.house_no + ' รอบ ' + rec.billing_month + ' ยอด ' + rec.total_amount
    : sheetName === 'Users' ? 'บัญชี ' + rec.username + ' (' + rec.full_name + ')'
    : sheetName + ' ' + rec[key];
  appendObjectRow(sheet, getHeaders(sheet), { deleted_id: 'DEL-' + Utilities.getUuid().slice(0, 13), deleted_at: nowText(), deleted_by: actorName(user),
    sheet_name: sheetName, record_key: key, record_id: String(rec[key] || ''), summary: cleanText(summary, 300), record_json: json, restored_at: '', restored_by: '' });
}

/* รายการในถังกู้คืนและชุดสำรอง (Admin) */
function listRecovery() {
  const deleted = optionalSheetToJSON('DeletedRecords').map(d => ({ deleted_id: d.deleted_id, deleted_at: d.deleted_at, deleted_by: d.deleted_by,
    sheet_name: d.sheet_name, record_id: d.record_id, summary: d.summary, restored_at: d.restored_at, restored_by: d.restored_by })).reverse().slice(0, 300);
  const backups = optionalSheetToJSON('Backups').filter(b => b.status !== 'deleted').reverse();
  return { status: 'success', deleted, backups };
}

function restoreDeletedRecord(user, deletedId) {
  return withWriteLock(() => {
    const table = readTable('DeletedRecords');
    const r = findRowIndex(table, 'deleted_id', deletedId);
    if (r < 1) return { status: 'error', message: 'ไม่พบรายการในถังกู้คืน' };
    const d = rowToObject(table.headers, table.values[r]);
    if (d.restored_at) return { status: 'error', message: 'รายการนี้ถูกกู้คืนไปแล้ว' };
    let rec;
    try { rec = JSON.parse(d.record_json); } catch (e) { return { status: 'error', message: 'ข้อมูลสำรองของรายการนี้เสียหาย' }; }
    const target = readTable(d.sheet_name);
    if (findRowIndex(target, d.record_key, rec[d.record_key]) > 0) return { status: 'error', message: 'มีรายการรหัสเดียวกันอยู่ในระบบแล้ว' };

    if (d.sheet_name === 'Bills') {
      const mi = target.headers.indexOf('billing_month'), hi = target.headers.indexOf('house_no');
      const dup = target.values.find((row, i) => i > 0 && String(row[hi]).trim() === String(rec.house_no).trim() && normalizeBillingMonth(row[mi]) === normalizeBillingMonth(rec.billing_month));
      if (dup) return { status: 'error', message: 'บ้าน ' + rec.house_no + ' มีบิลรอบ ' + rec.billing_month + ' ใหม่แล้ว จึงกู้คืนบิลเดิมไม่ได้ (กันบิลซ้ำ)' };
      const users = readTable('Users'), uRow = findRowIndex(users, 'user_id', rec.user_id), mIdx = users.headers.indexOf('last_meter');
      if (uRow > 0 && mIdx >= 0 && toNum(users.values[uRow][mIdx]) === toNum(rec.prev_meter)) {
        users.sheet.getRange(uRow + 1, mIdx + 1).setNumberFormat('@').setValue(String(toNum(rec.curr_meter)));
      }
    } else if (d.sheet_name === 'Users') {
      if (loginKeyTaken(target, rec.username, rec.user_id) || (rec.house_no && loginKeyTaken(target, rec.house_no, rec.user_id))) return { status: 'error', message: 'Username หรือบ้านเลขที่นี้ถูกใช้โดยบัญชีอื่นแล้ว' };
      bumpUsersVersion();
    } else if (d.sheet_name === 'RateSchedule') {
      const bills = readTable('Bills'), latest = latestBilledCycleNum(bills.values, bills.headers);
      if (latest && cycleNum(rec.effective_cycle) <= latest) return { status: 'error', message: 'มีบิลออกในรอบที่อัตรานี้จะมีผลแล้ว กู้คืนไม่ได้ (กันยอดบิลเปลี่ยนย้อนหลัง)' };
    }
    appendObjectRow(target.sheet, target.headers, rec);
    table.sheet.getRange(r + 1, table.headers.indexOf('restored_at') + 1, 1, 2).setValues([[nowText(), actorName(user)]]);
    appendAuditRow(user, 'กู้คืนรายการที่ถูกลบ', d.summary);
    return { status: 'success' };
  });
}

/* ---------- สำรองทั้งระบบ ---------- */
function getBackupFolder() {
  const props = PropertiesService.getScriptProperties();
  const id = props.getProperty('BACKUP_FOLDER_ID');
  if (id) { try { return DriveApp.getFolderById(id); } catch (e) { /* สร้างใหม่ */ } }
  const folder = DriveApp.createFolder('WaterBill-Backups (ห้ามแชร์สาธารณะ)');
  props.setProperty('BACKUP_FOLDER_ID', folder.getId());
  return folder;
}

/* สร้างชุดสำรอง (ไม่ล็อก — เรียกจากภายใน lock หรือ trigger) */
function createBackupNoLock(user, kind) {
  const stamp = Utilities.formatDate(new Date(), 'Asia/Bangkok', 'yyyy-MM-dd HHmmss');
  const name = 'WaterBill Backup ' + stamp + ' (' + kind + ')';
  const file = DriveApp.getFileById(SS.getId()).makeCopy(name, getBackupFolder());
  let sheet = SS.getSheetByName('Backups');
  if (!sheet) { sheet = SS.insertSheet('Backups'); sheet.getRange(1, 1, 1, BACKUP_HEADERS.length).setValues([BACKUP_HEADERS]); }
  appendObjectRow(sheet, getHeaders(sheet), { file_id: file.getId(), name, kind, created_at: nowText(), created_by: actorName(user), status: 'active' });
  pruneBackups(sheet);
  return { file_id: file.getId(), name };
}
function pruneBackups(sheet) {
  const values = sheet.getDataRange().getDisplayValues(), h = values[0];
  const si = h.indexOf('status'), fi = h.indexOf('file_id'), ki = h.indexOf('kind');
  const active = [];
  for (let r = 1; r < values.length; r++) if (values[r][si] !== 'deleted' && values[r][ki] === 'อัตโนมัติรายวัน') active.push(r);
  while (active.length > BACKUP_KEEP) {
    const r = active.shift();
    try { DriveApp.getFileById(values[r][fi]).setTrashed(true); } catch (e) { /* ignore */ }
    sheet.getRange(r + 1, si + 1).setValue('deleted');
  }
}

function createBackup(user) {
  return withWriteLock(() => {
    const b = createBackupNoLock(user, 'สำรองโดยผู้ดูแลระบบ');
    appendAuditRow(user, 'สำรองข้อมูลทั้งระบบ', b.name);
    return { status: 'success', backup: b };
  });
}

/* กู้คืนทั้งระบบจากชุดสำรอง — ต้องพิมพ์คำว่า "กู้คืน" ยืนยัน และระบบสำรองสถานะปัจจุบันก่อนเสมอ */
function restoreBackup(user, fileId, confirmText) {
  if (String(confirmText || '').trim() !== 'กู้คืน') return { status: 'error', message: 'กรุณาพิมพ์คำว่า "กู้คืน" เพื่อยืนยัน' };
  const known = optionalSheetToJSON('Backups').find(b => String(b.file_id) === String(fileId) && b.status !== 'deleted');
  if (!known) return { status: 'error', message: 'ไม่พบชุดสำรองนี้ในรายการ' };
  return withWriteLock(() => {
    let source;
    try { source = SpreadsheetApp.openById(fileId); } catch (e) { return { status: 'error', message: 'เปิดไฟล์สำรองไม่ได้ (อาจถูกลบออกจาก Drive)' }; }
    const safety = createBackupNoLock(user, 'ก่อนกู้คืน');
    const restored = [];
    CORE_SHEETS.forEach(name => {
      const src = source.getSheetByName(name);
      if (!src) return;
      const range = src.getDataRange();
      const values = range.getValues(), formats = range.getNumberFormats();
      let dst = SS.getSheetByName(name);
      if (!dst) dst = SS.insertSheet(name);
      dst.clearContents();
      if (values.length && values[0].length) {
        const target = dst.getRange(1, 1, values.length, values[0].length);
        target.setNumberFormats(formats);
        target.setValues(values);
      }
      restored.push(name);
    });
    syncSettingsFromSheet();
    ['Village', 'Bank', 'Rates'].forEach(invalidateConfigCache);
    bumpUsersVersion();
    appendAuditRow(user, 'กู้คืนข้อมูลทั้งระบบจากชุดสำรอง', known.name + ' | สำรองสถานะก่อนกู้คืนไว้ที่ ' + safety.name + ' | ชีต: ' + restored.join(', '));
    return { status: 'success', restored, safety_backup: safety };
  });
}

/* Trigger รายวัน (ติดตั้งด้วย installDailyBackupTrigger ใน Setup.gs) */
function dailyBackupJob() {
  const lock = LockService.getScriptLock();
  if (!lock.tryLock(60000)) return;
  try { createBackupNoLock({ full_name: 'ระบบอัตโนมัติ' }, 'อัตโนมัติรายวัน'); } finally { lock.releaseLock(); }
}
