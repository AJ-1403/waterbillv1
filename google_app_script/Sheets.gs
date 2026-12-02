/**
 * Sheets.gs — ตัวช่วยอ่าน/เขียน Google Sheets (ใช้ร่วมกันทุกไฟล์)
 */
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
function optionalSheetToJSON(name) {
  return SS.getSheetByName(name) ? sheetToJSON(name) : [];
}
function getHeaders(sheet) {
  if (!sheet || sheet.getLastColumn() < 1) throw new Error('ไม่พบหัวคอลัมน์');
  return sheet.getRange(1, 1, 1, sheet.getLastColumn()).getDisplayValues()[0].map(v => String(v).trim());
}

/* ชีตตั้งค่าที่เล็กและเปลี่ยนไม่บ่อย (Village/Bank/Rates): แคช 5 นาที ลดการอ่านชีตทุกครั้งที่โหลดข้อมูล */
function getConfigRow(name) {
  const cache = CacheService.getScriptCache(), key = 'water_cfg_' + name;
  const hit = cache.get(key);
  if (hit) { try { return JSON.parse(hit); } catch (e) { /* อ่านใหม่ */ } }
  const row = optionalSheetToJSON(name)[0] || {};
  cache.put(key, JSON.stringify(row), CONFIG_CACHE_SECONDS);
  return row;
}
function invalidateConfigCache(name) { CacheService.getScriptCache().remove('water_cfg_' + name); }

/* ทุกการเขียนข้อมูลผ่านจุดนี้: ล็อกทั้งสคริปต์ (กันสองเครื่องเขียนชนกัน) และเพิ่มเลขเวอร์ชันข้อมูล
   หน้าเว็บตรวจเลขเวอร์ชันทุกไม่กี่วินาที (getSyncState) เมื่อเปลี่ยนจะโหลดข้อมูลใหม่ทันที → อัปเดตแบบเรียลไทม์
   ห้ามเรียก withWriteLock ซ้อนกัน (ฟังก์ชันภายในให้ใช้ตัวช่วยที่ไม่ล็อก) */
function withWriteLock(callback) {
  const lock = LockService.getScriptLock();
  if (!lock.tryLock(15000)) return { status: 'error', message: 'มีรายการอื่นกำลังบันทึก กรุณาลองใหม่' };
  try {
    const result = callback();
    // ส่งเลขเวอร์ชันใหม่กลับไปด้วย → หน้าเว็บรู้ว่าข้อมูลชุดไหน "รวมรายการที่เพิ่งบันทึกแล้ว"
    if (result && result.status === 'success') { SpreadsheetApp.flush(); result.data_version = bumpDataVersion(); }
    return result;
  } finally { lock.releaseLock(); }
}

/* ---- เวอร์ชันข้อมูล (ใช้ซิงก์แบบเรียลไทม์) ---- */
function getDataVersion() {
  const cache = CacheService.getScriptCache();
  let v = cache.get('water_data_version');
  if (!v) {
    // แคชหาย (หมดอายุ/ถูกล้าง) → ใช้ค่าที่เก็บถาวรใน Script Properties
    v = PropertiesService.getScriptProperties().getProperty('DATA_VERSION') || String(new Date().getTime());
    cache.put('water_data_version', v, SESSION_TTL_SECONDS);
  }
  return v;
}
/* เลขเวอร์ชันเพิ่มขึ้นเสมอ (เรียกภายใน withWriteLock เท่านั้น จึงไม่ชนกัน)
   รูปแบบ "<เลข ms>-<สุ่ม>" เทียบลำดับได้ด้วยเลขหน้า; ใช้ max(เวลาปัจจุบัน, เดิม+1) กันนาฬิกาเซิร์ฟเวอร์ถอยหลัง */
function bumpDataVersion() {
  const prev = parseInt(String(getDataVersion()).split('-')[0], 10) || 0;
  const v = String(Math.max(new Date().getTime(), prev + 1)) + '-' + Math.floor(Math.random() * 1e6);
  CacheService.getScriptCache().put('water_data_version', v, SESSION_TTL_SECONDS);
  PropertiesService.getScriptProperties().setProperty('DATA_VERSION', v);
  return v;
}

/* ---- ตัวช่วยตรวจ/แปลงข้อมูล ---- */
/* ตัวเลขจากชีต: รองรับ "1,234.50" (getDisplayValues ใส่ตัวคั่นหลักพัน) */
function toNum(value) {
  const n = Number(String(value === undefined || value === null ? '' : value).replace(/,/g, '').trim());
  return isFinite(n) ? n : NaN;
}
function round2(n) { return Math.round((Number(n) + Number.EPSILON) * 100) / 100; }
/* ข้อความที่จะเขียนลงชีต: ตัดอักขระควบคุม และกันสูตร (=, +, -, @) ไม่ให้ Sheets ตีความเป็นสูตร (CSV/Formula injection) */
function cleanText(value, maxLen) {
  let s = String(value === undefined || value === null ? '' : value).replace(/[\u0000-\u001F\u007F]/g, ' ').trim();
  if (/^[=+\-@]/.test(s)) s = "'" + s;
  return s.slice(0, maxLen || 200);
}
function nowText() { return Utilities.formatDate(new Date(), 'Asia/Bangkok', 'dd/MM/yyyy HH:mm:ss'); }
function actorName(user) { return String((user && (user.full_name || user.username)) || 'ระบบ'); }

