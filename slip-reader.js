/* ============================================================================
   อ่านข้อมูลจากรูปสลิปโอนเงิน (ทำงานในเครื่องผู้ใช้ทั้งหมด ไม่ส่งรูปไปที่อื่น)
   1) QR บนสลิป (มาตรฐาน Slip Verification ของธนาคารไทย) → เลขที่รายการ + ธนาคารต้นทาง
      อ่านแม่นและเร็ว ใช้ BarcodeDetector ของเบราว์เซอร์ก่อน ไม่มีค่อยโหลด jsQR
   2) อ่านตัวอักษร (Tesseract ไทย+อังกฤษ) → วันที่ เวลา ยอดเงิน และเลขที่รายการสำรอง
      ช้ากว่า (ราว 3–10 วินาทีบนมือถือ) จึงทำเบื้องหลังและเติมเฉพาะช่องที่ผู้ใช้ยังไม่ได้แก้เอง
   ผลทั้งหมดเป็น "ค่าแนะนำ" ผู้ใช้แก้ไขได้เสมอ และเหรัญญิกยังตรวจยอดเข้าบัญชีจริงก่อนอนุมัติ
   ========================================================================== */

const SLIP_BANKS = {
  '002': 'กรุงเทพ', '004': 'กสิกรไทย', '006': 'กรุงไทย', '011': 'ทีเอ็มบีธนชาต', '014': 'ไทยพาณิชย์',
  '022': 'ซีไอเอ็มบี', '024': 'ยูโอบี', '025': 'กรุงศรีอยุธยา', '030': 'ออมสิน', '033': 'อาคารสงเคราะห์',
  '034': 'ธ.ก.ส.', '066': 'อิสลามแห่งประเทศไทย', '067': 'ทิสโก้', '069': 'เกียรตินาคินภัทร', '073': 'แลนด์ แอนด์ เฮ้าส์'
};
const JSQR_URL = 'https://cdn.jsdelivr.net/npm/jsqr@1.4.0/dist/jsQR.min.js';

/* แยก TLV แบบ EMVCo: tag 2 หลัก + ความยาว 2 หลัก + ค่า */
function slipTlv(s) {
  const out = {};
  let i = 0;
  while (i + 4 <= s.length) {
    const tag = s.substr(i, 2), len = Number(s.substr(i + 2, 2));
    if (!/^\d{2}$/.test(tag) || !Number.isInteger(len) || i + 4 + len > s.length) return null;
    out[tag] = s.substr(i + 4, len);
    i += 4 + len;
  }
  return i === s.length ? out : null;
}

/* QR สลิป: 00 = { 00: API ID, 01: รหัสธนาคารผู้โอน, 02: เลขที่รายการ }, 51 = ประเทศ, 91 = CRC
   QR รับเงิน PromptPay (ขึ้นต้น 000201) ไม่ใช่สลิป → ไม่ใช้ */
function parseSlipQr(text) {
  const s = String(text || '').trim();
  if (!s || s.startsWith('000201')) return null;
  const top = slipTlv(s);
  const inner = top && top['00'] ? slipTlv(top['00']) : null;
  const ref = inner && inner['02'];
  if (!ref || !/^[A-Za-z0-9]{6,40}$/.test(ref)) return null;
  const code = inner['01'] || '';
  return { ref, bankCode: code, bank: SLIP_BANKS[code] || '' };
}

function loadScriptOnce(id, src) {
  return new Promise((resolve, reject) => {
    if (document.getElementById(id)) { resolve(); return; }
    const s = document.createElement('script');
    s.id = id; s.src = src; s.async = true;
    s.onload = () => resolve(); s.onerror = () => { s.remove(); reject(new Error('load failed')); };
    document.head.appendChild(s);
  });
}

/* วาดรูปลง canvas โดยจำกัดด้านยาวสุด (กันมือถือหน่วงกับรูปใหญ่มาก) */
function slipCanvas(bitmap, maxSide) {
  const scale = Math.min(1, maxSide / Math.max(bitmap.width, bitmap.height));
  const c = document.createElement('canvas');
  c.width = Math.round(bitmap.width * scale); c.height = Math.round(bitmap.height * scale);
  c.getContext('2d', { willReadFrequently: true }).drawImage(bitmap, 0, 0, c.width, c.height);
  return c;
}

async function readSlipQr(file) {
  let bitmap;
  try { bitmap = await createImageBitmap(file); } catch (e) { return null; }
  try {
    if ('BarcodeDetector' in window) {
      try {
        const codes = await new window.BarcodeDetector({ formats: ['qr_code'] }).detect(bitmap);
        for (const c of codes) { const r = parseSlipQr(c.rawValue); if (r) return r; }
      } catch (e) { /* เบราว์เซอร์บางตัวมีแต่ใช้ไม่ได้ → ลอง jsQR */ }
    }
    if (!window.jsQR) { try { await loadScriptOnce('jsqr-script', JSQR_URL); } catch (e) { return null; } }
    if (!window.jsQR) return null;
    // QR บนสลิปเล็ก: ลองความละเอียดสูงก่อน แล้วค่อยลดขนาด
    for (const side of [2000, 1200, 800]) {
      const c = slipCanvas(bitmap, side);
      const img = c.getContext('2d').getImageData(0, 0, c.width, c.height);
      const hit = window.jsQR(img.data, img.width, img.height, { inversionAttempts: 'attemptBoth' });
      const r = hit && parseSlipQr(hit.data);
      if (r) return r;
    }
    return null;
  } finally { if (bitmap && bitmap.close) bitmap.close(); }
}

