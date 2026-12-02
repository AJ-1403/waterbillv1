/**
 * Auth.gs — รหัสผ่าน, session, สิทธิ์ และการล็อกอิน
 * Performance: session เก็บข้อมูลผู้ใช้ไว้ใน Cache (พร้อมเลขเวอร์ชัน) จึงไม่ต้องอ่านชีต Users ทุก request
 */
function hashPassword(value) {
  const text = String(value || '');
  if (!text) return '';
  if (text.startsWith('SHA256:')) return text;
  const bytes = Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, PASSWORD_SALT + text, Utilities.Charset.UTF_8);
  return 'SHA256:' + bytes.map(b => ('0' + ((b < 0 ? b + 256 : b).toString(16))).slice(-2)).join('');
}
function verifyPassword(input, stored) {
  const raw = String(input || ''), saved = String(stored || '');
  return !!raw && !!saved && (saved.startsWith('SHA256:') ? hashPassword(raw) === saved : raw === saved);
}
function canonicalRole(role) {
  const value = String(role || '').trim().toLowerCase();
  if (value === 'member' || value === 'customer' || value === 'ผู้ใช้น้ำ') return 'resident';
  if (value === 'biller' || value === 'ผู้ออกบิล') return 'staff';
  if (value === 'cashier' || value === 'ผู้เก็บเงิน') return 'collector';
  if (value === 'แอดมิน' || value === 'ผู้ดูแลระบบ') return 'admin';
  if (value === 'เหรัญญิก') return 'treasurer';
  return value;
}
function requireRole(user, roles) {
  return !!user && roles.map(canonicalRole).indexOf(canonicalRole(user.role)) >= 0;
}
function sanitizeUser(user) {
  const clean = Object.assign({}, user);
  clean.role = canonicalRole(clean.role);
  clean.has_password = !!String(clean.password || '');
  delete clean.password;
  return clean;
}

/* ---- เวอร์ชันของตาราง Users: เปลี่ยนเมื่อมีการแก้บัญชี เพื่อให้ session รีโหลดสิทธิ์ใหม่ ---- */
function getUsersVersion() { return CacheService.getScriptCache().get('water_users_version') || '0'; }
function bumpUsersVersion() { CacheService.getScriptCache().put('water_users_version', String(new Date().getTime()), SESSION_TTL_SECONDS); }

function createSession(user) {
  const token = Utilities.getUuid().replace(/-/g, '') + Utilities.getUuid().replace(/-/g, '');
  const payload = { user: sanitizeUser(user), v: getUsersVersion() };
  CacheService.getScriptCache().put('water_session_' + token, JSON.stringify(payload), SESSION_TTL_SECONDS);
  return token;
}
function getSessionUser(token) {
  if (!token) return null;
  const cache = CacheService.getScriptCache(), key = 'water_session_' + token;
  const raw = cache.get(key);
  if (!raw) return null;
  let session = null;
  try { session = JSON.parse(raw); } catch (e) { session = null; }
  if (session && session.user && session.v === getUsersVersion()) return session.user;
  // เวอร์ชันไม่ตรง (มีการแก้บัญชี) หรือ session รูปแบบเก่า → โหลดผู้ใช้จากชีตใหม่หนึ่งครั้ง
  const userId = session && session.user ? session.user.user_id : raw;
  const fresh = sheetToJSON('Users').find(u => String(u.user_id) === String(userId));
  if (!fresh || String(fresh.status || '').toLowerCase() === 'inactive' || ROLES.indexOf(canonicalRole(fresh.role)) < 0) { cache.remove(key); return null; }
  const safe = sanitizeUser(fresh);
  cache.put(key, JSON.stringify({ user: safe, v: getUsersVersion() }), SESSION_TTL_SECONDS);
  return safe;
}

/* ---------- Cloudflare Turnstile ----------
   ตั้งค่าใน Apps Script: Project Settings → Script properties → TURNSTILE_SECRET = secret key จาก Cloudflare
   (ถ้าไม่ได้ตั้ง TURNSTILE_SECRET ระบบจะข้ามการตรวจ เพื่อให้ระบบเดิมใช้ได้ระหว่างติดตั้ง)
   TURNSTILE_HOSTNAMES (ไม่บังคับ) = โดเมนที่อนุญาต คั่นด้วยจุลภาค เช่น waterbill.vercel.app */
