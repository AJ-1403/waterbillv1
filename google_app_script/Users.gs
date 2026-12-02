/**
 * Users.gs — บัญชีเจ้าหน้าที่ (admin/treasurer/collector/staff) และทะเบียนผู้ใช้น้ำ (resident)
 */
const USER_HEADERS = ['user_id', 'username', 'password', 'role', 'full_name', 'house_no', 'phone', 'meter_no', 'last_meter', 'status', 'position'];

function validPassword(pw) { return typeof pw === 'string' && pw.length >= 6 && pw.length <= 128; }

/* ตรวจว่า username/บ้านเลขที่ไม่ซ้ำกับบัญชีอื่น (ใช้ล็อกอินได้ทั้งสองแบบ จึงต้องไม่ชนกันข้ามคอลัมน์) */
function loginKeyTaken(table, key, exceptUserId) {
  const k = String(key || '').trim();
  if (!k) return false;
  const ui = table.headers.indexOf('username'), hi = table.headers.indexOf('house_no'), ii = table.headers.indexOf('user_id');
  for (let r = 1; r < table.values.length; r++) {
    const row = table.values[r];
    if (String(row[ii]) === String(exceptUserId || '')) continue;
    if (String(row[ui]).trim() === k || String(row[hi]).trim() === k) return true;
  }
  return false;
}

function countActiveAdmins(table, exceptUserId) {
  const ri = table.headers.indexOf('role'), ii = table.headers.indexOf('user_id'), si = table.headers.indexOf('status');
  let n = 0;
  for (let r = 1; r < table.values.length; r++) {
    const row = table.values[r];
    if (String(row[ii]) === String(exceptUserId || '')) continue;
    if (canonicalRole(row[ri]) === 'admin' && String(si >= 0 ? row[si] : '').toLowerCase() !== 'inactive') n++;
  }
  return n;
}

