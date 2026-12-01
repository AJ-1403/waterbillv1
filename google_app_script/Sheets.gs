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

function withWriteLock(callback) {
  const lock = LockService.getScriptLock();
  if (!lock.tryLock(10000)) return { status: 'error', message: 'มีรายการอื่นกำลังบันทึก กรุณาลองใหม่' };
  try { return callback(); } finally { lock.releaseLock(); }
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
