/**
 * Files.gs — อัปโหลดสลิป/เอกสารการเงินไป Google Drive (โฟลเดอร์ส่วนตัวของเจ้าของสคริปต์ ไม่แชร์สาธารณะ)
 * ข้อมูลไฟล์เก็บในชีต Attachments ส่วนเนื้อไฟล์เปิดดูผ่าน action getAttachment ที่ตรวจสิทธิ์ทุกครั้ง
 * ความปลอดภัย: จำกัดชนิดไฟล์ (JPEG/PNG/WEBP/PDF) ตรวจจาก magic bytes ไม่เชื่อนามสกุล, จำกัดขนาด 5MB, จำกัดจำนวนครั้ง/ชั่วโมง
 */
const ATTACHMENT_HEADERS = ['attachment_id', 'file_id', 'file_name', 'mime', 'size', 'ref_type', 'ref_id', 'note', 'uploaded_by', 'uploaded_by_id', 'uploaded_at', 'sha256', 'status'];
const ATTACH_REF_TYPES = ['bill', 'remittance', 'transaction', 'reconciliation', 'general'];

function getUploadFolder() {
  const props = PropertiesService.getScriptProperties();
  const id = props.getProperty('UPLOAD_FOLDER_ID');
  if (id) { try { return DriveApp.getFolderById(id); } catch (e) { /* โฟลเดอร์ถูกลบ → สร้างใหม่ */ } }
  const folder = DriveApp.createFolder('WaterBill-Uploads (ห้ามแชร์สาธารณะ)');
  props.setProperty('UPLOAD_FOLDER_ID', folder.getId());
  return folder;
}

function detectMime(bytes) {
  const b = i => (bytes[i] + 256) % 256;
  if (bytes.length > 3 && b(0) === 0xFF && b(1) === 0xD8 && b(2) === 0xFF) return 'image/jpeg';
  if (bytes.length > 8 && b(0) === 0x89 && b(1) === 0x50 && b(2) === 0x4E && b(3) === 0x47) return 'image/png';
  if (bytes.length > 12 && b(0) === 0x52 && b(1) === 0x49 && b(2) === 0x46 && b(3) === 0x46 && b(8) === 0x57 && b(9) === 0x45 && b(10) === 0x42 && b(11) === 0x50) return 'image/webp';
  if (bytes.length > 5 && b(0) === 0x25 && b(1) === 0x50 && b(2) === 0x44 && b(3) === 0x46 && b(4) === 0x2D) return 'application/pdf';
  return '';
}

function findAttachment(id) {
  if (!id) return null;
  return optionalSheetToJSON('Attachments').find(a => String(a.attachment_id) === String(id) && a.status !== 'deleted') || null;
}

/* ตรวจสิทธิ์อัปโหลดตามบทบาทและประเภทเอกสาร */
function canUploadFor(user, refType, refId) {
  const role = canonicalRole(user.role);
  if (role === 'admin' || role === 'treasurer') return '';
  if (role === 'resident') {
    if (refType !== 'bill') return 'ผู้ใช้น้ำแนบได้เฉพาะสลิปของบิลตัวเอง';
    if (!publicSettings().transfer_enabled) return 'ขณะนี้ปิดรับชำระด้วยการโอน';
    const bill = sheetToJSON('Bills').find(b => String(b.bill_id) === String(refId));
    if (!bill || String(bill.house_no) !== String(user.house_no)) return 'ไม่พบบิลของบ้านคุณ';
    if (bill.status === BILL_STATUS.PAID) return 'บิลนี้ชำระแล้ว';
    return '';
  }
  return 'บัญชีนี้ไม่มีสิทธิ์อัปโหลดเอกสาร';
}