/* Admin: เพิ่ม/แก้ไขบัญชีทุกบทบาท */
function saveUserSecure(user, obj) {
  if (!obj || typeof obj !== 'object') return { status: 'error', message: 'ข้อมูลผู้ใช้ไม่ถูกต้อง' };
  const role = canonicalRole(obj.role);
  if (ROLES.indexOf(role) < 0) return { status: 'error', message: 'บทบาทไม่ถูกต้อง' };
  return withWriteLock(() => {
    const table = readTable('Users');
    ensureColumns(table.sheet, USER_HEADERS);
    const headers = getHeaders(table.sheet);
    const r = obj.user_id ? findRowIndex(table, 'user_id', obj.user_id) : -1;
    const isNew = r < 1;
    const old = isNew ? null : rowToObject(table.headers, table.values[r]);
    const rec = {
      user_id: isNew ? ('U-' + Utilities.getUuid()) : old.user_id,
      username: cleanText(obj.username !== undefined ? obj.username : (old && old.username), 60),
      role, full_name: cleanText(obj.full_name !== undefined ? obj.full_name : (old && old.full_name), 120),
      position: cleanText(obj.position !== undefined ? obj.position : (old && old.position), 80),
      status: String(obj.status || (old && old.status) || 'active').toLowerCase() === 'inactive' ? 'inactive' : 'active'
    };
    if (role === 'resident') {
      ['house_no', 'phone', 'meter_no'].forEach(k => { rec[k] = cleanText(obj[k] !== undefined ? obj[k] : (old && old[k]), 60); });
      if (!rec.house_no) return { status: 'error', message: 'กรุณาระบุบ้านเลขที่' };
      if (!rec.username) rec.username = rec.house_no;
      if (obj.last_meter !== undefined) {
        const m = toNum(obj.last_meter);
        if (!isFinite(m) || m < 0) return { status: 'error', message: 'เลขมิเตอร์ล่าสุดไม่ถูกต้อง' };
        rec.last_meter = String(m);
      }
    }
    if (/^'?[=+\-@]/.test(rec.username) || /^'?[=+\-@]/.test(rec.house_no || '')) return { status: 'error', message: 'Username/บ้านเลขที่ห้ามขึ้นต้นด้วย = + - @' };
    if (!rec.username || !/^[^'"<>`\\]{2,60}$/.test(rec.username)) return { status: 'error', message: 'Username ต้องมี 2–60 ตัวอักษร และไม่มีเครื่องหมาย \' " < > ` \\' };
    if (!rec.full_name) return { status: 'error', message: 'กรุณาระบุชื่อ-นามสกุล' };
    if (loginKeyTaken(table, rec.username, rec.user_id) || (rec.house_no && loginKeyTaken(table, rec.house_no, rec.user_id))) {
      return { status: 'error', message: 'Username หรือบ้านเลขที่นี้ถูกใช้แล้ว' };
    }
    if (isNew) {
      if (!validPassword(obj.password)) return { status: 'error', message: 'รหัสผ่านเริ่มต้นต้องมีอย่างน้อย 6 ตัวอักษร' };
      rec.password = hashPassword(obj.password);
      if (role === 'resident' && rec.last_meter === undefined) rec.last_meter = '0';
    } else {
      // กันระบบไม่มี Admin เหลือ และกันลดสิทธิ์/ปิดบัญชีตัวเอง
      const wasAdmin = canonicalRole(old.role) === 'admin';
      if (wasAdmin && (role !== 'admin' || rec.status === 'inactive') && countActiveAdmins(table, old.user_id) < 1) return { status: 'error', message: 'ต้องมีผู้ดูแลระบบ (Admin) อย่างน้อย 1 บัญชี' };
      if (String(old.user_id) === String(user.user_id) && (role !== canonicalRole(old.role) || rec.status === 'inactive')) return { status: 'error', message: 'ไม่สามารถเปลี่ยนบทบาทหรือปิดบัญชีของตัวเองได้' };
      if (obj.password) { if (!validPassword(obj.password)) return { status: 'error', message: 'รหัสผ่านต้องมีอย่างน้อย 6 ตัวอักษร' }; rec.password = hashPassword(obj.password); }
    }
    if (isNew) appendObjectRow(table.sheet, headers, rec);
    else setRowObject(table.sheet, r + 1, headers, rec, table.values[r].concat(new Array(Math.max(0, headers.length - table.values[r].length)).fill('')));
    bumpUsersVersion();
    const changes = isNew ? 'สร้างบัญชี ' + rec.username + ' บทบาท ' + role + (rec.position ? ' ตำแหน่ง ' + rec.position : '')
      : ['role', 'position', 'full_name', 'username', 'status', 'house_no', 'phone', 'meter_no', 'last_meter'].filter(k => rec[k] !== undefined && String(old[k] || '') !== String(rec[k])).map(k => k + ' ' + (old[k] || '-') + '→' + rec[k]).join(', ') || 'ไม่มีการเปลี่ยนแปลงข้อมูลหลัก';
    appendAuditRow(user, isNew ? 'เพิ่มบัญชีผู้ใช้งาน' : 'แก้ไขบัญชีผู้ใช้งาน', (isNew ? '' : rec.username + ': ') + changes);
    return { status: 'success', id: rec.user_id };
  });
}

/* ผู้ออกบิล: เพิ่ม/แก้ไขได้เฉพาะบัญชีผู้ใช้น้ำ */
function saveResidentSecure(user, obj) {
  if (!obj || typeof obj !== 'object' || canonicalRole(obj.role) !== 'resident') return { status: 'error', message: 'เจ้าหน้าที่เพิ่มหรือแก้ไขได้เฉพาะบัญชีผู้ใช้น้ำ' };
  if (obj.user_id) {
    const target = sheetToJSON('Users').find(u => String(u.user_id) === String(obj.user_id));
    if (target && canonicalRole(target.role) !== 'resident') return { status: 'error', message: 'ไม่อนุญาตให้เจ้าหน้าที่แก้ไขบัญชีที่ไม่ใช่ผู้ใช้น้ำ' };
  }
  return saveUserSecure(user, obj);
}

function adminResetPassword(user, id, password) {
  if (!validPassword(password)) return { status: 'error', message: 'รหัสผ่านต้องมีอย่างน้อย 6 ตัวอักษร' };
  return withWriteLock(() => {
    const table = readTable('Users');
    const r = findRowIndex(table, 'user_id', id);
    if (r < 1) return { status: 'error', message: 'ไม่พบผู้ใช้งาน' };
    table.sheet.getRange(r + 1, table.headers.indexOf('password') + 1).setValue(hashPassword(password));
    bumpUsersVersion();
    appendAuditRow(user, 'รีเซ็ตรหัสผ่านผู้ใช้งาน', String(table.values[r][table.headers.indexOf('username')]));
    return { status: 'success' };
  });
}

/* ลบบัญชี: กันลบตัวเอง และกันลบ admin คนสุดท้าย — เก็บสำเนาในถังกู้คืน */
function deleteUserAccount(requester, id) {
  if (String(id) === String(requester.user_id)) return { status: 'error', message: 'ไม่สามารถลบบัญชีที่กำลังใช้งานอยู่ได้' };
  return withWriteLock(() => {
    const table = readTable('Users');
    const r = findRowIndex(table, 'user_id', id);
    if (r < 1) return { status: 'error', message: 'ไม่พบรายการที่ต้องการลบ' };
    const rec = rowToObject(table.headers, table.values[r]);
    if (canonicalRole(rec.role) === 'admin' && countActiveAdmins(table, rec.user_id) < 1) return { status: 'error', message: 'ต้องมีผู้ดูแลระบบ (Admin) อย่างน้อย 1 บัญชี' };
    recycleRecord(requester, 'Users', 'user_id', rec);
    table.sheet.deleteRow(r + 1);
    bumpUsersVersion();
    appendAuditRow(requester, 'ลบบัญชีผู้ใช้งาน', rec.username + ' (' + canonicalRole(rec.role) + (rec.house_no ? ' บ้าน ' + rec.house_no : '') + ')');
    return { status: 'success' };
  });
}

/* ---------- นำเข้าทะเบียนผู้ใช้น้ำจาก CSV (Admin) ----------
   หน้าเว็บอ่านไฟล์และแสดงตัวอย่างให้ยืนยันก่อน เซิร์ฟเวอร์ตรวจซ้ำทั้งหมดอีกครั้ง
   mode: 'skip' = ข้ามบ้านที่มีอยู่แล้ว, 'update' = อัปเดตชื่อ/เบอร์/มิเตอร์ (ไม่เปลี่ยนรหัสผ่าน)
   dry_run: true = ตรวจอย่างเดียว ไม่บันทึก (ใช้แสดงสรุปก่อนกดยืนยัน) */
function importResidents(user, rows, defaultPassword, mode, dryRun) {
  if (!Array.isArray(rows) || !rows.length) return { status: 'error', message: 'ไม่พบข้อมูลในไฟล์' };
  if (rows.length > IMPORT_MAX_ROWS) return { status: 'error', message: 'นำเข้าได้ครั้งละไม่เกิน ' + IMPORT_MAX_ROWS + ' รายการ' };
  if (!dryRun && !validPassword(defaultPassword)) return { status: 'error', message: 'รหัสผ่านเริ่มต้นต้องมีอย่างน้อย 6 ตัวอักษร' };
  const updateMode = mode === 'update';

  const run = () => {
    const table = readTable('Users');
    ensureColumns(table.sheet, USER_HEADERS);
    const headers = getHeaders(table.sheet);
    const hi = table.headers.indexOf('house_no'), ri = table.headers.indexOf('role');
    const existingByHouse = {};
    for (let r = 1; r < table.values.length; r++) if (String(table.values[r][hi]).trim()) existingByHouse[String(table.values[r][hi]).trim()] = r;

    const seen = {}, errors = [], toAdd = [], toUpdate = [];
    let skipped = 0;
    rows.forEach((raw, i) => {
      const line = i + 2;   // แถวที่ 1 เป็นหัวตาราง
      const house = cleanText(raw && raw.house_no, 30), name = cleanText(raw && raw.full_name, 120);
      if (!house) { errors.push('แถว ' + line + ': ไม่มีบ้านเลขที่'); return; }
      if (/^'?[=+\-@]/.test(house)) { errors.push('แถว ' + line + ': บ้านเลขที่ห้ามขึ้นต้นด้วย = + - @'); return; }
      if (!/^[^'"<>`\\]{1,30}$/.test(house.replace(/^'/, ''))) { errors.push('แถว ' + line + ': บ้านเลขที่ "' + house + '" มีอักขระพิเศษ'); return; }
      if (!name) { errors.push('แถว ' + line + ': ไม่มีชื่อ-นามสกุล'); return; }
      if (seen[house]) { errors.push('แถว ' + line + ': บ้านเลขที่ ' + house + ' ซ้ำกับแถว ' + seen[house]); return; }
      seen[house] = line;
      const meterRaw = raw.last_meter === undefined || raw.last_meter === '' ? '0' : raw.last_meter;
      const meter = toNum(meterRaw);
      if (!isFinite(meter) || meter < 0) { errors.push('แถว ' + line + ': เลขมิเตอร์ "' + meterRaw + '" ไม่ถูกต้อง'); return; }
      const rec = { house_no: house, full_name: name, phone: cleanText(raw.phone, 30), meter_no: cleanText(raw.meter_no, 40), last_meter: String(meter) };
      const exist = existingByHouse[house];
      if (exist) {
        if (canonicalRole(table.values[exist][ri]) !== 'resident') { errors.push('แถว ' + line + ': ' + house + ' ชนกับบัญชีเจ้าหน้าที่'); return; }
        if (updateMode) toUpdate.push({ row: exist, rec }); else skipped++;
        return;
      }
      if (loginKeyTaken(table, house, '')) { errors.push('แถว ' + line + ': ' + house + ' ชนกับ Username ของบัญชีอื่น'); return; }
      toAdd.push(rec);
    });
    const summary = { add: toAdd.length, update: toUpdate.length, skip: skipped, errors: errors.slice(0, 50), error_count: errors.length };
    if (dryRun) return Object.assign({ status: 'success', dry_run: true }, summary);
    if (errors.length) return Object.assign({ status: 'error', message: 'ไฟล์มีข้อผิดพลาด ' + errors.length + ' แถว กรุณาแก้ไขแล้วลองใหม่' }, summary);

    const hash = hashPassword(defaultPassword);
    if (toAdd.length) {
      const start = table.sheet.getLastRow() + 1;
      const data = toAdd.map(rec => {
        const o = Object.assign({ user_id: 'U-' + Utilities.getUuid(), username: rec.house_no, password: hash, role: 'resident', status: 'active', position: '' }, rec);
        return headers.map(h => o[h] !== undefined ? o[h] : '');
      });
      const range = table.sheet.getRange(start, 1, data.length, headers.length);
      headers.forEach((h, c) => { if (TEXT_COLUMNS.indexOf(h) >= 0) table.sheet.getRange(start, c + 1, data.length, 1).setNumberFormat('@'); });
      range.setValues(data);
    }
    toUpdate.forEach(u => {
      const old = table.values[u.row];
      const next = { full_name: u.rec.full_name, phone: u.rec.phone || undefined, meter_no: u.rec.meter_no || undefined };
      // ไม่ลดเลขมิเตอร์ลงต่ำกว่าเดิม (กันบิลถัดไปคิดหน่วยผิด)
      if (toNum(u.rec.last_meter) > (toNum(old[headers.indexOf('last_meter')]) || 0)) next.last_meter = u.rec.last_meter;
      setRowObject(table.sheet, u.row + 1, headers, next, old.concat(new Array(Math.max(0, headers.length - old.length)).fill('')));
    });
    bumpUsersVersion();
    appendAuditRow(user, 'นำเข้าทะเบียนผู้ใช้น้ำจาก CSV', 'เพิ่ม ' + toAdd.length + ' หลัง, อัปเดต ' + toUpdate.length + ' หลัง, ข้าม ' + skipped + ' หลัง (ตั้งรหัสผ่านเริ่มต้นให้บัญชีใหม่)');
    return Object.assign({ status: 'success' }, summary);
  };
  return dryRun ? run() : withWriteLock(run);
}
