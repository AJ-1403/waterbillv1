/**
 * Settings.gs — สวิตช์เปิด/ปิดระบบ (ชีต Settings: key | value | updated_by | updated_at)
 * ทุกสวิตช์ถูกตรวจที่เซิร์ฟเวอร์เสมอ (ไม่ใช่แค่ซ่อนปุ่มบนหน้าเว็บ)
 */
/* ค่าจริงเก็บใน Script Properties (อ่านเร็ว และอ่านค่าล่าสุดเสมอ ไม่มีปัญหาแคชค้าง)
   ชีต Settings เป็นสำเนาให้คนอ่าน/สำรองข้อมูล */
function getSettings() {
  const props = PropertiesService.getScriptProperties().getProperties();
  const out = Object.assign({}, SETTING_DEFAULTS);
  Object.keys(SETTING_DEFAULTS).forEach(k => { if (props['SETTING_' + k] !== undefined) out[k] = String(props['SETTING_' + k]); });
  return out;
}
/* ใช้หลังกู้คืนชีต Settings: คัดลอกค่าจากชีตกลับเข้า Script Properties */
function syncSettingsFromSheet() {
  const props = PropertiesService.getScriptProperties();
  optionalSheetToJSON('Settings').forEach(r => {
    if (r.key && Object.prototype.hasOwnProperty.call(SETTING_DEFAULTS, r.key)) props.setProperty('SETTING_' + r.key, String(r.value));
  });
}
function settingOn(key) { return String(getSettings()[key]).toLowerCase() === 'true'; }
function closedCycles() {
  try { const list = JSON.parse(getSettings().closed_cycles || '[]'); return Array.isArray(list) ? list.map(normalizeBillingMonth) : []; }
  catch (e) { return []; }
}
function isCycleClosed(cycle) { return closedCycles().indexOf(normalizeBillingMonth(cycle)) >= 0; }

/* สำหรับหน้าเว็บ: แปลงเป็น boolean/array พร้อมใช้ */
function publicSettings() {
  const s = getSettings();
  return {
    transfer_enabled: String(s.transfer_enabled) === 'true',
    billing_enabled: String(s.billing_enabled) === 'true',
    billing_auto_close: String(s.billing_auto_close) === 'true',
    biller_can_collect: String(s.biller_can_collect) === 'true',
    closed_cycles: closedCycles()
  };
}

/* เขียนค่า (ไม่ล็อก — เรียกภายใน withWriteLock เท่านั้น) */
function writeSettingNoLock(user, key, value) {
  let sheet = SS.getSheetByName('Settings');
  if (!sheet) { sheet = SS.insertSheet('Settings'); sheet.getRange(1, 1, 1, 4).setValues([['key', 'value', 'updated_by', 'updated_at']]); }
  const values = sheet.getDataRange().getDisplayValues();
  const row = values.findIndex((r, i) => i > 0 && String(r[0]) === key);
  const data = [[key, String(value), cleanText(actorName(user), 100), nowText()]];
  if (row > 0) sheet.getRange(row + 1, 1, 1, 4).setNumberFormat('@').setValues(data);
  else sheet.getRange(sheet.getLastRow() + 1, 1, 1, 4).setNumberFormat('@').setValues(data);
  PropertiesService.getScriptProperties().setProperty('SETTING_' + key, String(value));
}

const SETTING_LABELS = {
  transfer_enabled: 'รับชำระด้วยการโอน',
  billing_enabled: 'การออกบิล',
  billing_auto_close: 'ปิดรอบบิลอัตโนมัติเมื่อออกครบ',
  biller_can_collect: 'ผู้ออกบิลรับเงินสดได้'
};

/* Admin เปลี่ยนสวิตช์ (เฉพาะ key ที่รู้จัก ค่าเป็น true/false) */
function saveSystemSettings(user, changes) {
  if (!changes || typeof changes !== 'object') return { status: 'error', message: 'ข้อมูลการตั้งค่าไม่ถูกต้อง' };
  const keys = Object.keys(changes).filter(k => Object.prototype.hasOwnProperty.call(SETTING_LABELS, k));
  if (!keys.length) return { status: 'error', message: 'ไม่มีการตั้งค่าที่เปลี่ยน' };
  return withWriteLock(() => {
    const before = getSettings();
    keys.forEach(k => {
      const v = changes[k] === true || String(changes[k]).toLowerCase() === 'true' ? 'true' : 'false';
      if (String(before[k]) === v) return;
      writeSettingNoLock(user, k, v);
      appendAuditRow(user, 'ตั้งค่าระบบ: ' + SETTING_LABELS[k], (v === 'true' ? 'เปิด' : 'ปิด') + ' (เดิม: ' + (before[k] === 'true' ? 'เปิด' : 'ปิด') + ')');
    });
    return { status: 'success', settings: publicSettings() };
  });
}

/* ปิด/เปิดรอบบิลด้วยมือ (Admin) */
function setCycleClosed(user, cycle, closed) {
  const key = normalizeBillingMonth(cycle);
  if (!/^\d{2}\/\d{4}$/.test(key)) return { status: 'error', message: 'รูปแบบรอบบิลไม่ถูกต้อง (เช่น 12/2569)' };
  return withWriteLock(() => {
    const list = closedCycles().filter(c => c !== key);
    if (closed) list.push(key);
    writeSettingNoLock(user, 'closed_cycles', JSON.stringify(list));
    appendAuditRow(user, closed ? 'ปิดรอบบิล' : 'เปิดรอบบิลอีกครั้ง', 'รอบ ' + key);
    return { status: 'success', settings: publicSettings() };
  });
}