/* ---------- อ่านตัวอักษรบนสลิป ---------- */
const TH_MONTH_KEYS = [
  ['มค', 'มกราคม', 'jan'], ['กพ', 'กุมภาพันธ์', 'feb'], ['มีค', 'มีนาคม', 'mar'], ['เมย', 'เมษายน', 'apr'],
  ['พค', 'พฤษภาคม', 'may'], ['มิย', 'มิถุนายน', 'jun'], ['กค', 'กรกฎาคม', 'jul'], ['สค', 'สิงหาคม', 'aug'],
  ['กย', 'กันยายน', 'sep'], ['ตค', 'ตุลาคม', 'oct'], ['พย', 'พฤศจิกายน', 'nov'], ['ธค', 'ธันวาคม', 'dec']
];
function slipMonth(token) {
  const t = String(token || '').replace(/[.\s]/g, '').toLowerCase();
  const i = TH_MONTH_KEYS.findIndex((k) => k[0] === t || k[1] === t || t.startsWith(k[2]));
  return i < 0 ? 0 : i + 1;
}
function slipYear(raw) {
  let y = Number(raw);
  if (raw.length <= 2) y = y >= 40 ? 2500 + y : 2000 + y;        // 69 → 2569 (พ.ศ.), 26 → 2026
  if (y > 2400) y -= 543;                                          // พ.ศ. → ค.ศ.
  return y;
}
const pad2 = (n) => String(n).padStart(2, '0');

/* ดึงวันที่ เวลา ยอดเงิน เลขที่รายการ จากข้อความ OCR (export ไว้ทดสอบ) */
function parseSlipText(raw) {
  const text = String(raw || '').replace(/[๐-๙]/g, (d) => String('๐๑๒๓๔๕๖๗๘๙'.indexOf(d))).replace(/[|]/g, ' ');
  const out = {};
  const dm = text.match(/(\d{1,2})\s*([ก-๙]{1,3}\s?\.?\s?[ก-๙]{0,3}\.?|[ก-๙]{4,10}|[A-Za-z]{3,9}\.?)\s*(\d{4}|\d{2})(?!\d)/);
  if (dm) {
    const d = Number(dm[1]), m = slipMonth(dm[2]), y = slipYear(dm[3]);
    if (m && d >= 1 && d <= 31) out.date = `${y}-${pad2(m)}-${pad2(d)}`;
  }
  if (!out.date) {
    const nm = text.match(/(\d{1,2})[/-](\d{1,2})[/-](\d{4}|\d{2})(?!\d)/);
    if (nm && Number(nm[2]) >= 1 && Number(nm[2]) <= 12) out.date = `${slipYear(nm[3])}-${pad2(nm[2])}-${pad2(nm[1])}`;
  }
  const tm = text.match(/(?:^|[^\d])([01]?\d|2[0-3])\s?:\s?([0-5]\d)(?::[0-5]\d)?(?!\d)/) || text.match(/(?:^|[^\d])([01]?\d|2[0-3])\.([0-5]\d)\s*น/);
  if (tm) out.time = `${pad2(tm[1])}:${tm[2]}`;
  const am = text.match(/(?:จำนวน(?:เงิน)?|amount)\s*[:：]?\s*([\d,]+\.\d{2})/i);
  if (am) out.amount = Number(am[1].replace(/,/g, ''));
  const rm = text.match(/(?:เลขที่รายการ|รหัสอ้างอิง|เลขอ้างอิง|หมายเลขอ้างอิง|transaction\s*(?:id|no\.?)|ref(?:erence)?\s*(?:no\.?|id)?)\s*[:：]?\s*([A-Za-z0-9]{8,30})/i);
  if (rm) out.ref = rm[1];
  return out;
}

/* วันที่ต้องสมเหตุสมผล: ไม่ใช่อนาคต และไม่เก่าเกิน 180 วัน ไม่งั้นทิ้ง (OCR อ่านผิด) */
function slipDateSane(date, time) {
  if (!date) return false;
  const at = new Date(`${date}T${time || '00:00'}:00+07:00`).getTime();
  return isFinite(at) && at <= Date.now() + 10 * 60000 && Date.now() - at <= 180 * 86400000;
}

async function readSlipText(file) {
  if (!window.Tesseract || typeof window.Tesseract.recognize !== 'function') return null;
  let bitmap, src = file;
  try { bitmap = await createImageBitmap(file); src = slipCanvas(bitmap, 1600); } catch (e) { /* ใช้ไฟล์ตรง ๆ */ }
  finally { if (bitmap && bitmap.close) bitmap.close(); }
  const res = await window.Tesseract.recognize(src, 'tha+eng', { logger: () => {} });
  const out = parseSlipText(res && res.data ? res.data.text : '');
  if (!slipDateSane(out.date, out.time)) { delete out.date; }
  return out;
}

/* ค่าเริ่มต้นของช่องวันที่/เวลา: เวลาที่บันทึกรูปสลิป (แอปธนาคารบันทึกทันทีหลังโอน) ถ้าอยู่ใน 3 วันล่าสุด ไม่งั้นใช้ตอนนี้ */
function slipDefaultDateTime(file) {
  const now = Date.now();
  const t = file && file.lastModified && now - file.lastModified < 3 * 86400000 && file.lastModified <= now ? file.lastModified : now;
  const th = new Date(t + 7 * 3600000);                            // แสดงเป็นเวลาไทยเสมอ
  return { date: th.toISOString().slice(0, 10), time: th.toISOString().slice(11, 16) };
}

if (typeof module !== 'undefined') module.exports = { parseSlipQr, parseSlipText, slipTlv, slipYear, slipMonth };