function turnstileRequired() { return !!PropertiesService.getScriptProperties().getProperty('TURNSTILE_SECRET'); }
function verifyTurnstile(token) {
  const props = PropertiesService.getScriptProperties();
  const secret = props.getProperty('TURNSTILE_SECRET');
  if (!secret) return { ok: true, skipped: true };
  const t = String(token || '');
  if (!t || t.length > 2048) return { ok: false, message: 'กรุณายืนยันว่าคุณไม่ใช่บอท (ติ๊กช่องยืนยันก่อนเข้าสู่ระบบ)' };
  try {
    const res = UrlFetchApp.fetch('https://challenges.cloudflare.com/turnstile/v0/siteverify', {
      method: 'post', payload: { secret: secret, response: t, idempotency_key: Utilities.getUuid() }, muteHttpExceptions: true
    });
    const body = JSON.parse(res.getContentText() || '{}');
    if (!body.success) return { ok: false, message: 'การยืนยันตัวตน (Turnstile) ไม่ผ่านหรือหมดอายุ กรุณาติ๊กยืนยันใหม่' };
    const allowed = String(props.getProperty('TURNSTILE_HOSTNAMES') || '').split(',').map(h => h.trim().toLowerCase()).filter(String);
    if (allowed.length && allowed.indexOf(String(body.hostname || '').toLowerCase()) < 0) return { ok: false, message: 'การยืนยันตัวตนมาจากโดเมนที่ไม่ได้รับอนุญาต' };
    return { ok: true };
  } catch (e) {
    return { ok: false, message: 'ตรวจสอบการยืนยันตัวตนไม่สำเร็จ กรุณาลองใหม่' };
  }
}

/* กันเดารหัสผ่าน: ผิดเกิน 5 ครั้งใน 15 นาที ต่อชื่อผู้ใช้ → ล็อก 15 นาที */
const LOGIN_MAX_FAILS = 5, LOGIN_LOCK_SECONDS = 900;
function loginFailKey(name) { return 'water_lf_' + Utilities.base64EncodeWebSafe(String(name || '').toLowerCase()).slice(0, 200); }

function loginUser(username, password, withData, turnstileToken) {
  const wanted = String(username || '').trim();
  if (!wanted || !password) return { status: 'error', message: 'กรุณากรอกชื่อผู้ใช้และรหัสผ่าน' };
  const cache = CacheService.getScriptCache(), failKey = loginFailKey(wanted);
  const fails = Number(cache.get(failKey) || 0);
  if (fails >= LOGIN_MAX_FAILS) return { status: 'error', code: 'LOCKED', message: 'ใส่รหัสผ่านผิดหลายครั้ง กรุณารอ 15 นาทีแล้วลองใหม่' };
  const ts = verifyTurnstile(turnstileToken);
  if (!ts.ok) return { status: 'error', code: 'TURNSTILE', message: ts.message };

  const sheet = SS.getSheetByName('Users');
  if (!sheet) return { status: 'error', message: 'ไม่พบชีต Users' };
  const values = sheet.getDataRange().getDisplayValues();
  if (values.length < 2) return { status: 'error', message: 'ไม่พบผู้ใช้งาน' };
  const headers = values[0], ui = headers.indexOf('username'), hi = headers.indexOf('house_no'), pi = headers.indexOf('password'), si = headers.indexOf('status');
  if ([ui, hi, pi].some(i => i < 0)) return { status: 'error', message: 'โครงสร้างชีต Users ไม่ถูกต้อง' };
  for (let r = 1; r < values.length; r++) {
    const row = values[r], u = String(row[ui] || '').trim(), h = String(row[hi] || '').trim();
    if ((u === wanted || h === wanted) && verifyPassword(password, row[pi])) {
      if (si >= 0 && String(row[si]).toLowerCase() === 'inactive') return { status: 'error', message: 'บัญชีนี้ถูกปิดใช้งาน กรุณาติดต่อผู้ดูแลระบบ' };
      cache.remove(failKey);
      if (!String(row[pi]).startsWith('SHA256:')) sheet.getRange(r + 1, pi + 1).setValue(hashPassword(password));
      const user = {}; headers.forEach((key, i) => user[key] = row[i]);
      const safe = sanitizeUser(user);
      if (ROLES.indexOf(safe.role) < 0) return { status: 'error', message: 'บัญชีนี้ยังไม่ได้กำหนดบทบาทที่รองรับ กรุณาติดต่อผู้ดูแลระบบ' };
      const result = { status: 'success', user: safe, session_token: createSession(user) };
      // แนบข้อมูลทั้งหมดไปกับการล็อกอิน → หน้าเว็บไม่ต้องยิงขอข้อมูลอีกรอบ (เร็วขึ้นหนึ่ง round-trip)
      if (withData) result.data = getAllData(safe, false);
      return result;
    }
  }
  cache.put(failKey, String(fails + 1), LOGIN_LOCK_SECONDS);
  return { status: 'error', message: 'ชื่อผู้ใช้/บ้านเลขที่ หรือรหัสผ่านไม่ถูกต้อง' };
}

/* ข้อมูลสาธารณะสำหรับหน้าล็อกอิน (ไม่ต้องมี session): ชื่อหมู่บ้านและสีธีมที่ Admin ตั้งไว้ */
function getPublicInfo() {
  const village = getConfigRow('Village');
  return { status: 'success', village_name: village.village_name || '', theme_color: village.theme_color || '', turnstile_required: turnstileRequired() };
}