/* บันทึก Audit Log ฝั่งเซิร์ฟเวอร์ (เรียกได้ทั้งในและนอก lock — appendRow เป็น atomic) */
function appendAuditRow(user, actionName, detail, status) {
  const sheet = SS.getSheetByName('AuditLogs');
  if (!sheet) return;
  sheet.appendRow(['LOG-' + Utilities.getUuid(), nowText(), cleanText(actorName(user), 100),
    cleanText(actionName, 120), cleanText(detail, 1500), cleanText(status || 'สำเร็จ', 40)]);
}

/* อ่านชีตเป็น { sheet, headers, values } สำหรับงานเขียนภายใน lock */
function readTable(name) {
  const sheet = SS.getSheetByName(name);
  if (!sheet) throw new Error('ไม่พบชีต ' + name);
  const values = sheet.getDataRange().getDisplayValues();
  const headers = (values[0] || []).map(v => String(v).trim());
  return { sheet, headers, values };
}
function rowToObject(headers, row) { const o = {}; headers.forEach((h, i) => { if (h) o[h] = row[i]; }); return o; }
function findRowIndex(table, key, id) {
  const idx = table.headers.indexOf(key);
  if (idx < 0) return -1;
  for (let r = 1; r < table.values.length; r++) if (String(table.values[r][idx]) === String(id)) return r;
  return -1;
}

/* เพิ่มคอลัมน์ที่ยังไม่มีต่อท้ายหัวตาราง (ไม่ทับข้อมูลเดิม) คืนค่า headers ล่าสุด */
function ensureColumns(sheet, names) {
  const headers = sheet.getLastColumn() > 0 ? getHeaders(sheet) : [];
  names.forEach(name => {
    if (headers.indexOf(name) < 0) { sheet.getRange(1, headers.length + 1).setValue(name); headers.push(name); }
  });
  return headers;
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
      sheet.getRange(rowIndex + 1, 1, 1, headers.length).setValues([headers.map((h, i) => obj[h] !== undefined ? obj[h] : old[i])]);
    }
    if (sheetName === 'Users') bumpUsersVersion();
    return { status: 'success', id: obj[idField] };
  });
}

function updateSingleRow(name, obj) {
  return withWriteLock(() => {
    const sheet = SS.getSheetByName(name), headers = getHeaders(sheet);
    const old = sheet.getLastRow() >= 2 ? sheet.getRange(2, 1, 1, headers.length).getDisplayValues()[0] : [];
    // คงค่าเดิมของคอลัมน์ที่ไม่ได้ส่งมา (เช่น theme_color) ไม่ให้ถูกล้างตอนบันทึกข้อมูลหมู่บ้าน
    const row = headers.map((h, i) => obj && obj[h] !== undefined ? obj[h] : (old[i] !== undefined ? old[i] : ''));
    if (sheet.getLastRow() < 2) sheet.appendRow(row); else sheet.getRange(2, 1, 1, headers.length).setValues([row]);
    invalidateConfigCache(name);
    return { status: 'success' };
  });
}

function deleteRow(name, key, id) {
  return withWriteLock(() => {
    const sheet = SS.getSheetByName(name), values = sheet.getDataRange().getDisplayValues(), headers = getHeaders(sheet), idx = headers.indexOf(key);
    for (let r = values.length - 1; r >= 1; r--) {
      if (String(values[r][idx]) === String(id)) {
        sheet.deleteRow(r + 1);
        if (name === 'Users') bumpUsersVersion();
        return { status: 'success' };
      }
    }
    return { status: 'error', message: 'ไม่พบรายการที่ต้องการลบ' };
  });
}

/* คอลัมน์ที่ต้องเก็บเป็นข้อความ (กัน Sheets แปลง "12/2569" หรือ "99/1" เป็นวันที่ และกันเลข 0 นำหน้าหาย) */
const TEXT_COLUMNS = ['bill_id', 'billing_month', 'house_no', 'user_id', 'username', 'full_name', 'phone', 'meter_no', 'last_meter',
  'paid_date', 'transfer_at', 'created_at', 'updated_at', 'slip_ref', 'slip_url', 'date', 'effective_cycle', 'position', 'remittance_id',
  'transaction_id', 'reconciliation_id', 'attachment_id', 'ref_id', 'file_id'];

/* เขียน object ลงแถว rowNo (1-based) ตามหัวคอลัมน์ คอลัมน์ที่ไม่ได้ส่งมาใช้ค่าเดิม (oldRow) */
function setRowObject(sheet, rowNo, headers, obj, oldRow) {
  const row = headers.map((h, i) => {
    if (obj[h] === undefined || obj[h] === null) return oldRow ? oldRow[i] : '';
    return typeof obj[h] === 'number' && TEXT_COLUMNS.indexOf(h) < 0 ? obj[h] : String(obj[h]);
  });
  headers.forEach((h, i) => { if (TEXT_COLUMNS.indexOf(h) >= 0) sheet.getRange(rowNo, i + 1).setNumberFormat('@'); });
  sheet.getRange(rowNo, 1, 1, headers.length).setValues([row]);
}
function appendObjectRow(sheet, headers, obj) { setRowObject(sheet, sheet.getLastRow() + 1, headers, obj, null); }
