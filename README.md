# ระบบจัดการน้ำและบิลประปาหมู่บ้าน (V6)

## สิ่งที่ปรับปรุงในเวอร์ชัน V6
1. **แก้ไขเส้นทางหน้าเหรัญญิกแยก (`treasurer/treasurer.html`)**: เชื่อมต่อลิงก์เข้าสู่ระบบ การเปลี่ยนหน้า และปุ่มย้อนกลับระหว่าง `index.html` กับ `treasurer/treasurer.html` และโหลด `crypto.js` / `config.js` ถูกต้องครบถ้วน
2. **แก้ไข URL ของ Google Apps Script API (`assets/js/config.js`)**: แปลง Deployment ID ให้เป็น URL เต็ม (`https://script.google.com/macros/s/.../exec`) อัตโนมัติ พร้อมระบบ Fallback ข้อมูลเข้ารหัสในเครื่องเมื่อใช้งานแบบออฟไลน์
3. **อัปเดตสิทธิ์เหรัญญิกใน Backend (`google_app_script/Code.gs`)**: รองรับบทบาท `treasurer` สำหรับการดึงข้อมูลทั้งหมดและอนุมัติสลิปโอนเงิน
4. **อัปเกรด PWA & Storage เป็น V6 (`manifest.json`, `sw.js`, `crypto.js`)**: เพิ่มไอคอนแอป 192x192 / 512x512 และอัปเดต Cache/Vault Key เป็นเวอร์ชัน V6

## โครงสร้างไฟล์ในโปรเจกต์
- `index.html` — หน้าหลักระบบออกบิลและการจัดการ (Admin / Staff / Member)
- `treasurer/treasurer.html` & `treasurer/treasurer.js` — พอร์ทัลเฉพาะสำหรับเหรัญญิกและการตรวจสอบบัญชี
- `assets/js/config.js` — ตั้งค่าเชื่อมต่อ Google Apps Script API และฟังก์ชันใบเสร็จทางการ
- `crypto.js` — ระบบเข้ารหัสข้อมูล AES-GCM 256-bit และ SHA-256 ผ่าน Web Crypto API
- `app.js` — ตรรกะหลักของระบบออกบิล คำนวณค่าน้ำ + VAT 7% และบริหารจัดการสมาชิก
- `google_app_script/Code.gs` — โค้ดฝั่ง Google Apps Script สำหรับเชื่อมต่อ Google Sheets
- `manifest.json` & `sw.js` — รองรับการติดตั้งเป็นแอปพลิเคชันบนมือถือ (PWA)

## การเข้าสู่ระบบ
ใช้บัญชีผู้ใช้งานที่กำหนดไว้ในชีต `Users` ของ Google Sheets เท่านั้น ระบบจะตรวจสอบ Role จากฐานข้อมูลและเปิดหน้าที่ตรงกับสิทธิ์โดยอัตโนมัติ ไม่มีบัญชีทดลองหรือรหัสผ่านเริ่มต้นสำหรับ Production

## การตั้งค่า Google Sheets
ดูขั้นตอนสำรองข้อมูล, ตั้งค่า Apps Script, สร้างชีตการเงิน และ Deploy ได้ที่ [DEPLOYMENT.md](DEPLOYMENT.md)
