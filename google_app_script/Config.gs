/**
 * Config.gs — ค่าคงที่กลางของระบบ
 * Apps Script ทุกไฟล์ .gs ในโปรเจกต์เดียวกันใช้ global scope ร่วมกัน (เรียกฟังก์ชันข้ามไฟล์ได้เลย)
 */
const SS = SpreadsheetApp.getActiveSpreadsheet();
const SESSION_TTL_SECONDS = 21600;            // 6 ชั่วโมง (สูงสุดของ CacheService)
const CONFIG_CACHE_SECONDS = 300;             // แคชชีตตั้งค่าเล็ก ๆ (Village/Bank/Rates) 5 นาที
const PASSWORD_SALT = 'VILLAGE_WATER_SECURE_SALT_2026_#99';  // ห้ามเปลี่ยน ไม่งั้นรหัสผ่านเดิมใช้ไม่ได้
const BILL_STATUS = { UNPAID: 'รอชำระเงิน', PENDING: 'รอตรวจสอบ', PAID: 'ชำระแล้ว' };
const PAY_METHOD = { TRANSFER: 'โอนเงิน', CASH: 'เงินสด' };

/* บทบาทที่ระบบรองรับ (ค่าที่เก็บในคอลัมน์ role ของชีต Users)
   staff = ผู้ออกบิล (คงชื่อเดิมไว้เพื่อให้บัญชีเก่าใช้ได้ต่อ), collector = ผู้เก็บเงิน, resident = ผู้ใช้น้ำ */
const ROLES = ['admin', 'treasurer', 'collector', 'staff', 'resident'];
const STAFF_ROLES = ['admin', 'treasurer', 'collector', 'staff'];

/* ค่าเริ่มต้นของสวิตช์ระบบ (ชีต Settings) — ถ้าไม่มีแถวในชีตจะใช้ค่านี้ */
const SETTING_DEFAULTS = {
  transfer_enabled: 'true',       // ลูกบ้านแจ้งโอนเงินได้
  billing_enabled: 'true',        // เปิดการออกบิลใหม่
  billing_auto_close: 'false',    // ปิดรอบบิลอัตโนมัติเมื่อออกบิลครบทุกหลัง
  biller_can_collect: 'false',    // ผู้ออกบิล (staff) รับเงินสดได้ด้วยหรือไม่ (ค่าเริ่มต้น: แยกหน้าที่)
  closed_cycles: '[]'             // รอบบิลที่ปิดแล้ว เช่น ["11/2569","12/2569"]
};

/* ไฟล์แนบ (สลิป/เอกสารการเงิน) เก็บใน Google Drive ของเจ้าของสคริปต์ */
const UPLOAD_MAX_BYTES = 5 * 1024 * 1024;
const UPLOAD_MIME = ['image/jpeg', 'image/png', 'image/webp', 'application/pdf'];
const IMPORT_MAX_ROWS = 2000;
const BACKUP_KEEP = 30;                       // เก็บไฟล์สำรองล่าสุดกี่ชุด

/* ชีตที่ถูกสำรอง/กู้คืน */
const CORE_SHEETS = ['Users', 'Bills', 'Village', 'Bank', 'Rates', 'RateSchedule', 'Settings',
  'Remittances', 'OtherTransactions', 'Reconciliations', 'Attachments'];
