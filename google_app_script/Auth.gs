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
  if (value === 'member' || value === 'customer') return 'resident';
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
  if (!fresh) { cache.remove(key); return null; }
  const safe = sanitizeUser(fresh);
  cache.put(key, JSON.stringify({ user: safe, v: getUsersVersion() }), SESSION_TTL_SECONDS);
  return safe;
}

function loginUser(username, password, withData) {
  const sheet = SS.getSheetByName('Users');
  if (!sheet) return { status: 'error', message: 'ไม่พบชีต Users' };
  const values = sheet.getDataRange().getDisplayValues();
  if (values.length < 2) return { status: 'error', message: 'ไม่พบผู้ใช้งาน' };
  const headers = values[0], ui = headers.indexOf('username'), hi = headers.indexOf('house_no'), pi = headers.indexOf('password');
  if ([ui, hi, pi].some(i => i < 0)) return { status: 'error', message: 'โครงสร้างชีต Users ไม่ถูกต้อง' };
  const wanted = String(username || '').trim();
  for (let r = 1; r < values.length; r++) {
    const row = values[r], u = String(row[ui] || '').trim(), h = String(row[hi] || '').trim();
    if (wanted && (u === wanted || h === wanted) && verifyPassword(password, row[pi])) {
      if (!String(row[pi]).startsWith('SHA256:')) sheet.getRange(r + 1, pi + 1).setValue(hashPassword(password));
      const user = {}; headers.forEach((key, i) => user[key] = row[i]);
      const safe = sanitizeUser(user);
      const result = { status: 'success', user: safe, session_token: createSession(user) };
      // แนบข้อมูลทั้งหมดไปกับการล็อกอิน → หน้าเว็บไม่ต้องยิงขอข้อมูลอีกรอบ (เร็วขึ้นหนึ่ง round-trip)
      if (withData) result.data = getAllData(safe, false);
      return result;
    }
  }
  return { status: 'error', message: 'ชื่อผู้ใช้/บ้านเลขที่ หรือรหัสผ่านไม่ถูกต้อง' };
}

/* ข้อมูลสาธารณะสำหรับหน้าล็อกอิน (ไม่ต้องมี session): ชื่อหมู่บ้านและสีธีมที่ Admin ตั้งไว้ */
function getPublicInfo() {
  const village = getConfigRow('Village');
  return { status: 'success', village_name: village.village_name || '', theme_color: village.theme_color || '' };
}
