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