function uploadAttachment(user, p) {
  p = p || {};
  const refType = String(p.ref_type || 'general');
  if (ATTACH_REF_TYPES.indexOf(refType) < 0) return { status: 'error', message: 'ประเภทเอกสารไม่ถูกต้อง' };
  const refId = cleanText(p.ref_id, 80);
  const denied = canUploadFor(user, refType, refId);
  if (denied) return { status: 'error', message: denied };

  // จำกัดจำนวนครั้ง: ผู้ใช้น้ำ 10 ไฟล์/ชั่วโมง, เจ้าหน้าที่ 60 ไฟล์/ชั่วโมง
  const cache = CacheService.getScriptCache(), rk = 'water_upl_' + user.user_id;
  const used = Number(cache.get(rk) || 0), limit = canonicalRole(user.role) === 'resident' ? 10 : 60;
  if (used >= limit) return { status: 'error', message: 'อัปโหลดบ่อยเกินไป กรุณารอสักครู่แล้วลองใหม่' };

  let bytes;
  try { bytes = Utilities.base64Decode(String(p.data || '').replace(/^data:[^,]*,/, '')); } catch (e) { return { status: 'error', message: 'ไฟล์เสียหายหรือรูปแบบไม่ถูกต้อง' }; }
  if (!bytes.length) return { status: 'error', message: 'ไฟล์ว่างเปล่า' };
  if (bytes.length > UPLOAD_MAX_BYTES) return { status: 'error', message: 'ไฟล์ใหญ่เกิน 5 MB' };
  const mime = detectMime(bytes);
  if (UPLOAD_MIME.indexOf(mime) < 0) return { status: 'error', message: 'รองรับเฉพาะไฟล์ JPG, PNG, WEBP หรือ PDF' };

  const ext = { 'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp', 'application/pdf': 'pdf' }[mime];
  const baseName = cleanText(p.file_name, 80).replace(/^'/, '').replace(/[\\/:*?"<>|#%]/g, '_').replace(/\.[A-Za-z0-9]{1,5}$/, '') || 'file';
  const id = 'ATT-' + Utilities.getUuid().slice(0, 13);
  const digest = Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, bytes).map(b => ('0' + ((b + 256) % 256).toString(16)).slice(-2)).join('');
  const file = getUploadFolder().createFile(Utilities.newBlob(bytes, mime, id + '_' + baseName + '.' + ext));
  cache.put(rk, String(used + 1), 3600);

  const rec = { attachment_id: id, file_id: file.getId(), file_name: baseName + '.' + ext, mime, size: bytes.length, ref_type: refType, ref_id: refId,
    note: cleanText(p.note, 200), uploaded_by: actorName(user), uploaded_by_id: user.user_id, uploaded_at: nowText(), sha256: digest, status: 'active' };
  const res = withWriteLock(() => {
    let sheet = SS.getSheetByName('Attachments');
    if (!sheet) { sheet = SS.insertSheet('Attachments'); sheet.getRange(1, 1, 1, ATTACHMENT_HEADERS.length).setValues([ATTACHMENT_HEADERS]); }
    appendObjectRow(sheet, getHeaders(sheet), rec);
    appendAuditRow(user, 'อัปโหลดเอกสาร/สลิป', rec.file_name + ' (' + Math.round(bytes.length / 1024) + ' KB) อ้างอิง ' + refType + (refId ? ' ' + refId : ''));
    return { status: 'success', attachment: rec };
  });
  if (res.status !== 'success') { try { file.setTrashed(true); } catch (e) { /* ignore */ } }
  return res;
}

/* เปิดดูไฟล์: Admin/เหรัญญิกดูได้ทุกไฟล์ ผู้ใช้น้ำดูได้เฉพาะสลิปบิลบ้านตัวเอง */
function getAttachment(user, id) {
  const att = findAttachment(id);
  if (!att) return { status: 'error', message: 'ไม่พบไฟล์' };
  const role = canonicalRole(user.role);
  if (role !== 'admin' && role !== 'treasurer') {
    if (role !== 'resident' || att.ref_type !== 'bill') return { status: 'error', message: 'ไม่มีสิทธิ์เปิดไฟล์นี้' };
    const bill = sheetToJSON('Bills').find(b => String(b.bill_id) === String(att.ref_id));
    if (!bill || String(bill.house_no) !== String(user.house_no)) return { status: 'error', message: 'ไม่มีสิทธิ์เปิดไฟล์นี้' };
  }
  const blob = DriveApp.getFileById(att.file_id).getBlob();
  return { status: 'success', mime: att.mime, file_name: att.file_name, data: Utilities.base64Encode(blob.getBytes()) };
}

/* ลบไฟล์ (Admin): ย้ายไฟล์ไปถังขยะ Drive (กู้คืนได้ใน 30 วัน) และทำเครื่องหมายในชีต */
function deleteAttachment(user, id, reason) {
  const why = cleanText(reason, 300);
  if (why.length < 3) return { status: 'error', message: 'กรุณาระบุเหตุผลในการลบ' };
  return withWriteLock(() => {
    const table = readTable('Attachments');
    const r = findRowIndex(table, 'attachment_id', id);
    if (r < 1) return { status: 'error', message: 'ไม่พบไฟล์' };
    const rec = rowToObject(table.headers, table.values[r]);
    try { DriveApp.getFileById(rec.file_id).setTrashed(true); } catch (e) { /* ไฟล์อาจถูกลบไปแล้ว */ }
    table.sheet.getRange(r + 1, table.headers.indexOf('status') + 1).setValue('deleted');
    appendAuditRow(user, 'ลบเอกสาร/สลิป', rec.file_name + ' อ้างอิง ' + rec.ref_type + ' ' + rec.ref_id + ' | เหตุผล: ' + why);
    return { status: 'success' };
  });
}

/* รายการไฟล์ (เฉพาะข้อมูล ไม่มีเนื้อไฟล์) สำหรับ getAllData */
function listAttachmentsFor(user, bills) {
  const role = canonicalRole(user.role);
  const all = optionalSheetToJSON('Attachments').filter(a => a.status !== 'deleted')
    .map(a => ({ attachment_id: a.attachment_id, file_name: a.file_name, mime: a.mime, size: a.size, ref_type: a.ref_type, ref_id: a.ref_id, note: a.note, uploaded_by: a.uploaded_by, uploaded_at: a.uploaded_at }));
  if (role === 'admin' || role === 'treasurer') return all;
  if (role === 'resident') { const mine = new Set(bills.map(b => String(b.bill_id))); return all.filter(a => a.ref_type === 'bill' && mine.has(String(a.ref_id))); }
  return [];
}
