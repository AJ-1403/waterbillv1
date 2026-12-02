/* =========================================================================
   VIEWS-V71.JS — ฟีเจอร์ V7.1 (โหลดต่อจาก views-v7.js)
   1) ซิงก์ข้อมูลแบบเรียลไทม์ (ตรวจเวอร์ชันข้อมูลทุกไม่กี่วินาที)
   2) บทบาท 5 แบบ + dropdown ตำแหน่ง + แก้ไขบัญชี
   3) หน้าผู้เก็บเงิน
   4) เปิด/ปิดระบบ (รับโอน, ออกบิล, ปิดรอบอัตโนมัติ)
   5) อัตราค่าน้ำแบบกำหนดรอบเริ่มใช้
   6) Admin แก้ไข/ลบข้อมูลการเงินของเหรัญญิก (ต้องระบุเหตุผล)
   7) นำเข้าทะเบียนผู้ใช้น้ำจาก CSV
   8) สำรอง / กู้คืนข้อมูล
   9) อัปโหลดสลิป / เอกสารการเงิน
  10) Cloudflare Turnstile หน้าเข้าสู่ระบบ
   หมายเหตุ: สิทธิ์ทั้งหมดบังคับที่เซิร์ฟเวอร์ (Main.gs) — การซ่อนปุ่มบนหน้าเว็บเป็นแค่ความสะดวก
========================================================================= */

/* ---------- ตัวช่วย ---------- */
function esc(v) { return escapeHtml(v); }
function isRole(...roles) { return !!currentUser && roles.includes(currentUser.role); }
function appSettings() { return (appState && appState.settings) || { transferEnabled: true, billingEnabled: true, billingAutoClose: false, billerCanCollect: false, closedCycles: [] }; }
function canCollectCash() {
  if (!currentUser) return false;
  if (['admin', 'treasurer', 'collector'].includes(currentUser.role)) return true;
  return currentUser.role === 'staff' && appSettings().billerCanCollect;
}
function cycleNumOf(key) { const m = normMonth(key).match(/^(\d{2})\/(\d{4})$/); return m ? Number(m[2]) * 100 + Number(m[1]) : NaN; }
function cycleFromNum(n) { return ('0' + (n % 100)).slice(-2) + '/' + Math.floor(n / 100); }
function nextCycleNum(n) { return n % 100 === 12 ? n + 89 : n + 1; }
function latestBilledCycleNum() { return appState.bills.reduce((m, b) => Math.max(m, cycleNumOf(b.billingMonth) || 0), 0); }
function rateForCycle(key) {
  const n = cycleNumOf(key);
  let chosen = null;
  (appState.rateSchedule || []).forEach((r) => { if (cycleNumOf(r.effectiveCycle) <= n) chosen = r; });
  return chosen || (appState.rateSchedule || [])[0] || appState.rates;
}
function isCycleClosed(key) { return appSettings().closedCycles.includes(normMonth(key)); }
function serverError(err) { return err && (err.code || (/สถานะบิลเปลี่ยน|รีเฟรช|ไม่ได้อยู่ในสถานะ|ไปแล้ว/.test(err.message || ''))); }
function refreshSoon() { setTimeout(() => { if (currentUser && typeof loadAppData === 'function') loadAppData(); }, 200); }
function rerender() { if (currentUser && appState) renderWorkspaceView(activeRoute); }
function sectionCard(inner, extra = '') { return `<section class="bg-white p-4 sm:p-5 rounded-2xl shadow-xs border border-slate-200/80 ${extra}">${inner}</section>`; }
function switchHtml(id, on, label, desc, disabled = false) {
  return `<div class="flex items-start justify-between gap-4 py-3">
    <div class="min-w-0"><div class="font-semibold text-sm text-slate-800" id="${id}-label">${label}</div><p class="text-xs text-slate-500 mt-0.5">${desc}</p></div>
    <button type="button" role="switch" aria-checked="${on}" aria-labelledby="${id}-label" id="${id}" ${disabled ? 'disabled' : ''} class="sw ${on ? 'is-on' : ''}"><span class="sw-knob"></span><span class="sr-only">${on ? 'เปิด' : 'ปิด'}</span></button>
  </div>`;
}

/* ---------- 1) ซิงก์แบบเรียลไทม์ ----------
   Apps Script ไม่มี WebSocket จึงใช้การตรวจ "เลขเวอร์ชันข้อมูล" แบบเบา ๆ (อ่านจากแคช ไม่แตะชีต)
   ทุก 8 วินาทีสำหรับเจ้าหน้าที่ และ 5 วินาทีสำหรับผู้ใช้น้ำ (ลูกบ้านเห็นบิลใหม่/ผลตรวจสลิปแทบทันที) — เมื่อมีใครบันทึกข้อมูล ทุกเครื่องจะโหลดข้อมูลใหม่ทันที
   สวิตช์เปิด/ปิดระบบ (เช่น ปิดรับโอน) มีผลทันทีที่ตรวจพบ */
let syncTimer = null, syncInflight = false, lastSyncAt = 0;
/* หน้าที่หลายเครื่องทำงานพร้อมกัน (จดมิเตอร์/ออกบิล, เก็บเงิน) ตรวจถี่ขึ้นเป็นทุก 3 วินาที
   คำขอนี้อ่านจากแคชของ Apps Script อย่างเดียว (ไม่แตะชีต) จึงเบามาก; ซ่อนแท็บอยู่จะหยุดตรวจ */
const LIVE_ROUTES = ['billing-create', 'collect'];
function syncIntervalMs() {
  if (!currentUser) return 8000;
  if (currentUser.role === 'member') return 5000;   // getSyncState อ่านจากแคช เบามาก และหยุดเมื่อซ่อนแท็บ
  return LIVE_ROUTES.includes(activeRoute) ? 3000 : 8000;
}
function startRealtimeSync() {
  if (syncTimer) clearInterval(syncTimer);
  syncTimer = setInterval(() => { if (Date.now() - lastSyncAt >= syncIntervalMs()) syncNow(); }, 1000);
}
function stopRealtimeSync() { if (syncTimer) clearInterval(syncTimer); syncTimer = null; }
async function syncNow() {
  if (!currentUser || !appState || syncInflight || document.hidden) return;
  syncInflight = true; lastSyncAt = Date.now();
  try {
    const res = await waterApiRequest('getSyncState', {}, '', { silent: true });
    if (!currentUser || !appState) return;
    const newSettings = mapSettings(res.settings);
    const settingsChanged = JSON.stringify(newSettings) !== JSON.stringify(appState.settings);
    if (settingsChanged) onSettingsChanged(appState.settings, newSettings);
    if (res.data_version && res.data_version !== appState.dataVersion) loadAppData();
    else if (settingsChanged && canAutoRerender()) rerender();
    setSyncIndicator(true);
  } catch (e) { setSyncIndicator(false); }
  finally { syncInflight = false; }
}
function setSyncIndicator(online) {
  const el = document.getElementById('last-updated');
  if (!el) return;
  el.dataset.offline = online ? '' : '1';
  if (!online) el.textContent = 'ออฟไลน์ · ข้อมูลอาจไม่เป็นปัจจุบัน';
}
function onSettingsChanged(before, after) {
  appState.settings = after;
  if (before && before.transferEnabled && !after.transferEnabled) {
    showToast('ผู้ดูแลระบบปิดรับชำระด้วยการโอนแล้ว — ชำระได้เฉพาะเงินสด', 'info');
    if (document.getElementById('pay-submit-form')) closeModal();
  }
  if (before && before.transferEnabled === false && after.transferEnabled) showToast('เปิดรับชำระด้วยการโอนแล้ว', 'info');
  if (before && before.billingEnabled && !after.billingEnabled && ['admin', 'staff'].includes(currentUser.role)) showToast('ผู้ดูแลระบบปิดการออกบิลแล้ว', 'info');
  if (activeRoute === 'billing-create' && document.getElementById('create-bill-form')) paintBillingGate();
  renderSidebarMenu();
  if (typeof renderBottomNav === 'function') renderBottomNav();
}
/* แจ้งเมื่อบ้านถูกออกบิลจากอีกเครื่อง (เช่น จดมิเตอร์สองคนพร้อมกัน) — โดยเฉพาะบ้านที่เครื่องนี้เลือก/พิมพ์ค้างอยู่ */
function noteBillsFromOtherDevices(before, after) {
  if (!before || !after) return;
  const key = currentCycleKey();
  const had = new Set((before.bills || []).filter((b) => b.billingMonth === key).map((b) => String(b.houseNo).trim()));
  const added = (after.bills || []).filter((b) => b.billingMonth === key && !had.has(String(b.houseNo).trim()));
  if (!added.length) return;
  const selId = document.getElementById('bill-member-select')?.value;
  const sel = selId ? (after.members || []).find((m) => m.id === selId) : null;
  const hit = sel && added.find((b) => String(b.houseNo).trim() === String(sel.houseNo).trim());
  if (hit) showToast(`บ้าน ${hit.houseNo} ถูกออกบิลจากอีกเครื่องแล้ว (โดย ${hit.issuedBy || hit.createdBy || '-'}) — เลือกบ้านถัดไปได้เลย`, 'info');
  else showToast(`อีกเครื่องออกบิลเพิ่ม ${added.length} หลัง: ${added.slice(0, 3).map((b) => b.houseNo).join(', ')}${added.length > 3 ? ' …' : ''}`, 'info');
}
document.addEventListener('visibilitychange', () => { if (!document.hidden) syncNow(); });
window.addEventListener('online', () => syncNow());

/* ---------- 2) บทบาท / ตำแหน่ง / บัญชีเจ้าหน้าที่ ---------- */
const ROLE_OPTIONS = [['admin', 'แอดมิน'], ['treasurer', 'เหรัญญิก'], ['collector', 'ผู้เก็บเงิน'], ['staff', 'ผู้ออกบิล'], ['member', 'ผู้ใช้น้ำ']];
const POSITION_OPTIONS = ['ประธานคณะกรรมการประปา', 'รองประธานคณะกรรมการ', 'เหรัญญิก', 'ผู้ช่วยเหรัญญิก', 'เลขานุการ', 'กรรมการ',
  'ผู้เก็บเงิน', 'ผู้จดมิเตอร์ / ผู้ออกบิล', 'ช่างประปา / ผู้ดูแลระบบน้ำ', 'ผู้ใหญ่บ้าน', 'เจ้าหน้าที่ธุรการ'];
const ROLE_DEFAULT_POSITION = { admin: 'ประธานคณะกรรมการประปา', treasurer: 'เหรัญญิก', collector: 'ผู้เก็บเงิน', staff: 'ผู้จดมิเตอร์ / ผู้ออกบิล' };
function positionFieldHtml(current, idPrefix) {
  const known = !current || POSITION_OPTIONS.includes(current);
  return `<div>
    <label class="block text-xs font-semibold mb-1" for="${idPrefix}-position">ตำแหน่ง</label>
    <select id="${idPrefix}-position" class="w-full border rounded-xl p-2.5" onchange="document.getElementById('${idPrefix}-position-other').hidden=this.value!=='__other'">
      <option value="">— ไม่ระบุ —</option>
      ${POSITION_OPTIONS.map((p) => `<option value="${esc(p)}" ${p === current ? 'selected' : ''}>${esc(p)}</option>`).join('')}
      <option value="__other" ${!known ? 'selected' : ''}>อื่น ๆ (ระบุเอง)</option>
    </select>
    <input id="${idPrefix}-position-other" ${known ? 'hidden' : ''} value="${known ? '' : esc(current)}" maxlength="80" placeholder="พิมพ์ตำแหน่ง" class="w-full border rounded-xl p-2.5 mt-2" />
  </div>`;
}
function readPosition(idPrefix) {
  const v = document.getElementById(idPrefix + '-position').value;
  return v === '__other' ? document.getElementById(idPrefix + '-position-other').value.trim() : v;
}

function renderUsersMasterView(container) {
  if (!isRole('admin')) { container.innerHTML = '<p class="p-6">ไม่มีสิทธิ์เข้าถึง</p>'; return; }
  const users = appState.users;
  const count = (r) => r === 'member' ? appState.members.length : users.filter((u) => u.role === r).length;
  container.innerHTML = `
  <section class="bg-white rounded-2xl border border-slate-200 overflow-hidden">
    <header class="p-4 sm:p-5 border-b flex flex-wrap items-center justify-between gap-3">
      <div><h2 class="font-bold">บัญชีเจ้าหน้าที่และสิทธิ์</h2><p class="text-xs text-slate-500">กำหนดบทบาท (สิทธิ์ในระบบ) และตำแหน่ง (ชื่อตำแหน่งในหมู่บ้าน) · บัญชีผู้ใช้น้ำจัดการที่เมนูทะเบียนรายชื่อผู้ใช้น้ำ</p></div>
      <button type="button" onclick="openSystemUserModal()" class="bg-theme-primary text-white px-4 py-2 rounded-xl text-xs font-semibold"><i class="fa-solid fa-user-plus"></i> เพิ่มบัญชี</button>
    </header>
    <div class="px-4 sm:px-5 py-3 flex flex-wrap gap-2 border-b bg-slate-50/60">${ROLE_OPTIONS.map(([r, l]) => `<span class="chip">${l} <span class="chip-count">${count(r)}</span></span>`).join('')}</div>
    <div class="overflow-x-auto"><table class="w-full text-left text-xs sm:text-sm"><thead><tr class="bg-slate-50 text-slate-600"><th class="p-3">Username</th><th class="p-3">ชื่อ-นามสกุล</th><th class="p-3">บทบาท</th><th class="p-3">ตำแหน่ง</th><th class="p-3">สถานะ</th><th class="p-3">จัดการ</th></tr></thead><tbody class="divide-y">
    ${users.map((u) => `<tr class="${u.active ? '' : 'opacity-60'}"><td class="p-3 font-mono">${esc(u.username)}</td><td class="p-3">${esc(u.fullName)}</td><td class="p-3">${esc(getRoleLabel(u.role))}</td><td class="p-3">${esc(u.position || '-')}</td>
      <td class="p-3">${u.active ? '<span class="text-emerald-700">ใช้งาน</span>' : '<span class="text-slate-500">ปิดใช้งาน</span>'}</td>
      <td class="p-3 whitespace-nowrap"><button type="button" onclick="openSystemUserModal('${esc(u.id)}')" class="px-2 py-1 rounded-lg bg-blue-50 text-blue-700">แก้ไข</button>
        <button type="button" onclick="openResetUserPasswordModal('${esc(u.id)}','${esc(u.fullName).replace(/'/g, '&#39;')}')" class="px-2 py-1 rounded-lg bg-indigo-50 text-indigo-700">รีเซ็ตรหัสผ่าน</button>
        ${u.id === currentUser.id ? '' : `<button type="button" onclick="deleteSystemUser('${esc(u.id)}')" class="px-2 py-1 rounded-lg bg-red-50 text-red-700">ลบ</button>`}</td></tr>`).join('')}
    </tbody></table></div></section>`;
}

function openSystemUserModal(userId = '') {
  if (!isRole('admin')) return;
  const u = userId ? appState.users.find((x) => x.id === userId) : null;
  const self = u && u.id === currentUser.id;
  openModal(`<div class="p-5 sm:p-6 space-y-4"><div class="flex justify-between items-center border-b pb-3"><h3 class="font-bold">${u ? 'แก้ไขบัญชี' : 'เพิ่มบัญชีผู้ใช้งาน'}</h3><button type="button" onclick="closeModal()" class="text-slate-400" aria-label="ปิด"><i class="fa-solid fa-xmark"></i></button></div>
  <form id="system-user-form" class="space-y-3 text-sm" novalidate>
    <div class="grid sm:grid-cols-2 gap-3">
      <div><label class="block text-xs font-semibold mb-1" for="su-username">Username *</label><input id="su-username" required maxlength="60" autocomplete="off" value="${esc(u ? u.username : '')}" class="w-full border rounded-xl p-2.5"></div>
      <div><label class="block text-xs font-semibold mb-1" for="su-name">ชื่อ-นามสกุล *</label><input id="su-name" required maxlength="120" value="${esc(u ? u.fullName : '')}" class="w-full border rounded-xl p-2.5"></div>
    </div>
    <div class="grid sm:grid-cols-2 gap-3">
      <div><label class="block text-xs font-semibold mb-1" for="su-role">บทบาท (สิทธิ์) *</label>
        <select id="su-role" class="w-full border rounded-xl p-2.5" ${self ? 'disabled' : ''}>${ROLE_OPTIONS.filter(([r]) => r !== 'member').map(([r, l]) => `<option value="${r}" ${u && u.role === r ? 'selected' : ''}>${l}</option>`).join('')}</select>
        ${self ? '<p class="text-[11px] text-slate-400 mt-1">เปลี่ยนบทบาทของตัวเองไม่ได้</p>' : ''}</div>
      ${positionFieldHtml(u ? u.position : '', 'su')}
    </div>
    <div id="su-role-help" class="text-[11px] text-slate-500 bg-slate-50 rounded-xl p-2.5"></div>
    ${u ? `<label class="flex items-center gap-2 text-sm"><input type="checkbox" id="su-active" ${u.active ? 'checked' : ''} ${self ? 'disabled' : ''}> เปิดใช้งานบัญชีนี้</label>`
      : `<div class="grid sm:grid-cols-2 gap-3"><div><label class="block text-xs font-semibold mb-1" for="su-password">รหัสผ่านเริ่มต้น * (อย่างน้อย 6 ตัว)</label><input id="su-password" type="password" minlength="6" autocomplete="new-password" class="w-full border rounded-xl p-2.5"></div>
         <div><label class="block text-xs font-semibold mb-1" for="su-password2">ยืนยันรหัสผ่าน *</label><input id="su-password2" type="password" minlength="6" autocomplete="new-password" class="w-full border rounded-xl p-2.5"></div></div>`}
    <div class="flex justify-end gap-2 pt-1"><button type="button" onclick="closeModal()" class="border px-4 py-2 rounded-xl text-xs">ยกเลิก</button><button type="submit" class="bg-theme-primary text-white px-4 py-2 rounded-xl text-xs font-semibold">${u ? 'บันทึกการแก้ไข' : 'สร้างบัญชี'}</button></div>
  </form></div>`, 'max-w-lg');
  const help = { admin: 'แอดมิน: ทำได้ทุกอย่าง รวมถึงตั้งค่าระบบ แก้ไขข้อมูลการเงิน และกู้คืนข้อมูล', treasurer: 'เหรัญญิก: ดูการเงินทั้งหมด ตรวจสลิป รับเงินสด บันทึกนำส่ง/รายรับ-จ่าย/กระทบยอด',
    collector: 'ผู้เก็บเงิน: เห็นเฉพาะหน้าเก็บเงิน รับชำระเงินสดได้อย่างเดียว', staff: 'ผู้ออกบิล: จดมิเตอร์และออกบิล (รับเงินสดได้เมื่อแอดมินเปิดสิทธิ์ในหน้าเปิด/ปิดระบบ)' };
  const roleSel = document.getElementById('su-role');
  const posSel = document.getElementById('su-position');
  const showHelp = () => { document.getElementById('su-role-help').textContent = help[roleSel.value] || ''; };
  roleSel.addEventListener('change', () => { showHelp(); if (!u && !posSel.value) posSel.value = ROLE_DEFAULT_POSITION[roleSel.value] || ''; });
  showHelp();
  if (!u && !posSel.value) posSel.value = ROLE_DEFAULT_POSITION[roleSel.value] || '';
  document.getElementById('system-user-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    const data = { username: document.getElementById('su-username').value.trim(), full_name: document.getElementById('su-name').value.trim(),
      role: roleSel.value, position: readPosition('su') };
    if (!data.username || !data.full_name) { showToast('กรุณากรอก Username และชื่อ-นามสกุล', 'error'); return; }
    if (u) { data.user_id = u.id; data.status = document.getElementById('su-active').checked ? 'active' : 'inactive'; }
    else {
      const p1 = document.getElementById('su-password').value, p2 = document.getElementById('su-password2').value;
      if (p1.length < 6) { showToast('รหัสผ่านต้องมีอย่างน้อย 6 ตัวอักษร', 'error'); return; }
      if (p1 !== p2) { showToast('รหัสผ่านทั้งสองช่องไม่ตรงกัน', 'error'); return; }
      data.password = p1;
    }
    await waterApiRequest('saveUser', { data });
    closeModal(); showToast(u ? 'บันทึกการแก้ไขบัญชีแล้ว' : 'เพิ่มบัญชีผู้ใช้งานแล้ว', 'success');
    await loadAppData();
  });
}
async function deleteSystemUser(id) {
  if (!isRole('admin')) return;
  const user = appState.users.find((u) => u.id === id); if (!user) return;
  if (!confirm('ยืนยันลบบัญชี ' + user.username + '?\n(กู้คืนได้ที่ ตั้งค่า → สำรอง / กู้คืนข้อมูล)')) return;
  await waterApiRequest('deleteUser', { id });
  showToast('ลบบัญชีผู้ใช้งานแล้ว', 'success');
  await loadAppData();
}

/* ---------- 3) หน้าผู้เก็บเงิน ---------- */
let collectState = { q: '', cycle: 'all' };
function myCashSummary() {
  const name = currentUser.fullName;
  const mine = appState.bills.filter((b) => b.status === 'ชำระแล้ว' && b.paymentMethod === 'เงินสด' && b.collectedBy === name);
  const collected = sumBy(mine, (b) => b.totalAmount);
  const remitted = sumBy((appState.remittances || []).filter((r) => r.collectorName === name && r.status === 'รับยอดแล้ว'), (r) => r.amount);
  const today = new Date().toLocaleDateString('th-TH');
  const todayStr = (() => { const d = new Date(); return ('0' + d.getDate()).slice(-2) + '/' + ('0' + (d.getMonth() + 1)).slice(-2) + '/' + d.getFullYear(); })();
  const todays = mine.filter((b) => String(b.paidDate).startsWith(todayStr) || String(b.paidDate).startsWith(today));
  return { mine, collected, remitted, holding: Math.max(0, +(collected - remitted).toFixed(2)), todays };
}
function renderCollectView(container) {
  if (!canCollectCash()) {
    container.innerHTML = sectionCard('<p class="text-sm text-slate-600"><i class="fa-solid fa-lock mr-1"></i>บัญชีนี้ยังไม่มีสิทธิ์รับเงิน (แอดมินเปิดสิทธิ์ผู้ออกบิลรับเงินได้ที่ ตั้งค่า → เปิด/ปิดระบบ)</p>');
    return;
  }
  const s = myCashSummary();
  const open = appState.bills.filter((b) => b.status !== 'ชำระแล้ว');
  const cycles = [...new Set(open.map((b) => normMonth(b.billingMonth)))].sort((a, b) => cycleNumOf(b) - cycleNumOf(a));
  container.innerHTML = `
    <div class="grid grid-cols-2 lg:grid-cols-4 gap-3 sm:gap-4">
      ${kpiCard({ label: 'เก็บเงินสดวันนี้', value: formatMoney(sumBy(s.todays, (b) => b.totalAmount)) + ' ฿', sub: s.todays.length + ' บิล', icon: 'fa-calendar-day', tone: 'emerald' })}
      ${kpiCard({ label: 'เงินสดที่ถืออยู่ (ยังไม่นำส่ง)', value: formatMoney(s.holding) + ' ฿', sub: 'นำส่งเหรัญญิกแล้ว ' + formatMoney(s.remitted) + ' ฿', icon: 'fa-wallet', tone: s.holding > 0 ? 'amber' : 'slate' })}
      ${kpiCard({ label: 'บิลรอเก็บเงิน', value: open.filter((b) => b.status === 'รอชำระเงิน').length + ' บิล', sub: formatMoney(sumBy(open.filter((b) => b.status === 'รอชำระเงิน'), (b) => b.totalAmount)) + ' ฿', icon: 'fa-clock', tone: 'blue' })}
      ${kpiCard({ label: 'เก็บได้ทั้งหมด (ของฉัน)', value: formatMoney(s.collected) + ' ฿', sub: s.mine.length + ' บิล', icon: 'fa-sack-dollar', tone: 'theme' })}
    </div>
    ${sectionCard(`
      <div class="flex flex-col sm:flex-row gap-2 sm:items-center sm:justify-between mb-3">
        <h2 class="font-bold text-base text-slate-800"><i class="fa-solid fa-hand-holding-dollar text-theme-primary mr-1"></i>รับชำระเงินสด</h2>
        <div class="flex gap-2">
          <input id="collect-q" type="search" value="${esc(collectState.q)}" oninput="collectState.q=this.value.trim().toLowerCase();paintCollectList()" placeholder="ค้นหาบ้านเลขที่ / ชื่อ" class="border border-slate-300 rounded-xl px-3 py-2 text-sm w-full sm:w-64" aria-label="ค้นหาบ้าน">
          <select id="collect-cycle" onchange="collectState.cycle=this.value;paintCollectList()" class="border border-slate-300 rounded-xl px-3 py-2 text-sm" aria-label="รอบบิล"><option value="all">ทุกรอบ</option>${cycles.map((c) => `<option value="${c}" ${collectState.cycle === c ? 'selected' : ''}>${esc(cycleLabel(c))}</option>`).join('')}</select>
        </div>
      </div>
      <p class="text-[11px] text-slate-500 mb-3">กดชื่อบ้านเพื่อรับเงินสด ระบบออกใบเสร็จทันที เงินสดที่รับจะอยู่ในชื่อคุณจนกว่าเหรัญญิกบันทึกรับยอดนำส่ง</p>
      <div id="collect-list" class="grid gap-2 sm:grid-cols-2"></div>`)}
    ${sectionCard(`<h3 class="font-bold text-sm text-slate-800 mb-2">รายการที่ฉันรับเงินล่าสุด</h3>
      ${s.mine.length ? `<ul class="divide-y divide-slate-100">${sortBillsDesc(s.mine).slice(0, 15).map((b) => `<li class="py-2 flex items-center justify-between gap-3 text-sm">
        <span class="min-w-0"><b class="text-theme-primary">${esc(b.houseNo)}</b> ${esc(b.memberName)}<span class="block text-[11px] text-slate-400">รอบ ${esc(cycleLabel(normMonth(b.billingMonth)))} · ${esc(b.paidDate)}</span></span>
        <span class="shrink-0 flex items-center gap-2"><b>${formatMoney(b.totalAmount)} ฿</b><button type="button" onclick="openReceiptModal('${esc(b.billId)}')" class="px-2.5 py-1.5 rounded-lg bg-slate-800 text-white text-xs">ใบเสร็จ</button></span></li>`).join('')}</ul>`
        : '<p class="text-sm text-slate-400">ยังไม่มีรายการ</p>'}`)}`;
  paintCollectList();
}
function paintCollectList() {
  const el = document.getElementById('collect-list'); if (!el) return;
  let list = appState.bills.filter((b) => b.status !== 'ชำระแล้ว');
  if (collectState.cycle !== 'all') list = list.filter((b) => normMonth(b.billingMonth) === collectState.cycle);
  if (collectState.q) list = list.filter((b) => [b.houseNo, b.memberName, b.billId].some((v) => String(v).toLowerCase().includes(collectState.q)));
  list = [...list].sort((a, b) => String(a.houseNo).localeCompare(String(b.houseNo), 'th', { numeric: true }) || cycleNumOf(a.billingMonth) - cycleNumOf(b.billingMonth));
  el.innerHTML = list.length ? list.slice(0, 200).map((b) => {
    const pending = b.status === 'รอตรวจสอบ';
    const blocked = pending && !['admin', 'treasurer'].includes(currentUser.role);
    return `<button type="button" ${blocked ? 'disabled' : `onclick="openCashReceiveModal('${esc(b.billId)}')"`} class="unbilled-row text-left ${blocked ? 'opacity-60' : ''}">
      <span class="font-bold text-theme-primary text-base">${esc(b.houseNo)}</span>
      <span class="min-w-0"><span class="block text-sm text-slate-700 truncate">${esc(b.memberName)}</span><span class="block text-[11px] text-slate-400">รอบ ${esc(cycleLabel(normMonth(b.billingMonth)))}${pending ? ' · แจ้งโอนแล้ว รอตรวจสลิป' : ''}</span></span>
      <b class="text-slate-800 shrink-0">${formatMoney(b.totalAmount)} ฿</b></button>`;
  }).join('') : '<p class="text-sm text-emerald-600 sm:col-span-2 py-3"><i class="fa-solid fa-circle-check mr-1"></i>ไม่มีบิลค้างชำระตามเงื่อนไขนี้</p>';
}

/* ---------- 4) เปิด/ปิดระบบ ---------- */
function renderSystemSettingsView(container) {
  if (!isRole('admin')) { container.innerHTML = '<p class="p-6">ไม่มีสิทธิ์เข้าถึง</p>'; return; }
  const s = appSettings();
  const key = nowCycle().m + '/' + nowCycle().y;
  const billed = billsByHouse(key).size, total = appState.members.filter((m) => m.active !== false).length;
  container.innerHTML = `
    <div class="grid gap-4 lg:grid-cols-2">
      ${sectionCard(`<h2 class="font-bold text-base text-slate-800 border-b pb-2"><i class="fa-solid fa-money-bill-wave text-emerald-600 mr-1"></i>การรับชำระเงิน</h2>
        <div class="divide-y">
          ${switchHtml('sw-transfer', s.transferEnabled, 'รับชำระด้วยการโอน', 'ปิดเมื่อต้องการให้ชำระด้วยเงินสดเท่านั้น ผู้ใช้น้ำจะแจ้งโอน/แนบสลิปไม่ได้ทันที (สลิปที่แจ้งไว้แล้วยังตรวจได้ตามปกติ)')}
          ${switchHtml('sw-biller-collect', s.billerCanCollect, 'ผู้ออกบิลรับเงินสดได้', 'ปิด = แยกหน้าที่ ผู้ออกบิลจดมิเตอร์/ออกบิลอย่างเดียว ผู้เก็บเงินเป็นผู้รับเงิน (แนะนำ)')}
        </div>`)}
      ${sectionCard(`<h2 class="font-bold text-base text-slate-800 border-b pb-2"><i class="fa-solid fa-file-invoice text-theme-primary mr-1"></i>การออกบิล</h2>
        <div class="divide-y">
          ${switchHtml('sw-billing', s.billingEnabled, 'เปิดการออกบิล', 'ปิดเพื่อหยุดการออกบิลใหม่ทั้งหมด (เช่น ระหว่างตรวจสอบอัตราค่าน้ำหรือปิดงบ)')}
          ${switchHtml('sw-autoclose', s.billingAutoClose, 'ปิดรอบบิลอัตโนมัติเมื่อออกครบ', 'เมื่อออกบิลครบทุกหลังในรอบเดือนนั้น ระบบจะปิดรอบให้ทันที ออกบิลซ้ำหรือเพิ่มในรอบนั้นไม่ได้จนกว่าแอดมินเปิดรอบ')}
        </div>
        <div class="mt-3 bg-slate-50 rounded-xl p-3 text-sm">
          <div class="flex justify-between"><span>รอบปัจจุบัน ${esc(cycleLabel(key))}</span><span>ออกบิลแล้ว <b>${billed}</b> / ${total} หลัง</span></div>
          <div class="mt-2 flex flex-wrap gap-2">${isCycleClosed(key)
            ? `<button type="button" onclick="toggleCycleClosed('${key}', false)" class="px-3 py-1.5 rounded-lg bg-emerald-600 text-white text-xs font-semibold">เปิดรอบ ${esc(cycleLabel(key))} อีกครั้ง</button>`
            : `<button type="button" onclick="toggleCycleClosed('${key}', true)" class="px-3 py-1.5 rounded-lg bg-slate-800 text-white text-xs font-semibold">ปิดรอบ ${esc(cycleLabel(key))} ทันที</button>`}</div>
        </div>
        <div class="mt-3"><h3 class="text-xs font-semibold text-slate-600 mb-1">รอบบิลที่ปิดแล้ว</h3>
          ${s.closedCycles.length ? `<ul class="divide-y text-sm">${[...s.closedCycles].sort((a, b) => cycleNumOf(b) - cycleNumOf(a)).map((c) => `<li class="py-2 flex items-center justify-between"><span><i class="fa-solid fa-lock text-slate-400 mr-1"></i>${esc(cycleLabel(c))}</span><button type="button" onclick="toggleCycleClosed('${esc(c)}', false)" class="text-xs text-theme-primary font-semibold">เปิดรอบอีกครั้ง</button></li>`).join('')}</ul>` : '<p class="text-sm text-slate-400">ยังไม่มี</p>'}
        </div>`)}
    </div>`;
  const bind = (id, key, confirmOff) => document.getElementById(id).addEventListener('click', async (e) => {
    const btn = e.currentTarget, next = btn.getAttribute('aria-checked') !== 'true';
    if (!next && confirmOff && !confirm(confirmOff)) return;
    const res = await waterApiRequest('saveSettings', { settings: { [key]: next } }, '', { busyButton: btn });
    appState.settings = mapSettings(res.settings);
    showToast('บันทึกการตั้งค่าแล้ว มีผลกับทุกเครื่องทันที', 'success');
    renderSystemSettingsView(container); renderSidebarMenu(); if (typeof renderBottomNav === 'function') renderBottomNav();
  });
  bind('sw-transfer', 'transfer_enabled', 'ปิดรับชำระด้วยการโอน?\nผู้ใช้น้ำจะชำระได้เฉพาะเงินสดจนกว่าจะเปิดอีกครั้ง');
  bind('sw-biller-collect', 'biller_can_collect');
  bind('sw-billing', 'billing_enabled', 'ปิดการออกบิลทั้งหมด?\nผู้ออกบิลจะออกบิลใหม่ไม่ได้จนกว่าจะเปิดอีกครั้ง');
  bind('sw-autoclose', 'billing_auto_close');
}
async function toggleCycleClosed(cycle, closed) {
  if (!confirm((closed ? 'ปิด' : 'เปิด') + 'รอบบิล ' + cycleLabel(cycle) + '?')) return;
  const res = await waterApiRequest('setCycleClosed', { cycle, closed });
  appState.settings = mapSettings(res.settings);
  showToast(closed ? 'ปิดรอบบิลแล้ว' : 'เปิดรอบบิลแล้ว', 'success');
  rerender();
}

/* แถบสถานะในหน้าจดมิเตอร์: ปิดออกบิล / รอบปิดแล้ว → ปิดปุ่มบันทึก */
function paintBillingGate() {
  const slot = document.getElementById('billing-gate-slot');
  const form = document.getElementById('create-bill-form');
  if (!slot && !form) return;
  let gate = document.getElementById('billing-gate');
  if (!gate) { gate = document.createElement('div'); gate.id = 'billing-gate'; if (slot) slot.appendChild(gate); else form.parentNode.insertBefore(gate, form); }
  const s = appSettings(), key = currentCycleKey();
  const msg = billingGateMessage();
  gate.className = msg ? 'mt-3 rounded-xl bg-amber-50 border border-amber-200 text-amber-800 text-xs p-3' : '';
  gate.innerHTML = msg ? '<i class="fa-solid fa-lock mr-1"></i>' + esc(msg) + (isRole('admin') ? ' · <button type="button" class="underline font-semibold" onclick="navigateTo(\'set-system\')">ไปที่เปิด/ปิดระบบ</button>' : '') : '';
  const submit = form && form.querySelector('button[type="submit"]');
  if (submit) submit.disabled = !!msg;
  document.querySelectorAll('#entry-table .qe-input').forEach((i) => { i.disabled = !!msg; });
}
function billingGateMessage() {
  const s = appSettings(), key = currentCycleKey();
  return !s.billingEnabled ? 'ผู้ดูแลระบบปิดการออกบิลอยู่ในขณะนี้' : isCycleClosed(key) ? 'รอบบิล ' + cycleLabel(key) + ' ปิดแล้ว ออกบิลเพิ่มไม่ได้' : '';
}

/* ---------- จดมิเตอร์แบบตาราง (desktop): พิมพ์เลข → Enter → ไปบ้านถัดไปทันที ----------
   - ↑/↓ เลื่อนบ้าน, Enter บันทึก, Esc ล้างช่อง
   - ใช้น้ำสูงผิดปกติ: เตือนในแถว แล้วกด Enter อีกครั้งเพื่อยืนยัน (ไม่มีหน้าต่างเด้ง)
   - บ้านที่เพิ่งออกบิลยังแสดงในตาราง (เป็นสีเขียว) จนกว่าจะเปลี่ยนรอบ → ตำแหน่งแถวไม่กระโดด */
const BILL_MODE_KEY = 'water_bill_entry_mode';
const quickDone = new Map();          // memberId → bill ที่ออกในหน้านี้
const quickSaving = new Set();
let quickFilter = '';
function billEntryMode() {
  if (!window.matchMedia('(min-width: 1024px)').matches) return 'single';   // มือถือ/แท็บเล็ตใช้แบบทีละบ้านเสมอ
  let m = '';
  try { m = localStorage.getItem(BILL_MODE_KEY) || ''; } catch (e) { /* ignore */ }
  if (m === 'table' || m === 'single') return m;
  return 'single';   // ค่าเริ่มต้น: ทีละบ้าน (แผงจดมิเตอร์อยู่ซ้าย) — สลับเป็นตารางได้และระบบจำไว้
}
function setBillEntryMode(mode, initial) {
  if (!initial) { try { localStorage.setItem(BILL_MODE_KEY, mode); } catch (e) { /* ignore */ } }
  const table = document.getElementById('entry-table'), single = document.getElementById('entry-single');
  if (!table || !single) return;
  table.hidden = mode !== 'table';
  single.hidden = mode === 'table';
  single.classList.toggle('grid', mode !== 'table');
  ['table', 'single'].forEach((m) => {
    const b = document.getElementById('mode-' + m);
    if (b) { b.classList.toggle('is-active', m === mode); b.setAttribute('aria-pressed', String(m === mode)); }
  });
  if (mode === 'table') { paintQuickEntry(); if (!initial) focusQuickRow(); }
}
function quickRows() {
  const key = currentCycleKey(), map = billsByHouse(key);
  const members = [...appState.members].filter((m) => m.active !== false)
    .sort((a, b) => String(a.houseNo).localeCompare(String(b.houseNo), 'th', { numeric: true }));
  return members.filter((m) => !map.has(String(m.houseNo).trim()) || quickDone.has(m.id));
}
function paintQuickEntry() {
  const box = document.getElementById('entry-table');
  if (!box || box.hidden) return;
  // เก็บค่าที่กำลังพิมพ์ไว้ (ข้อมูลรีเฟรชจากเครื่องอื่นต้องไม่ลบเลขที่กรอกค้างอยู่)
  const typed = {};
  box.querySelectorAll('.qe-input').forEach((i) => { if (i.value !== '') typed[i.dataset.id] = i.value; });
  const active = document.activeElement && document.activeElement.classList.contains('qe-input') ? document.activeElement.dataset.id : '';
  const r = rateForCycle(currentCycleKey()), gated = !!billingGateMessage();
  const rows = quickRows();
  const pending = rows.filter((m) => !quickDone.has(m.id)).length;
  const q = quickFilter.trim().toLowerCase();
  const shown = q ? rows.filter((m) => [m.houseNo, m.fullName].some((v) => String(v).toLowerCase().includes(q))) : rows;
  box.innerHTML = `
    <header class="p-4 border-b border-slate-100 flex flex-wrap items-center gap-3 justify-between">
      <div><h2 class="font-bold text-base text-slate-800">รอจดมิเตอร์ <span class="text-slate-400 font-normal">(${pending} หลัง)</span></h2>
        <p class="text-xs text-slate-500 mt-0.5">พิมพ์เลขมิเตอร์แล้วกด <kbd class="kbd">Enter</kbd> ระบบออกบิลและไปบ้านถัดไปให้ทันที · <kbd class="kbd">↑</kbd><kbd class="kbd">↓</kbd> เลื่อนบ้าน · <kbd class="kbd">Esc</kbd> ล้างช่อง</p></div>
      <div class="flex items-center gap-3">
        <span class="text-xs text-slate-500">อัตรารอบนี้ <b class="text-slate-700">${Number(r.pricePerUnit || 0)} บาท/หน่วย</b> + ค่าบริการ ${formatMoney(Number(r.serviceFee || 0) + Number(r.meterFee || 0))} บาท${Number(r.vatPercent) ? ' · VAT ' + Number(r.vatPercent) + '%' : ''}</span>
        <input id="qe-search" type="search" value="${esc(quickFilter)}" oninput="quickFilter=this.value;paintQuickEntry();document.getElementById('qe-search').focus()" placeholder="ค้นหาบ้านเลขที่/ชื่อ" aria-label="ค้นหาบ้านในตาราง" class="border border-slate-300 rounded-xl px-3 py-2 text-sm w-52">
      </div>
    </header>
    ${shown.length ? `<div class="qe-scroll"><table class="qe-table w-full text-sm">
      <thead><tr><th class="w-24">บ้านเลขที่</th><th>ชื่อ-นามสกุล</th><th class="text-right w-28">มิเตอร์ครั้งก่อน</th><th class="w-40">มิเตอร์ครั้งนี้</th><th class="text-right w-20">หน่วย</th><th class="text-right w-28">ยอดเงิน</th><th class="w-64">สถานะ</th></tr></thead>
      <tbody>${shown.map((m) => quickRowHtml(m, typed[m.id], gated)).join('')}</tbody></table></div>`
      : `<p class="p-6 text-sm ${rows.length ? 'text-slate-400' : 'text-emerald-600'}">${rows.length ? 'ไม่พบบ้านที่ตรงกับคำค้นหา' : '<i class="fa-solid fa-circle-check mr-1"></i>ออกบิลครบทุกหลังของรอบนี้แล้ว'}</p>`}`;
  if (active) { const el = box.querySelector(`.qe-input[data-id="${CSS.escape(active)}"]`); if (el) { el.focus({ preventScroll: true }); el.setSelectionRange(el.value.length, el.value.length); } }
}
function quickRowHtml(m, typed, gated) {
  const done = quickDone.get(m.id);
  if (done) {
    return `<tr class="qe-row is-done" data-id="${esc(m.id)}"><td class="font-bold text-theme-primary">${esc(m.houseNo)}</td><td>${esc(m.fullName)}</td>
      <td class="text-right font-mono text-slate-500">${done.prevMeter}</td><td class="font-mono font-bold">${done.currMeter}</td>
      <td class="text-right font-mono">${done.units}</td><td class="text-right font-semibold">${formatMoney(done.totalAmount)}</td>
      <td><span class="text-emerald-700 text-xs font-semibold"><i class="fa-solid fa-circle-check"></i> ออกบิลแล้ว</span>
        <button type="button" onclick="openReceiptModal('${esc(done.billId)}')" class="ml-2 text-xs text-theme-primary underline">ใบแจ้งหนี้</button></td></tr>`;
  }
  return `<tr class="qe-row" data-id="${esc(m.id)}"><td class="font-bold text-theme-primary">${esc(m.houseNo)}</td><td>${esc(m.fullName)}</td>
    <td class="text-right font-mono text-slate-500">${m.lastMeter}</td>
    <td><input class="qe-input" data-id="${esc(m.id)}" type="text" inputmode="numeric" autocomplete="off" value="${esc(typed || '')}" ${gated ? 'disabled' : ''}
      aria-label="เลขมิเตอร์ครั้งนี้ บ้าน ${esc(m.houseNo)}" onkeydown="onQuickKey(event)" oninput="onQuickInput(this)"></td>
    <td class="text-right font-mono qe-units">${typed ? quickPreview(m, typed).units : '–'}</td><td class="text-right qe-total">${typed ? quickPreview(m, typed).total : '–'}</td>
    <td class="qe-msg text-xs" aria-live="polite"></td></tr>`;
}
function quickPreview(m, raw) {
  const curr = Number(String(raw).replace(/,/g, ''));
  if (raw === '' || !isFinite(curr)) return { units: '–', total: '–' };
  const prev = Number(m.lastMeter || 0);
  if (curr < prev) return { units: '–', total: '–' };
  return { units: curr - prev, total: formatMoney(previewBillTotal(prev, curr, rateForCycle(currentCycleKey()))) };
}
function onQuickInput(input) {
  const row = input.closest('tr'), m = appState.members.find((x) => x.id === input.dataset.id);
  if (!row || !m) return;
  input.value = input.value.replace(/[^\d.,]/g, '');
  const p = quickPreview(m, input.value);
  row.querySelector('.qe-units').textContent = p.units;
  row.querySelector('.qe-total').textContent = p.total;
  delete row.dataset.warned;
  const curr = Number(input.value.replace(/,/g, ''));
  setQuickMsg(row, input.value !== '' && curr < Number(m.lastMeter || 0) ? 'error' : '', input.value !== '' && curr < Number(m.lastMeter || 0) ? 'น้อยกว่ามิเตอร์ครั้งก่อน' : '');
}
function setQuickMsg(row, tone, text) {
  const cell = row.querySelector('.qe-msg');
  row.classList.toggle('is-error', tone === 'error');
  row.classList.toggle('is-warn', tone === 'warn');
  if (cell) cell.innerHTML = text ? `<span class="${tone === 'error' ? 'text-red-600' : tone === 'warn' ? 'text-amber-700' : 'text-slate-500'}">${tone === 'busy' ? '<span class="loading-spinner" aria-hidden="true"></span> ' : ''}${esc(text)}</span>` : '';
}
function quickInputs() { return [...document.querySelectorAll('#entry-table .qe-input')]; }
function focusQuickRow(memberId) {
  const inputs = quickInputs();
  const target = memberId ? inputs.find((i) => i.dataset.id === memberId) : inputs.find((i) => !i.disabled);
  if (target) { target.focus(); target.closest('tr').scrollIntoView({ block: 'nearest' }); }
}
function moveQuick(from, step) {
  const inputs = quickInputs(), i = inputs.indexOf(from);
  const next = inputs[i + step];
  if (next) { next.focus(); next.select(); next.closest('tr').scrollIntoView({ block: 'nearest' }); }
}
function onQuickKey(e) {
  const input = e.target;
  if (e.key === 'ArrowDown') { e.preventDefault(); moveQuick(input, 1); }
  else if (e.key === 'ArrowUp') { e.preventDefault(); moveQuick(input, -1); }
  else if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); input.value = ''; onQuickInput(input); }
  else if (e.key === 'Enter') { e.preventDefault(); saveQuickRow(input); }
}
async function saveQuickRow(input) {
  const row = input.closest('tr'), id = input.dataset.id;
  const m = appState.members.find((x) => x.id === id);
  if (!m || quickSaving.has(id)) return;
  const raw = input.value.replace(/,/g, '').trim();
  if (raw === '') { moveQuick(input, 1); return; }                 // ช่องว่าง + Enter = ข้ามบ้านนี้ไปก่อน
  const curr = Number(raw), prev = Number(m.lastMeter || 0);
  if (!isFinite(curr) || curr < prev) { setQuickMsg(row, 'error', 'ต้องไม่น้อยกว่า ' + prev); input.select(); return; }
  const units = curr - prev;
  if (isUnusualUsage(m, units) && row.dataset.warned !== raw) {
    row.dataset.warned = raw;
    setQuickMsg(row, 'warn', 'ใช้ ' + units + ' หน่วย สูงผิดปกติ ตรวจแล้วกด Enter อีกครั้ง');
    return;
  }
  quickSaving.add(id);
  input.readOnly = true;
  setQuickMsg(row, 'busy', 'กำลังออกบิล…');
  moveQuick(input, 1);                                            // ไปบ้านถัดไปทันที ไม่ต้องรอเซิร์ฟเวอร์
  const result = await createBillForMember(m, curr);
  quickSaving.delete(id);
  if (!result.ok) {
    input.readOnly = false;
    setQuickMsg(row, 'error', result.message);
    if (result.already) showToast(`บ้าน ${m.houseNo} ${result.message}`, 'info');
    return;
  }
  quickDone.set(id, result.bill);
  const fresh = document.createElement('tbody');
  fresh.innerHTML = quickRowHtml(m, '', false);
  row.replaceWith(fresh.firstElementChild);
  paintBillingCycle(false);   // อัปเดตแถบความคืบหน้า/รายการ (ค่าที่กำลังพิมพ์และโฟกัสถูกเก็บไว้)
}
function updateQuickHeader() {
  const h = document.querySelector('#entry-table h2 span');
  if (h) h.textContent = '(' + quickRows().filter((m) => !quickDone.has(m.id)).length + ' หลัง)';
}

/* ---------- 5) อัตราค่าน้ำตามรอบ ---------- */
/* ข้อมูลรอบสำหรับหน้าอัตรา: รอบแรกที่ยังตั้ง/แก้อัตราได้ = รอบถัดจากรอบล่าสุดที่ออกบิลแล้ว */
function rateContext() {
  const nowKey = nowCycle().m + '/' + nowCycle().y, nowN = cycleNumOf(nowKey);
  const latest = latestBilledCycleNum();
  const minN = latest ? nextCycleNum(latest) : nowN;
  return { nowKey, nowN, latest, minN, current: rateForCycle(nowKey) };
}
function rateLocked(r, ctx) { return !r.id || r.id === 'LEGACY' || (ctx.latest && cycleNumOf(r.effectiveCycle) <= ctx.latest); }
function rateExample(r) { return formatMoney(previewBillTotal(0, 10, r)); }
function rateValuesHtml(r) {
  const cell = (label, value) => `<div class="min-w-0"><div class="text-[11px] text-slate-500">${label}</div><div class="fit-money font-bold text-slate-800">${value}</div></div>`;
  return `<div class="grid grid-cols-2 sm:grid-cols-4 gap-x-4 gap-y-2">
    ${cell('ค่าน้ำ/หน่วย', formatMoney(r.pricePerUnit) + ' ฿')}${cell('ค่าบริการ', formatMoney(r.serviceFee) + ' ฿')}
    ${cell('ค่ารักษามิเตอร์', formatMoney(r.meterFee) + ' ฿')}${cell('VAT', Number(r.vatPercent) + '%')}</div>`;
}
let rateEditing = null;   // { id?: string, base: rate, effective: 'MM/YYYY', note } — null = ตั้งอัตราใหม่จากอัตราปัจจุบัน

function renderRatesMasterView(container) {
  if (!isRole('admin')) { container.innerHTML = '<p class="p-6">ไม่มีสิทธิ์เข้าถึง</p>'; return; }
  const ctx = rateContext();
  const sched = [...(appState.rateSchedule || [])].sort((a, b) => cycleNumOf(b.effectiveCycle) - cycleNumOf(a.effectiveCycle));
  const status = (r) => {
    const n = cycleNumOf(r.effectiveCycle);
    if (r === ctx.current || (r.id && r.id === ctx.current.id)) return '<span class="px-2 py-0.5 rounded-full bg-emerald-100 text-emerald-700 text-[11px] font-semibold whitespace-nowrap">ใช้อยู่ตอนนี้</span>';
    if (n > ctx.nowN) return '<span class="px-2 py-0.5 rounded-full bg-blue-100 text-blue-700 text-[11px] font-semibold whitespace-nowrap">รอเริ่มใช้</span>';
    return '<span class="px-2 py-0.5 rounded-full bg-slate-100 text-slate-500 text-[11px] font-semibold whitespace-nowrap">เคยใช้</span>';
  };
  container.innerHTML = `
    <div class="grid gap-4 lg:grid-cols-12 items-start">
      <div class="lg:col-span-5 space-y-4 min-w-0">
        ${sectionCard(`<div class="flex items-start justify-between gap-3">
            <div class="min-w-0"><div class="text-xs text-slate-500">อัตราที่ใช้กับรอบ ${esc(cycleLabel(ctx.nowKey))}</div>
              <div class="fit-money text-3xl font-extrabold text-theme-primary mt-1">${formatMoney(ctx.current.pricePerUnit)} <span class="text-base font-semibold">บาท/หน่วย</span></div></div>
            <button type="button" onclick="openRateEditor('${esc(ctx.current.id || '')}')" class="shrink-0 px-3 py-2 rounded-xl bg-theme-light text-theme-primary text-xs font-semibold"><i class="fa-solid fa-pen" aria-hidden="true"></i> แก้ไขอัตรา</button>
          </div>
          <div class="mt-3 pt-3 border-t border-slate-100">${rateValuesHtml(ctx.current)}</div>
          <p class="text-[11px] text-slate-400 mt-2">ตัวอย่าง: ใช้น้ำ 10 หน่วย = ${rateExample(ctx.current)} บาท</p>`)}
        <div id="rate-editor">${rateEditorHtml(ctx)}</div>
      </div>
      <div class="lg:col-span-7 min-w-0">
        ${sectionCard(`<div class="flex items-center justify-between gap-2 mb-3"><h2 class="font-bold text-base text-slate-800">ตารางอัตราค่าน้ำ</h2>
            <span class="text-[11px] text-slate-500">${ctx.latest ? 'ออกบิลล่าสุดรอบ ' + esc(cycleLabel(cycleFromNum(ctx.latest))) : 'ยังไม่มีบิล'}</span></div>
          <ul class="space-y-3">${sched.map((r) => {
            const locked = rateLocked(r, ctx);
            return `<li class="rounded-xl border ${rateEditing && rateEditing.id && rateEditing.id === r.id ? 'border-theme-primary ring-2 ring-theme-light' : 'border-slate-200'} p-3.5">
              <div class="flex flex-wrap items-center justify-between gap-2">
                <div class="flex items-center gap-2 min-w-0"><span class="font-semibold text-slate-800">${esc(r.effectiveCycle === '01/2500' ? 'อัตราเริ่มต้น' : 'เริ่มรอบ ' + cycleLabel(r.effectiveCycle))}</span>${status(r)}</div>
                <div class="flex items-center gap-1.5">
                  <button type="button" onclick="openRateEditor('${esc(r.id || '')}')" class="px-2.5 py-1.5 rounded-lg bg-blue-50 text-blue-700 text-xs font-semibold"><i class="fa-solid fa-pen" aria-hidden="true"></i> แก้ไข</button>
                  ${locked ? '<span class="px-2 text-slate-300" title="ใช้กับบิลที่ออกแล้ว แก้ย้อนหลังไม่ได้"><i class="fa-solid fa-lock" aria-hidden="true"></i><span class="sr-only">ล็อก</span></span>'
                    : `<button type="button" onclick="deleteRate('${esc(r.id)}')" class="px-2.5 py-1.5 rounded-lg bg-red-50 text-red-700 text-xs font-semibold">ลบ</button>`}
                </div>
              </div>
              <div class="mt-2.5">${rateValuesHtml(r)}</div>
              ${r.note || r.createdBy ? `<p class="text-[11px] text-slate-400 mt-2 break-words">${esc(r.note || '')}${r.note && r.createdBy ? ' · ' : ''}${r.createdBy ? 'โดย ' + esc(r.createdBy) : ''}</p>` : ''}
            </li>`; }).join('')}</ul>`)}
      </div>
    </div>`;
  bindRateForm();
}

function rateEditorHtml(ctx) {
  const ed = rateEditing;
  const base = ed ? ed.base : ctx.current;
  const editingId = ed && ed.id ? ed.id : '';
  const options = [];
  for (let n = ctx.minN, i = 0; i < 24; i++, n = nextCycleNum(n)) options.push(cycleFromNum(n));
  const eff = ed ? ed.effective : options[0];
  if (eff && !options.includes(eff)) options.unshift(eff);
  const title = editingId ? 'แก้ไขอัตราที่เริ่มรอบ ' + cycleLabel(base.effectiveCycle) : ed ? 'แก้ไขอัตรา (มีผลรอบถัดไป)' : 'ตั้งอัตราใหม่ล่วงหน้า';
  const num = (id, label, value, extra = '') => `<div class="min-w-0"><label class="block text-xs font-semibold mb-1" for="${id}">${label}</label><input id="${id}" type="text" inputmode="decimal" autocomplete="off" value="${esc(value)}" oninput="previewRateForm()" ${extra} class="w-full border border-slate-300 rounded-xl p-2.5 tabular-nums"></div>`;
  return sectionCard(`<div class="flex items-center justify-between gap-2 border-b pb-2 mb-3">
      <h2 class="font-bold text-base text-slate-800 min-w-0">${esc(title)}</h2>
      ${ed ? '<button type="button" onclick="cancelRateEdit()" class="shrink-0 text-xs text-slate-500 underline">ยกเลิก</button>' : ''}</div>
    ${ed && ed.info ? `<p class="text-xs bg-amber-50 border border-amber-200 text-amber-800 rounded-lg p-2.5 mb-3"><i class="fa-solid fa-circle-info" aria-hidden="true"></i> ${esc(ed.info)}</p>` : ''}
    <form id="rate-form" class="space-y-3 text-sm" novalidate>
      <input type="hidden" id="rate-id" value="${esc(editingId)}">
      <div><label class="block text-xs font-semibold mb-1" for="rate-eff">เริ่มใช้ตั้งแต่รอบบิล *</label>
        <select id="rate-eff" class="w-full border border-slate-300 rounded-xl p-2.5">${options.map((c) => `<option value="${c}" ${c === eff ? 'selected' : ''}>${esc(cycleLabel(c))}</option>`).join('')}</select>
        <p class="text-[11px] text-slate-500 mt-1">${ctx.latest ? 'บิลที่ออกแล้วถึงรอบ ' + esc(cycleLabel(cycleFromNum(ctx.latest))) + ' จะไม่เปลี่ยนย้อนหลัง' : 'ยังไม่มีบิลในระบบ'}</p></div>
      <div class="grid grid-cols-2 gap-3">
        ${num('rate-unit', 'ค่าน้ำต่อหน่วย (บาท) *', base.pricePerUnit, 'required')}
        ${num('rate-vat', 'VAT (%)', base.vatPercent)}
        ${num('rate-svc', 'ค่าบริการ (บาท)', base.serviceFee)}
        ${num('rate-meter', 'ค่ารักษามิเตอร์ (บาท)', base.meterFee)}
      </div>
      <div><label class="block text-xs font-semibold mb-1" for="rate-note">หมายเหตุ / มติที่ประชุม</label><input id="rate-note" maxlength="200" value="${esc(ed && ed.note !== undefined ? ed.note : '')}" class="w-full border border-slate-300 rounded-xl p-2.5" placeholder="เช่น มติกรรมการ ครั้งที่ 5/2569"></div>
      <p id="rate-preview" class="text-xs text-slate-600 bg-slate-50 rounded-lg p-2.5"></p>
      <button type="submit" class="w-full bg-theme-primary hover:bg-theme-primary-hover text-white font-semibold py-2.5 rounded-xl">${editingId ? 'บันทึกการแก้ไข' : 'บันทึกอัตรา'}</button>
    </form>`);
}

function readRateForm() {
  const v = (id) => String(document.getElementById(id).value || '').replace(/,/g, '').trim();
  return { rate_id: document.getElementById('rate-id').value || '', effective_cycle: document.getElementById('rate-eff').value,
    price_per_unit: v('rate-unit'), service_fee: v('rate-svc') || '0', meter_fee: v('rate-meter') || '0', vat_percent: v('rate-vat') || '0',
    note: document.getElementById('rate-note').value.trim() };
}
function previewRateForm() {
  const d = readRateForm(), el = document.getElementById('rate-preview');
  if (!el) return;
  const bad = ['price_per_unit', 'service_fee', 'meter_fee', 'vat_percent'].some((k) => d[k] === '' || !isFinite(Number(d[k])) || Number(d[k]) < 0);
  el.textContent = bad ? 'กรุณากรอกตัวเลขตั้งแต่ 0 ขึ้นไป' : 'ตัวอย่าง: ใช้น้ำ 10 หน่วย = ' + rateExample({ pricePerUnit: Number(d.price_per_unit), serviceFee: Number(d.service_fee), meterFee: Number(d.meter_fee), vatPercent: Number(d.vat_percent) }) + ' บาท';
  el.className = 'text-xs rounded-lg p-2.5 ' + (bad ? 'bg-red-50 text-red-700' : 'bg-slate-50 text-slate-600');
}
function bindRateForm() {
  const form = document.getElementById('rate-form');
  if (!form) return;
  previewRateForm();
  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    const data = readRateForm();
    if (['price_per_unit', 'service_fee', 'meter_fee', 'vat_percent'].some((k) => data[k] === '' || !isFinite(Number(data[k])) || Number(data[k]) < 0)) { showToast('กรุณากรอกตัวเลขตั้งแต่ 0 ขึ้นไป', 'error'); return; }
    if (Number(data.vat_percent) > 30) { showToast('VAT ต้องไม่เกิน 30%', 'error'); return; }
    const msg = (data.rate_id ? 'บันทึกการแก้ไข' : 'ตั้ง') + 'อัตรา ' + data.price_per_unit + ' บาท/หน่วย เริ่มรอบ ' + cycleLabel(data.effective_cycle) + '?';
    if (!confirm(msg)) return;
    try {
      await waterApiRequest('saveRateSchedule', { data }, '', { busyButton: e.submitter });
    } catch (err) { if (err.code === 'RATE_CONFLICT') refreshSoon(); return; }
    rateEditing = null;
    showToast((data.rate_id ? 'แก้ไขอัตราแล้ว' : 'บันทึกอัตราใหม่แล้ว') + ' มีผลตั้งแต่รอบ ' + cycleLabel(data.effective_cycle), 'success');
    await loadAppData();
    rerender();
  });
}
/* แก้ไขอัตรา: ถ้ายังไม่มีบิลในรอบที่อัตรานี้มีผล → แก้ที่รายการเดิม
   ถ้าใช้กับบิลที่ออกแล้ว → แก้ย้อนหลังไม่ได้ จึงตั้งเป็นอัตราใหม่ที่เริ่มรอบถัดไป (ถ้ามีอัตราของรอบนั้นอยู่แล้วจะแก้รายการนั้นแทน) */
function openRateEditor(id) {
  const ctx = rateContext();
  const r = (appState.rateSchedule || []).find((x) => x.id === id) || ctx.current;
  if (!rateLocked(r, ctx)) {
    rateEditing = { id: r.id, base: r, effective: normMonth(r.effectiveCycle), note: r.note };
  } else {
    const target = cycleFromNum(ctx.minN);
    const existing = (appState.rateSchedule || []).find((x) => normMonth(x.effectiveCycle) === target);
    rateEditing = existing
      ? { id: existing.id, base: existing, effective: target, note: existing.note, info: 'อัตราเดิมใช้กับบิลที่ออกแล้ว จึงแก้อัตราที่เริ่มรอบ ' + cycleLabel(target) + ' แทน' }
      : { base: r, effective: target, note: '', info: 'อัตรานี้ใช้กับบิลที่ออกแล้ว แก้ย้อนหลังไม่ได้ — ค่าที่แก้จะเริ่มใช้ตั้งแต่รอบ ' + cycleLabel(target) + ' บิลเดิมไม่เปลี่ยน' };
  }
  rerender();
  const box = document.getElementById('rate-editor');
  if (box) { box.scrollIntoView({ block: 'start', behavior: 'smooth' }); setTimeout(() => { const i = document.getElementById('rate-unit'); if (i) i.focus({ preventScroll: true }); }, 300); }
}
function cancelRateEdit() { rateEditing = null; rerender(); }
async function deleteRate(id) {
  if (!confirm('ลบอัตรานี้? (รอบที่จะใช้อัตรานี้จะกลับไปใช้อัตราก่อนหน้า)')) return;
  await waterApiRequest('deleteRateSchedule', { rate_id: id });
  if (rateEditing && rateEditing.id === id) rateEditing = null;
  showToast('ลบอัตราแล้ว', 'success');
  await loadAppData();
  rerender();
}

/* ---------- 6) Admin แก้ไข/ลบข้อมูลการเงิน ---------- */
const FIN_TYPES = {
  remittance: { list: 'remittances', label: 'รายการรับเงินนำส่ง' },
  transaction: { list: 'otherTransactions', label: 'รายการรายรับ-รายจ่าย' },
  reconciliation: { list: 'reconciliations', label: 'ผลกระทบยอด' }
};
function finRowActions(type, rec) {
  let out = '';
  if (rec.attachmentId) out += `<button type="button" onclick="openAttachment('${esc(rec.attachmentId)}')" class="px-2 py-1 rounded-lg bg-slate-100 text-slate-700 text-xs" title="ดูเอกสารแนบ"><i class="fa-solid fa-paperclip"></i></button> `;
  if (isRole('admin')) out += `<button type="button" onclick="openFinanceEditModal('${type}','${esc(rec.id)}')" class="px-2 py-1 rounded-lg bg-blue-50 text-blue-700 text-xs">แก้ไข</button> <button type="button" onclick="deleteFinanceRecord('${type}','${esc(rec.id)}')" class="px-2 py-1 rounded-lg bg-red-50 text-red-700 text-xs">ลบ</button>`;
  return out;
}
function staffCollectorOptions(selected) {
  return appState.users.filter((u) => ['staff', 'admin', 'collector', 'treasurer'].includes(u.role))
    .map((u) => `<option value="${esc(u.fullName)}" ${u.fullName === selected ? 'selected' : ''}>${esc(u.fullName)} (${esc(getRoleLabel(u.role))})</option>`).join('');
}
function openFinanceEditModal(type, id) {
  if (!isRole('admin')) return;
  const rec = (appState[FIN_TYPES[type].list] || []).find((r) => r.id === id);
  if (!rec) return;
  const field = (fid, label, value, attrs = '') => `<div><label class="block text-xs font-semibold mb-1" for="${fid}">${label}</label><input id="${fid}" value="${esc(value)}" ${attrs} class="w-full border rounded-xl p-2.5"></div>`;
  let fields = field('fe-date', 'วันที่', rec.date, 'maxlength="40"');
  if (type === 'remittance') fields += `<div><label class="block text-xs font-semibold mb-1" for="fe-col">เจ้าหน้าที่ผู้นำส่ง</label><select id="fe-col" class="w-full border rounded-xl p-2.5">${staffCollectorOptions(rec.collectorName)}</select></div>` + field('fe-amount', 'จำนวนเงิน (บาท)', rec.amount, 'type="number" step="0.01" min="0.01"') + field('fe-note', 'หมายเหตุ', rec.note, 'maxlength="300"');
  if (type === 'transaction') fields += `<div><label class="block text-xs font-semibold mb-1" for="fe-type">ประเภท</label><select id="fe-type" class="w-full border rounded-xl p-2.5"><option ${rec.type === 'รายจ่าย' ? 'selected' : ''}>รายจ่าย</option><option ${rec.type === 'รายรับ' ? 'selected' : ''}>รายรับ</option></select></div>` + field('fe-cat', 'รายการ', rec.category, 'maxlength="150"') + field('fe-amount', 'จำนวนเงิน (บาท)', rec.amount, 'type="number" step="0.01" min="0.01"') + field('fe-note', 'หมายเหตุ', rec.note, 'maxlength="300"');
  if (type === 'reconciliation') fields += `<p class="text-[11px] text-slate-500">ยอดระบบตอนบันทึก: <b>${formatMoney(rec.systemBalance)}</b> บาท (คงค่าเดิม)</p>` + field('fe-cash', 'เงินสดนับได้ (บาท)', rec.countedCash, 'type="number" step="0.01" min="0"') + field('fe-bank', 'ยอดธนาคาร (บาท)', rec.bankBalance, 'type="number" step="0.01" min="0"') + field('fe-note', 'หมายเหตุ', rec.note, 'maxlength="300"');
  openModal(`<div class="p-5 sm:p-6 space-y-4"><div class="flex justify-between items-center border-b pb-3"><h3 class="font-bold">แก้ไข${FIN_TYPES[type].label} <span class="font-mono text-xs text-slate-400">${esc(rec.id)}</span></h3><button type="button" onclick="closeModal()" class="text-slate-400" aria-label="ปิด"><i class="fa-solid fa-xmark"></i></button></div>
    <form id="fin-edit-form" class="space-y-3 text-sm" novalidate>${fields}
      <div><label class="block text-xs font-semibold mb-1 text-red-700" for="fe-reason">เหตุผลในการแก้ไข * (บันทึกใน Audit Log)</label><input id="fe-reason" required minlength="3" maxlength="300" class="w-full border-2 border-red-200 rounded-xl p-2.5" placeholder="เช่น เหรัญญิกพิมพ์ยอดผิด ตรวจกับใบนำส่งแล้ว"></div>
      <div class="flex justify-end gap-2"><button type="button" onclick="closeModal()" class="border px-4 py-2 rounded-xl text-xs">ยกเลิก</button><button type="submit" class="bg-theme-primary text-white px-4 py-2 rounded-xl text-xs font-semibold">บันทึกการแก้ไข</button></div>
    </form></div>`, 'max-w-md');
  document.getElementById('fin-edit-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    const v = (fid) => { const el = document.getElementById(fid); return el ? el.value.trim() : undefined; };
    const data = { date: v('fe-date'), note: v('fe-note'), reason: v('fe-reason') };
    if ((data.reason || '').length < 3) { showToast('กรุณาระบุเหตุผลในการแก้ไข', 'error'); return; }
    if (type === 'remittance') Object.assign(data, { collector_name: v('fe-col'), amount: v('fe-amount') });
    if (type === 'transaction') Object.assign(data, { type: v('fe-type'), category: v('fe-cat'), amount: v('fe-amount') });
    if (type === 'reconciliation') Object.assign(data, { counted_cash: v('fe-cash'), bank_balance: v('fe-bank') });
    await waterApiRequest('updateFinanceRecord', { record_type: type, id, data });
    closeModal(); showToast('แก้ไขข้อมูลแล้ว (บันทึกใน Audit Log)', 'success');
    await loadAppData();
  });
}
function deleteFinanceRecord(type, id) {
  if (!isRole('admin')) return;
  openReasonModal('ลบ' + FIN_TYPES[type].label + ' ' + id, 'ลบรายการ', async (reason) => {
    await waterApiRequest('deleteFinanceRecord', { record_type: type, id, reason });
    showToast('ลบรายการแล้ว (กู้คืนได้ที่ สำรอง / กู้คืนข้อมูล)', 'success');
    await loadAppData();
  });
}
function openReasonModal(title, actionLabel, onConfirm) {
  openModal(`<div class="p-5 sm:p-6 space-y-4"><h3 class="font-bold">${esc(title)}</h3>
    <form id="reason-form" class="space-y-3 text-sm" novalidate><div><label class="block text-xs font-semibold mb-1" for="reason-input">เหตุผล * (บันทึกใน Audit Log)</label><input id="reason-input" minlength="3" maxlength="300" required class="w-full border rounded-xl p-2.5"></div>
    <div class="flex justify-end gap-2"><button type="button" onclick="closeModal()" class="border px-4 py-2 rounded-xl text-xs">ยกเลิก</button><button type="submit" class="bg-red-600 text-white px-4 py-2 rounded-xl text-xs font-semibold">${esc(actionLabel)}</button></div></form></div>`, 'max-w-sm');
  document.getElementById('reason-input').focus();
  document.getElementById('reason-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    const reason = document.getElementById('reason-input').value.trim();
    if (reason.length < 3) { showToast('กรุณาระบุเหตุผลอย่างน้อย 3 ตัวอักษร', 'error'); return; }
    await onConfirm(reason);
    closeModal();
  });
}

/* แก้ไขบิล (Admin) — เซิร์ฟเวอร์คำนวณยอดใหม่จากอัตราของรอบบิลนั้น */
function openEditBillModal(billId) {
  if (!isRole('admin')) { showToast('เฉพาะผู้ดูแลระบบเท่านั้นที่แก้ไขบิลได้', 'error'); return; }
  const b = appState.bills.find((x) => x.billId === billId); if (!b) return;
  openModal(`<div class="p-5 sm:p-6 space-y-4"><div class="flex justify-between items-center border-b pb-3"><h3 class="font-bold">แก้ไขใบแจ้งหนี้ <span class="font-mono text-xs">${esc(b.billId)}</span></h3><button type="button" onclick="closeModal()" class="text-slate-400" aria-label="ปิด"><i class="fa-solid fa-xmark"></i></button></div>
    <p class="text-xs text-slate-500">บ้าน ${esc(b.houseNo)} · รอบ ${esc(cycleLabel(normMonth(b.billingMonth)))} · มิเตอร์ครั้งก่อน ${b.prevMeter} · ยอดปัจจุบัน ${formatMoney(b.totalAmount)} บาท</p>
    <form id="edit-bill-form" class="space-y-3 text-sm" novalidate>
      <div><label class="block text-xs font-semibold mb-1" for="edit-bill-meter">เลขมิเตอร์ครั้งนี้</label><input id="edit-bill-meter" type="number" min="${b.prevMeter}" value="${b.currMeter}" class="w-full border rounded-xl p-2.5"></div>
      <div><label class="block text-xs font-semibold mb-1" for="edit-bill-status">สถานะ</label><select id="edit-bill-status" class="w-full border rounded-xl p-2.5">${['รอชำระเงิน', 'รอตรวจสอบ', 'ชำระแล้ว'].map((s) => `<option ${s === b.status ? 'selected' : ''}>${s}</option>`).join('')}</select></div>
      <div id="edit-bill-method-wrap" hidden><label class="block text-xs font-semibold mb-1" for="edit-bill-method">ช่องทางชำระ</label><select id="edit-bill-method" class="w-full border rounded-xl p-2.5"><option>เงินสด</option><option>โอนเงิน</option></select></div>
      <div><label class="block text-xs font-semibold mb-1 text-red-700" for="edit-bill-reason">เหตุผลในการแก้ไข *</label><input id="edit-bill-reason" maxlength="300" class="w-full border-2 border-red-200 rounded-xl p-2.5" placeholder="เช่น จดเลขมิเตอร์ผิด ตรวจหน้าปัดแล้ว"></div>
      <p class="text-[11px] text-slate-500">ยอดเงินคำนวณใหม่จากอัตราของรอบบิลนี้โดยอัตโนมัติ</p>
      <div class="flex justify-end gap-2"><button type="button" onclick="closeModal()" class="border px-4 py-2 rounded-xl text-xs">ยกเลิก</button><button type="submit" class="bg-theme-primary text-white px-4 py-2 rounded-xl text-xs font-semibold">บันทึกการแก้ไข</button></div>
    </form></div>`, 'max-w-md');
  const st = document.getElementById('edit-bill-status'), wrap = document.getElementById('edit-bill-method-wrap');
  const sync = () => { wrap.hidden = !(st.value === 'ชำระแล้ว' && b.status !== 'ชำระแล้ว'); };
  st.addEventListener('change', sync); sync();
  document.getElementById('edit-bill-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    const reason = document.getElementById('edit-bill-reason').value.trim();
    if (reason.length < 3) { showToast('กรุณาระบุเหตุผลในการแก้ไข', 'error'); return; }
    const curr = document.getElementById('edit-bill-meter').value;
    if (Number(curr) < b.prevMeter) { showToast('เลขมิเตอร์ต้องไม่น้อยกว่าครั้งก่อน', 'error'); return; }
    const res = await waterApiRequest('editBill', { data: { bill_id: b.billId, curr_meter: curr, status: st.value, payment_method: document.getElementById('edit-bill-method').value, reason } });
    closeModal(); showToast('แก้ไขใบแจ้งหนี้แล้ว · ยอดใหม่ ' + formatMoney(res.bill && res.bill.total_amount) + ' บาท', 'success');
    await loadAppData();
  });
}
async function deleteBillRecord(billId) {
  if (!isRole('admin')) { showToast('เฉพาะผู้ดูแลระบบเท่านั้นที่ลบบิลได้', 'error'); return; }
  const b = appState.bills.find((x) => x.billId === billId); if (!b) return;
  if (!confirm('ยืนยันลบใบแจ้งหนี้ ' + billId + ' (บ้าน ' + b.houseNo + ' รอบ ' + b.billingMonth + ')?\nเลขมิเตอร์จะย้อนกลับ และบ้านนี้จะกลับไปอยู่ในรายการรอออกบิลของรอบนั้น\n(กู้คืนได้ที่ สำรอง / กู้คืนข้อมูล)')) return;
  await waterApiRequest('deleteBill', { id: billId });
  showToast('ลบใบแจ้งหนี้แล้ว บ้านเลขที่ ' + b.houseNo + ' กลับไปอยู่ในรายการรอออกบิล', 'success');
  await loadAppData();
}

/* ---------- 7) นำเข้าทะเบียนผู้ใช้น้ำจาก CSV ---------- */
const CSV_FIELDS = {
  house_no: ['house_no', 'บ้านเลขที่', 'เลขที่บ้าน', 'house', 'houseno'],
  full_name: ['full_name', 'ชื่อ-นามสกุล', 'ชื่อนามสกุล', 'ชื่อ', 'name', 'fullname', 'ชื่อผู้ใช้น้ำ'],
  phone: ['phone', 'เบอร์โทร', 'เบอร์โทรศัพท์', 'โทรศัพท์', 'tel', 'mobile'],
  meter_no: ['meter_no', 'หมายเลขมิเตอร์', 'เลขเครื่องมิเตอร์', 'meter', 'meterno'],
  last_meter: ['last_meter', 'เลขมิเตอร์ล่าสุด', 'มิเตอร์ล่าสุด', 'เลขมิเตอร์เริ่มต้น', 'เลขมิเตอร์', 'lastmeter', 'reading']
};
function parseCsv(text) {
  text = text.replace(/^﻿/, '');
  const first = text.split(/\r?\n/)[0] || '';
  const delim = (first.match(/\t/g) || []).length > (first.match(/,/g) || []).length ? '\t' : (first.match(/;/g) || []).length > (first.match(/,/g) || []).length ? ';' : ',';
  const rows = []; let row = [], cell = '', q = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (q) { if (c === '"') { if (text[i + 1] === '"') { cell += '"'; i++; } else q = false; } else cell += c; continue; }
    if (c === '"') q = true;
    else if (c === delim) { row.push(cell); cell = ''; }
    else if (c === '\n' || c === '\r') { if (c === '\r' && text[i + 1] === '\n') i++; row.push(cell); rows.push(row); row = []; cell = ''; }
    else cell += c;
  }
  if (cell !== '' || row.length) { row.push(cell); rows.push(row); }
  return rows.filter((r) => r.some((v) => String(v).trim() !== ''));
}
function mapCsvRows(rows) {
  if (rows.length < 2) throw new Error('ไฟล์ต้องมีหัวตารางและข้อมูลอย่างน้อย 1 แถว');
  const norm = (h) => String(h).trim().toLowerCase().replace(/[\s_\-]/g, '');
  const header = rows[0].map(norm), idx = {};
  Object.keys(CSV_FIELDS).forEach((k) => { idx[k] = header.findIndex((h) => CSV_FIELDS[k].map(norm).includes(h)); });
  if (idx.house_no < 0 || idx.full_name < 0) throw new Error('ไม่พบคอลัมน์ "บ้านเลขที่" หรือ "ชื่อ-นามสกุล" ในหัวตาราง (ดาวน์โหลดไฟล์ตัวอย่างได้)');
  return rows.slice(1).map((r) => { const o = {}; Object.keys(idx).forEach((k) => { if (idx[k] >= 0) o[k] = String(r[idx[k]] ?? '').trim(); }); return o; });
}
async function readCsvFile(file) {
  if (file.size > 2 * 1024 * 1024) throw new Error('ไฟล์ใหญ่เกิน 2 MB');
  const buf = await file.arrayBuffer();
  try { return new TextDecoder('utf-8', { fatal: true }).decode(buf); }
  catch (e) { return new TextDecoder('windows-874').decode(buf); }   // CSV จาก Excel ภาษาไทยรุ่นเก่า
}
function downloadCsvTemplate() {
  const csv = '﻿บ้านเลขที่,ชื่อ-นามสกุล,เบอร์โทรศัพท์,หมายเลขมิเตอร์,เลขมิเตอร์ล่าสุด\n99/1,นายสมชาย ใจดี,0812345678,M-0001,120\n99/2,นางสมศรี มีสุข,,M-0002,85\n';
  const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([csv], { type: 'text/csv;charset=utf-8' })); a.download = 'ตัวอย่างทะเบียนผู้ใช้น้ำ.csv'; a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 2000);
}
let csvImportRows = null;
function openCsvImportModal() {
  if (!isRole('admin')) { showToast('เฉพาะแอดมินเท่านั้นที่นำเข้าข้อมูลได้', 'error'); return; }
  csvImportRows = null;
  openModal(`<div class="p-5 sm:p-6 space-y-4"><div class="flex justify-between items-center border-b pb-3"><h3 class="font-bold">นำเข้าทะเบียนรายชื่อผู้ใช้น้ำ (CSV)</h3><button type="button" onclick="closeModal()" class="text-slate-400" aria-label="ปิด"><i class="fa-solid fa-xmark"></i></button></div>
    <ol class="flex gap-2 text-[11px] font-semibold" aria-label="ขั้นตอน"><li id="csv-step1" class="chip is-active">1 เลือกไฟล์</li><li id="csv-step2" class="chip">2 ตรวจสอบ</li><li id="csv-step3" class="chip">3 ยืนยัน</li></ol>
    <div id="csv-body" class="space-y-3 text-sm">
      <div><label class="block text-xs font-semibold mb-1" for="csv-file">ไฟล์ CSV *</label><input id="csv-file" type="file" accept=".csv,text/csv" class="w-full border rounded-xl p-2 text-sm">
        <p class="text-[11px] text-slate-500 mt-1">คอลัมน์: บ้านเลขที่, ชื่อ-นามสกุล (บังคับ) · เบอร์โทรศัพท์, หมายเลขมิเตอร์, เลขมิเตอร์ล่าสุด (ไม่บังคับ) · <button type="button" onclick="downloadCsvTemplate()" class="underline text-theme-primary">ดาวน์โหลดไฟล์ตัวอย่าง</button></p></div>
      <fieldset><legend class="block text-xs font-semibold mb-1">ถ้าบ้านเลขที่มีอยู่แล้วในระบบ</legend>
        <label class="flex items-center gap-2"><input type="radio" name="csv-mode" value="skip" checked> ข้าม (ไม่แก้ข้อมูลเดิม)</label>
        <label class="flex items-center gap-2"><input type="radio" name="csv-mode" value="update"> อัปเดตชื่อ/เบอร์/หมายเลขมิเตอร์ (ไม่เปลี่ยนรหัสผ่าน ไม่ลดเลขมิเตอร์)</label></fieldset>
      <div class="grid sm:grid-cols-2 gap-3">
        <div><label class="block text-xs font-semibold mb-1" for="csv-pw">รหัสผ่านเริ่มต้นสำหรับบัญชีใหม่ *</label><input id="csv-pw" type="password" minlength="6" autocomplete="new-password" class="w-full border rounded-xl p-2.5"></div>
        <div><label class="block text-xs font-semibold mb-1" for="csv-pw2">ยืนยันรหัสผ่าน *</label><input id="csv-pw2" type="password" minlength="6" autocomplete="new-password" class="w-full border rounded-xl p-2.5"></div>
      </div>
      <p class="text-[11px] text-slate-500">ผู้ใช้น้ำล็อกอินด้วยบ้านเลขที่และรหัสผ่านนี้ แจ้งให้เปลี่ยนรหัสผ่านกับแอดมินภายหลังได้</p>
      <div class="flex justify-end gap-2"><button type="button" onclick="closeModal()" class="border px-4 py-2 rounded-xl text-xs">ยกเลิก</button><button type="button" id="csv-check" class="bg-theme-primary text-white px-4 py-2 rounded-xl text-xs font-semibold">ตรวจสอบข้อมูล</button></div>
    </div>
    <div id="csv-preview" class="space-y-3 text-sm" hidden></div></div>`, 'max-w-2xl');
  document.getElementById('csv-check').addEventListener('click', csvCheckStep);
}
async function csvCheckStep() {
  const file = document.getElementById('csv-file').files[0];
  const pw = document.getElementById('csv-pw').value, pw2 = document.getElementById('csv-pw2').value;
  const mode = document.querySelector('input[name="csv-mode"]:checked').value;
  if (!file) { showToast('กรุณาเลือกไฟล์ CSV', 'error'); return; }
  if (pw.length < 6) { showToast('รหัสผ่านเริ่มต้นต้องมีอย่างน้อย 6 ตัวอักษร', 'error'); return; }
  if (pw !== pw2) { showToast('รหัสผ่านทั้งสองช่องไม่ตรงกัน', 'error'); return; }
  let rows;
  try { rows = mapCsvRows(parseCsv(await readCsvFile(file))); } catch (e) { showToast(e.message, 'error'); return; }
  const res = await waterApiRequest('importResidents', { rows, mode, dry_run: true }, '', { busyButton: document.getElementById('csv-check') });
  csvImportRows = { rows, pw, mode };
  document.getElementById('csv-step2').classList.add('is-active');
  document.getElementById('csv-body').hidden = true;
  const box = document.getElementById('csv-preview'); box.hidden = false;
  box.innerHTML = `
    <div class="grid grid-cols-3 gap-2 text-center"><div class="bg-emerald-50 rounded-xl p-3"><div class="text-2xl font-bold text-emerald-700">${res.add}</div><div class="text-xs">เพิ่มใหม่</div></div>
      <div class="bg-blue-50 rounded-xl p-3"><div class="text-2xl font-bold text-blue-700">${res.update}</div><div class="text-xs">อัปเดต</div></div>
      <div class="bg-slate-50 rounded-xl p-3"><div class="text-2xl font-bold text-slate-600">${res.skip}</div><div class="text-xs">ข้าม (มีอยู่แล้ว)</div></div></div>
    ${res.error_count ? `<div class="rounded-xl bg-red-50 border border-red-200 p-3 text-xs text-red-800"><b>พบข้อผิดพลาด ${res.error_count} แถว — ต้องแก้ไฟล์ก่อนนำเข้า</b><ul class="list-disc pl-5 mt-1">${res.errors.map((e) => `<li>${esc(e)}</li>`).join('')}</ul></div>` : ''}
    <div class="overflow-x-auto max-h-64 border rounded-xl"><table class="w-full text-xs"><thead class="bg-slate-50 sticky top-0"><tr><th class="p-2 text-left">#</th><th class="p-2 text-left">บ้านเลขที่</th><th class="p-2 text-left">ชื่อ-นามสกุล</th><th class="p-2 text-left">เบอร์โทร</th><th class="p-2 text-left">หมายเลขมิเตอร์</th><th class="p-2 text-right">มิเตอร์ล่าสุด</th></tr></thead>
      <tbody class="divide-y">${rows.slice(0, 50).map((r, i) => `<tr><td class="p-2 text-slate-400">${i + 2}</td><td class="p-2 font-semibold">${esc(r.house_no)}</td><td class="p-2">${esc(r.full_name)}</td><td class="p-2">${esc(r.phone || '')}</td><td class="p-2">${esc(r.meter_no || '')}</td><td class="p-2 text-right">${esc(r.last_meter || '0')}</td></tr>`).join('')}</tbody></table></div>
    ${rows.length > 50 ? `<p class="text-[11px] text-slate-500">แสดง 50 จาก ${rows.length} แถว</p>` : ''}
    ${res.error_count ? '' : `<label class="flex items-start gap-2 text-sm bg-amber-50 border border-amber-200 rounded-xl p-3"><input type="checkbox" id="csv-confirm" class="mt-1"> <span>ฉันตรวจสอบรายชื่อแล้ว และยืนยันนำเข้า <b>${res.add}</b> บัญชีใหม่${res.update ? ' และอัปเดต <b>' + res.update + '</b> บัญชี' : ''} พร้อมตั้งรหัสผ่านเริ่มต้นที่กำหนด</span></label>`}
    <div class="flex justify-between gap-2"><button type="button" onclick="csvBack()" class="border px-4 py-2 rounded-xl text-xs">← ย้อนกลับ</button>
      ${res.error_count ? '' : `<button type="button" id="csv-do" disabled class="bg-emerald-600 disabled:opacity-50 text-white px-4 py-2 rounded-xl text-xs font-semibold">ยืนยันนำเข้าข้อมูล</button>`}</div>`;
  const cb = document.getElementById('csv-confirm'), go = document.getElementById('csv-do');
  if (cb && go) {
    document.getElementById('csv-step3').classList.add('is-active');
    cb.addEventListener('change', () => { go.disabled = !cb.checked || !(res.add + res.update); });
    go.addEventListener('click', async () => {
      const r = await waterApiRequest('importResidents', { rows: csvImportRows.rows, mode: csvImportRows.mode, default_password: csvImportRows.pw }, '', { busyButton: go });
      csvImportRows = null;
      closeModal();
      showToast('นำเข้าแล้ว: เพิ่ม ' + r.add + ' · อัปเดต ' + r.update + ' · ข้าม ' + r.skip, 'success');
      await loadAppData();
    });
  }
}
function csvBack() {
  document.getElementById('csv-preview').hidden = true;
  document.getElementById('csv-body').hidden = false;
  ['csv-step2', 'csv-step3'].forEach((id) => document.getElementById(id).classList.remove('is-active'));
}

/* ---------- 8) สำรอง / กู้คืนข้อมูล ---------- */
async function renderRestoreView(container) {
  if (!isRole('admin')) { container.innerHTML = '<p class="p-6">ไม่มีสิทธิ์เข้าถึง</p>'; return; }
  container.innerHTML = sectionCard('<div class="flex items-center gap-2 text-sm text-slate-500"><span class="loading-spinner"></span> กำลังโหลดรายการสำรองและถังกู้คืน…</div>');
  let data;
  try { data = await waterApiRequest('listRecovery', {}, '', { silent: true, toast: false }); }
  catch (e) { if (activeRoute === 'set-restore') renderWorkspaceError(container, e.message); return; }
  if (activeRoute !== 'set-restore') return;
  const label = { Bills: 'บิล', Users: 'บัญชี', Remittances: 'นำส่งเงิน', OtherTransactions: 'รายรับ-จ่าย', Reconciliations: 'กระทบยอด', RateSchedule: 'อัตราค่าน้ำ' };
  container.innerHTML = `
    <div class="grid gap-4 lg:grid-cols-2">
      ${sectionCard(`<div class="flex items-start justify-between gap-3 border-b pb-3 mb-3"><div><h2 class="font-bold text-base text-slate-800"><i class="fa-solid fa-cloud-arrow-up text-theme-primary mr-1"></i>สำรองข้อมูลทั้งระบบ</h2>
          <p class="text-xs text-slate-500 mt-0.5">คัดลอกสเปรดชีตทั้งไฟล์ไว้ใน Google Drive ของเจ้าของระบบ (ตั้งสำรองอัตโนมัติรายวันได้ด้วย installDailyBackupTrigger)</p></div>
          <button type="button" onclick="createBackupNow(this)" class="shrink-0 bg-theme-primary text-white px-4 py-2 rounded-xl text-xs font-semibold">สำรองตอนนี้</button></div>
        ${data.backups.length ? `<ul class="divide-y text-sm">${data.backups.slice(0, 40).map((b) => `<li class="py-2.5 flex items-center justify-between gap-3"><span class="min-w-0"><span class="block font-medium truncate">${esc(b.created_at)}</span><span class="block text-[11px] text-slate-400">${esc(b.kind)} · ${esc(b.created_by)}</span></span>
          <button type="button" onclick="openRestoreBackupModal('${esc(b.file_id)}','${esc(b.created_at)}')" class="shrink-0 px-3 py-1.5 rounded-lg bg-amber-100 text-amber-800 text-xs font-semibold">กู้คืนชุดนี้</button></li>`).join('')}</ul>` : '<p class="text-sm text-slate-400">ยังไม่มีชุดสำรอง</p>'}`)}
      ${sectionCard(`<h2 class="font-bold text-base text-slate-800 border-b pb-3 mb-3"><i class="fa-solid fa-trash-arrow-up text-emerald-600 mr-1"></i>ถังกู้คืน (รายการที่ถูกลบ)</h2>
        ${data.deleted.length ? `<ul class="divide-y text-sm">${data.deleted.map((d) => `<li class="py-2.5 flex items-center justify-between gap-3"><span class="min-w-0"><span class="block font-medium">${esc(label[d.sheet_name] || d.sheet_name)} · ${esc(d.summary)}</span><span class="block text-[11px] text-slate-400">ลบเมื่อ ${esc(d.deleted_at)} โดย ${esc(d.deleted_by)}</span></span>
          ${d.restored_at ? `<span class="shrink-0 text-[11px] text-emerald-700">กู้คืนแล้ว</span>` : `<button type="button" onclick="restoreDeleted('${esc(d.deleted_id)}', this)" class="shrink-0 px-3 py-1.5 rounded-lg bg-emerald-600 text-white text-xs font-semibold">กู้คืน</button>`}</li>`).join('')}</ul>` : '<p class="text-sm text-slate-400">ไม่มีรายการที่ถูกลบ</p>'}`)}
    </div>`;
}
async function createBackupNow(btn) {
  await waterApiRequest('createBackup', {}, '', { busyButton: btn, timeout: 120000 });
  showToast('สำรองข้อมูลทั้งระบบเรียบร้อยแล้ว', 'success');
  renderRestoreView(document.getElementById('workspace-content'));
}
async function restoreDeleted(id, btn) {
  if (!confirm('กู้คืนรายการนี้กลับเข้าระบบ?')) return;
  await waterApiRequest('restoreDeleted', { deleted_id: id }, '', { busyButton: btn });
  showToast('กู้คืนรายการแล้ว', 'success');
  await loadAppData();
  renderRestoreView(document.getElementById('workspace-content'));
}
function openRestoreBackupModal(fileId, when) {
  openModal(`<div class="p-5 sm:p-6 space-y-4"><h3 class="font-bold text-red-700"><i class="fa-solid fa-triangle-exclamation mr-1"></i>กู้คืนข้อมูลทั้งระบบ</h3>
    <p class="text-sm text-slate-600">ข้อมูลทั้งหมด (บัญชี บิล การเงิน อัตรา ตั้งค่า) จะถูกแทนที่ด้วยชุดสำรองวันที่ <b>${esc(when)}</b> รายการที่บันทึกหลังจากนั้นจะหายไป</p>
    <p class="text-xs text-slate-500">ระบบจะสำรองข้อมูลปัจจุบันไว้ก่อนอัตโนมัติ จึงย้อนกลับได้ ผู้ใช้ทุกคนจะเห็นข้อมูลใหม่ทันที</p>
    <form id="restore-form" class="space-y-3 text-sm" novalidate><div><label class="block text-xs font-semibold mb-1" for="restore-confirm">พิมพ์คำว่า <b>กู้คืน</b> เพื่อยืนยัน</label><input id="restore-confirm" autocomplete="off" class="w-full border-2 border-red-200 rounded-xl p-2.5"></div>
    <div class="flex justify-end gap-2"><button type="button" onclick="closeModal()" class="border px-4 py-2 rounded-xl text-xs">ยกเลิก</button><button type="submit" class="bg-red-600 text-white px-4 py-2 rounded-xl text-xs font-semibold">กู้คืนทั้งระบบ</button></div></form></div>`, 'max-w-md');
  document.getElementById('restore-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    const text = document.getElementById('restore-confirm').value.trim();
    if (text !== 'กู้คืน') { showToast('กรุณาพิมพ์คำว่า "กู้คืน" ให้ถูกต้อง', 'error'); return; }
    await waterApiRequest('restoreBackup', { file_id: fileId, confirm_text: text }, '', { timeout: 240000 });
    closeModal(); showToast('กู้คืนข้อมูลทั้งระบบเรียบร้อยแล้ว', 'success');
    await loadAppData();
    renderRestoreView(document.getElementById('workspace-content'));
  });
}

/* ---------- 9) สลิป / เอกสารการเงิน ---------- */
const UPLOAD_TYPES = ['image/jpeg', 'image/png', 'image/webp', 'application/pdf'];
/* ย่อรูปก่อนส่ง (ยาวสุด 1600px, JPEG) → ไฟล์เล็ก อัปโหลดเร็วบนมือถือ */
function compressImage(file) {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(file), img = new Image();
    img.onload = () => {
      const scale = Math.min(1, 1600 / Math.max(img.width, img.height));
      const c = document.createElement('canvas'); c.width = Math.round(img.width * scale); c.height = Math.round(img.height * scale);
      c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
      URL.revokeObjectURL(url);
      resolve(c.toDataURL('image/jpeg', 0.82));
    };
    img.onerror = () => { URL.revokeObjectURL(url); reject(new Error('อ่านรูปภาพไม่ได้ กรุณาใช้ไฟล์ JPG หรือ PNG')); };
    img.src = url;
  });
}
function fileToDataUrl(file) { return new Promise((res, rej) => { const r = new FileReader(); r.onload = () => res(r.result); r.onerror = () => rej(new Error('อ่านไฟล์ไม่สำเร็จ')); r.readAsDataURL(file); }); }
async function uploadFile(file, refType, refId, note, busyButton) {
  if (!file) throw new Error('กรุณาเลือกไฟล์');
  if (!UPLOAD_TYPES.includes(file.type)) throw new Error('รองรับเฉพาะไฟล์ JPG, PNG, WEBP หรือ PDF');
  const data = file.type === 'application/pdf' ? await fileToDataUrl(file) : await compressImage(file);
  if (data.length > 7 * 1024 * 1024) throw new Error('ไฟล์ใหญ่เกิน 5 MB');
  const res = await waterApiRequest('uploadAttachment', { ref_type: refType, ref_id: refId || '', file_name: file.name, note: note || '', data }, '', { busyButton, timeout: 90000 });
  return res.attachment;
}
async function openAttachment(id) {
  const meta = (appState.attachments || []).find((a) => a.id === id);
  const res = await waterApiRequest('getAttachment', { attachment_id: id }, '', { busyButton: false, timeout: 60000 });
  const bytes = Uint8Array.from(atob(res.data), (c) => c.charCodeAt(0));
  const url = URL.createObjectURL(new Blob([bytes], { type: res.mime }));
  const isPdf = res.mime === 'application/pdf';
  openModal(`<div class="p-4 sm:p-5 space-y-3"><div class="flex justify-between items-center"><h3 class="font-bold text-sm truncate">${esc(res.file_name)}</h3><button type="button" onclick="closeModal()" class="text-slate-400 p-1" aria-label="ปิด"><i class="fa-solid fa-xmark"></i></button></div>
    ${isPdf ? '<p class="text-sm text-slate-600">ไฟล์ PDF — กดเปิดหรือดาวน์โหลดด้านล่าง</p>' : `<img src="${url}" alt="เอกสารแนบ ${esc(res.file_name)}" class="max-h-[70vh] mx-auto rounded-lg border">`}
    ${meta ? `<p class="text-[11px] text-slate-500">อัปโหลดโดย ${esc(meta.uploadedBy)} · ${esc(meta.uploadedAt)}${meta.note ? ' · ' + esc(meta.note) : ''}</p>` : ''}
    <div class="flex justify-end gap-2"><a href="${url}" target="_blank" rel="noopener" class="px-4 py-2 border rounded-xl text-xs">เปิดในแท็บใหม่</a><a href="${url}" download="${esc(res.file_name)}" class="px-4 py-2 bg-slate-800 text-white rounded-xl text-xs">ดาวน์โหลด</a></div></div>`, 'max-w-3xl');
}
function attachmentsFor(refType, refId) { return (appState.attachments || []).filter((a) => a.refType === refType && String(a.refId) === String(refId)); }
function billSlipAttachmentId(b) {
  if (String(b.slipUrl || '').startsWith('ATT:')) return b.slipUrl.slice(4);
  const list = attachmentsFor('bill', b.billId);
  return list.length ? list[list.length - 1].id : '';
}
function billSlipButton(b) {
  const att = billSlipAttachmentId(b);
  return att ? `<button type="button" onclick="openAttachment('${esc(att)}')" class="flex-1 bg-white border border-slate-300 hover:bg-slate-100 text-slate-700 py-2 rounded-xl text-xs font-semibold"><i class="fa-solid fa-image"></i> ดูสลิป</button>` : '';
}

function renderFinanceDocsView(container) {
  if (!isRole('admin', 'treasurer')) { container.innerHTML = '<p class="p-6">ไม่มีสิทธิ์เข้าถึง</p>'; return; }
  const refLabel = { bill: 'สลิปบิล', remittance: 'นำส่งเงิน', transaction: 'รายรับ-จ่าย', reconciliation: 'กระทบยอด', general: 'เอกสารทั่วไป' };
  const list = [...(appState.attachments || [])].reverse();
  container.innerHTML = `
    <div class="grid gap-4 lg:grid-cols-12">
      ${sectionCard(`<h2 class="font-bold text-base text-slate-800 border-b pb-2 mb-3">อัปโหลดเอกสารการเงิน</h2>
        <form id="doc-form" class="space-y-3 text-sm" novalidate>
          <div><label class="block text-xs font-semibold mb-1" for="doc-file">ไฟล์ (JPG, PNG, WEBP, PDF ไม่เกิน 5 MB) *</label><input id="doc-file" type="file" accept="image/jpeg,image/png,image/webp,application/pdf" capture="environment" class="w-full border rounded-xl p-2"></div>
          <div><label class="block text-xs font-semibold mb-1" for="doc-ref">แนบกับ</label><select id="doc-ref" class="w-full border rounded-xl p-2.5">
            <option value="general|">เอกสารทั่วไป (ใบเสร็จค่าไฟ ใบสั่งซื้อ ฯลฯ)</option>
            ${(appState.otherTransactions || []).slice(0, 50).map((t) => `<option value="transaction|${esc(t.id)}">รายการ ${esc(t.type)}: ${esc(t.category)} ${formatMoney(t.amount)} ฿ (${esc(t.date)})</option>`).join('')}
            ${(appState.remittances || []).slice(0, 50).map((r) => `<option value="remittance|${esc(r.id)}">นำส่งเงิน: ${esc(r.collectorName)} ${formatMoney(r.amount)} ฿ (${esc(r.date)})</option>`).join('')}
          </select></div>
          <div><label class="block text-xs font-semibold mb-1" for="doc-note">คำอธิบาย</label><input id="doc-note" maxlength="200" class="w-full border rounded-xl p-2.5" placeholder="เช่น ใบเสร็จค่าไฟปั๊มน้ำ พ.ย. 2569"></div>
          <button type="submit" class="w-full bg-theme-primary text-white font-semibold py-2.5 rounded-xl"><i class="fa-solid fa-upload"></i> อัปโหลด</button>
        </form>`, 'lg:col-span-4')}
      ${sectionCard(`<h2 class="font-bold text-base text-slate-800 mb-3">เอกสารและสลิปทั้งหมด (${list.length})</h2>
        ${list.length ? `<div class="overflow-x-auto"><table class="w-full text-left text-xs sm:text-sm"><thead><tr class="bg-slate-50 text-slate-600"><th class="p-2.5">ไฟล์</th><th class="p-2.5">ประเภท</th><th class="p-2.5">อัปโหลดโดย</th><th class="p-2.5"></th></tr></thead><tbody class="divide-y">
          ${list.map((a) => `<tr><td class="p-2.5"><i class="fa-solid ${a.mime === 'application/pdf' ? 'fa-file-pdf text-red-500' : 'fa-file-image text-blue-500'} mr-1"></i>${esc(a.fileName)}<div class="text-[11px] text-slate-400">${esc(a.note || '')}</div></td>
            <td class="p-2.5">${esc(refLabel[a.refType] || a.refType)}<div class="text-[11px] text-slate-400 font-mono">${esc(a.refId || '')}</div></td><td class="p-2.5">${esc(a.uploadedBy)}<div class="text-[11px] text-slate-400">${esc(a.uploadedAt)}</div></td>
            <td class="p-2.5 whitespace-nowrap text-right"><button type="button" onclick="openAttachment('${esc(a.id)}')" class="px-2 py-1 rounded-lg bg-slate-100 text-slate-700 text-xs">เปิด</button>
              ${isRole('admin') ? ` <button type="button" onclick="deleteAttachmentRecord('${esc(a.id)}')" class="px-2 py-1 rounded-lg bg-red-50 text-red-700 text-xs">ลบ</button>` : ''}</td></tr>`).join('')}
        </tbody></table></div>` : '<p class="text-sm text-slate-400">ยังไม่มีเอกสาร</p>'}`, 'lg:col-span-8')}
    </div>`;
  document.getElementById('doc-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    const [refType, refId] = document.getElementById('doc-ref').value.split('|');
    try {
      await uploadFile(document.getElementById('doc-file').files[0], refType, refId, document.getElementById('doc-note').value.trim(), e.submitter);
      showToast('อัปโหลดเอกสารแล้ว', 'success');
      await loadAppData();
    } catch (err) { if (!err.toasted) showToast(err.message, 'error'); }
  });
}
function deleteAttachmentRecord(id) {
  openReasonModal('ลบเอกสาร', 'ลบเอกสาร', async (reason) => {
    await waterApiRequest('deleteAttachment', { attachment_id: id, reason });
    showToast('ลบเอกสารแล้ว', 'success');
    await loadAppData();
  });
}

/* ลูกบ้านแจ้งโอน: แนบรูปสลิปได้ (หรือกรอกเลขอ้างอิง) — ถ้าปิดรับโอน แสดงช่องทางเงินสดแทน */
function openMemberPayModal(billId) {
  const b = appState.bills.find((x) => x.billId === billId);
  if (!b) return;
  if (!appSettings().transferEnabled) {
    openModal(`<div class="p-5 sm:p-6 space-y-4 text-center"><div class="w-12 h-12 rounded-full bg-amber-100 text-amber-700 flex items-center justify-center mx-auto text-xl"><i class="fa-solid fa-money-bill-wave"></i></div>
      <h3 class="font-bold">ขณะนี้รับชำระเฉพาะเงินสด</h3><p class="text-sm text-slate-600">กรุณาชำระ <b>${formatMoney(b.totalAmount)} บาท</b> กับผู้เก็บเงินของหมู่บ้าน ผู้เก็บเงินจะบันทึกและออกใบเสร็จให้</p>
      <button type="button" onclick="closeModal()" class="px-5 py-2.5 bg-slate-800 text-white rounded-xl text-sm">เข้าใจแล้ว</button></div>`, 'max-w-sm');
    return;
  }
  const bank = appState.bank, now = slipDefaultDateTime(null);
  openModal(`
    <div class="p-5 sm:p-6 space-y-4">
      <div class="flex justify-between items-center"><h3 class="font-bold text-base">ชำระค่าน้ำ รอบ ${esc(cycleLabel(normMonth(b.billingMonth)))}</h3>
        <button type="button" onclick="closeModal()" class="text-slate-400 p-1" aria-label="ปิด"><i class="fa-solid fa-xmark"></i></button></div>
      <div class="text-center">
        <div class="text-xs text-slate-500">ยอดที่ต้องโอน</div>
        <div class="fit-money text-3xl font-extrabold text-theme-primary tabular-nums">${formatMoney(b.totalAmount)} <span class="text-lg">บาท</span></div>
      </div>
      <div class="pay-acct ${bank.qrUrl ? 'has-qr' : ''}">
        ${bank.qrUrl ? `<img src="${esc(bank.qrUrl)}" alt="QR รับเงินเข้าบัญชีหมู่บ้าน" class="pay-qr" loading="lazy">` : ''}
        <div class="min-w-0">
          <div class="text-xs font-semibold text-theme-primary">${esc(bank.bankName)}</div>
          <div class="font-mono text-lg font-bold tracking-wide">${esc(bank.accountNo)}</div>
          <div class="text-xs text-slate-500 truncate">${esc(bank.accountName)}</div>
          <button type="button" onclick="copyText('${esc(bank.accountNo)}','เลขบัญชี')" class="mt-2 px-3 py-1.5 bg-white border border-slate-300 rounded-lg text-xs font-semibold"><i class="fa-regular fa-copy"></i> คัดลอกเลขบัญชี</button>
        </div>
      </div>
      <form id="pay-submit-form" class="space-y-3 text-sm" novalidate>
        <div class="text-xs font-semibold text-slate-700">โอนแล้ว แนบสลิปเพื่อให้ระบบกรอกข้อมูลให้</div>
        <label for="pay-slip-file" class="slip-drop" id="pay-slip-drop">
          <input type="file" id="pay-slip-file" accept="image/jpeg,image/png,image/webp" class="sr-only">
          <span id="pay-slip-empty" class="block"><i class="fa-solid fa-image text-xl text-theme-primary block mb-1"></i>แตะเพื่อเลือกรูปสลิป</span>
          <span id="pay-slip-chosen" class="hidden items-center gap-3 text-left w-full"><img id="pay-slip-thumb" alt="" class="w-11 h-14 object-cover rounded-md border bg-white"><span class="min-w-0"><span id="pay-slip-name" class="block truncate font-semibold text-slate-700"></span><span class="text-xs text-theme-primary">แตะเพื่อเปลี่ยนรูป</span></span></span>
        </label>
        <p id="pay-slip-status" class="slip-status hidden" aria-live="polite"></p>
        <div><label class="block text-xs font-semibold mb-1" for="pay-slip-ref">เลขที่รายการ / เลขอ้างอิง</label>
          <input type="text" id="pay-slip-ref" maxlength="120" autocomplete="off" class="w-full border border-slate-300 rounded-xl p-3 font-mono" placeholder="อ่านจากสลิปอัตโนมัติ หรือพิมพ์เอง" /></div>
        <div class="grid grid-cols-2 gap-3">
          <div><label class="block text-xs font-semibold mb-1" for="pay-date">วันที่โอน *</label>
            <input type="date" id="pay-date" required value="${now.date}" max="${now.date}" class="w-full border border-slate-300 rounded-xl p-2.5"></div>
          <div><label class="block text-xs font-semibold mb-1" for="pay-time">เวลาโอน *</label>
            <input type="time" id="pay-time" required value="${now.time}" class="w-full border border-slate-300 rounded-xl p-2.5"></div>
        </div>
        <p class="text-[11px] text-slate-500"><i class="fa-solid fa-circle-info"></i> ข้อมูลที่ระบบอ่านจากสลิปแก้ไขได้ถ้าไม่ตรง ต้องมีสลิปหรือเลขอ้างอิงอย่างใดอย่างหนึ่ง เหรัญญิกจะตรวจยอดเข้าบัญชีอีกครั้ง</p>
        <button type="submit" class="w-full py-3 bg-emerald-700 hover:bg-emerald-800 text-white rounded-xl text-sm font-semibold flex items-center justify-center gap-2"><i class="fa-solid fa-paper-plane"></i>แจ้งโอนเงิน</button>
      </form>
    </div>`, 'max-w-md');
  bindMemberPayForm(b);
}

/* ผูกฟอร์มแจ้งโอน: เลือกสลิป → อ่าน QR/ตัวอักษร → เติมเฉพาะช่องที่ผู้ใช้ยังไม่ได้แก้ */
function bindMemberPayForm(b) {
  const $ = (id) => document.getElementById(id);
  const fileInput = $('pay-slip-file'), refInput = $('pay-slip-ref'), dateInput = $('pay-date'), timeInput = $('pay-time');
  const touched = new Set();
  [refInput, dateInput, timeInput].forEach((el) => el.addEventListener('input', () => { touched.add(el.id); el.classList.remove('is-autofilled'); }));
  const fill = (el, value) => { if (!value || touched.has(el.id)) return false; el.value = value; el.classList.add('is-autofilled'); return true; };
  const status = (html, tone) => { const s = $('pay-slip-status'); s.innerHTML = html; s.className = 'slip-status ' + (tone || ''); };
  let readToken = 0, thumbUrl = '';

  fileInput.addEventListener('change', async () => {
    const file = fileInput.files[0];
    const token = ++readToken;
    if (thumbUrl) URL.revokeObjectURL(thumbUrl);
    if (!file) { $('pay-slip-empty').classList.remove('hidden'); $('pay-slip-chosen').classList.add('hidden'); $('pay-slip-status').classList.add('hidden'); return; }
    thumbUrl = URL.createObjectURL(file);
    $('pay-slip-thumb').src = thumbUrl; $('pay-slip-name').textContent = file.name;
    $('pay-slip-empty').classList.add('hidden'); $('pay-slip-chosen').classList.remove('hidden'); $('pay-slip-chosen').classList.add('flex');
    const def = slipDefaultDateTime(file);
    fill(dateInput, def.date); fill(timeInput, def.time);
    status('<span class="loading-spinner"></span> กำลังอ่านเลขที่รายการจาก QR บนสลิป…');
    const found = [];
    const qr = await readSlipQr(file).catch(() => null);
    if (token !== readToken) return;
    if (qr && fill(refInput, qr.ref)) found.push('เลขที่รายการ');
    const fromBank = qr && qr.bank ? ` (โอนจากธนาคาร${esc(qr.bank)})` : '';
    status(`<span class="loading-spinner"></span> ${found.length ? 'อ่าน' + found.join(', ') + 'แล้ว · ' : ''}กำลังอ่านวันที่และเวลาโอน…`);
    let txt = null;
    try { txt = await readSlipText(file); } catch (e) { txt = null; }
    if (token !== readToken) return;
    if (txt) {
      if (fill(dateInput, txt.date)) found.push('วันที่');
      if (txt.date && fill(timeInput, txt.time)) found.push('เวลา');
      if (!qr && fill(refInput, txt.ref)) found.push('เลขที่รายการ');
    }
    const warn = txt && txt.amount && Math.abs(txt.amount - Number(b.totalAmount)) > 0.009
      ? `<br><b>ยอดในสลิป ${formatMoney(txt.amount)} บาท ไม่ตรงกับยอดบิล ${formatMoney(b.totalAmount)} บาท</b> กรุณาตรวจสอบ` : '';
    if (found.length) status(`<i class="fa-solid fa-wand-magic-sparkles"></i> <span>กรอก${found.join(', ')}จากสลิปให้แล้ว${fromBank} ตรวจดูว่าตรงกับสลิปหรือไม่${warn}</span>`, warn ? 'is-warn' : 'is-ok');
    else status(`<i class="fa-solid fa-circle-info"></i> <span>อ่านข้อมูลจากรูปนี้ไม่ได้ กรุณากรอกเลขอ้างอิง วันที่ และเวลาเอง (ยังส่งสลิปได้ตามปกติ)${warn}</span>`, 'is-warn');
  });

  $('pay-submit-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    const btn = e.submitter;
    const ref = refInput.value.trim(), file = fileInput.files[0];
    const date = dateInput.value, time = timeInput.value;
    if (!ref && !file) { showToast('กรุณาแนบสลิปหรือกรอกเลขอ้างอิง', 'error'); return; }
    if (!date || !time) { showToast('กรุณากรอกวันที่และเวลาที่โอน', 'error'); (date ? timeInput : dateInput).focus(); return; }
    if (new Date(`${date}T${time}:00+07:00`).getTime() > Date.now() + 10 * 60000) { showToast('วันที่/เวลาโอนอยู่ในอนาคต กรุณาตรวจสอบ', 'error'); dateInput.focus(); return; }
    readToken += 1;                                            // หยุดเติมข้อมูลจากการอ่านที่ยังค้าง
    try {
      let attachmentId = '';
      if (file) attachmentId = (await uploadFile(file, 'bill', b.billId, 'สลิปโอนเงิน', btn)).attachment_id;
      await waterApiRequest('payBill', { bill_id: b.billId, payment_method: 'โอนเงิน', slip_ref: ref, attachment_id: attachmentId, transfer_at: `${date} ${time}` }, '', { busyButton: btn });
    } catch (err) {
      if (!err.toasted) showToast(err.message, 'error');
      if (serverError(err)) refreshSoon();
      return;
    }
    if (thumbUrl) URL.revokeObjectURL(thumbUrl);
    closeModal();
    showToast('ส่งหลักฐานการโอนแล้ว รอเหรัญญิกตรวจสอบ', 'success');
    await loadAppData();
  });
}

/* ---------- 10) Cloudflare Turnstile ----------
   Site key มาจาก Environment Variable TURNSTILE_SITE_KEY (Vercel) → env-config.js
   ไม่ได้ตั้งค่า = ไม่แสดง (เซิร์ฟเวอร์จะบังคับเมื่อมี TURNSTILE_SECRET ใน Script Properties) */
let turnstileWidgetId = null, turnstileToken = '';
function turnstileSiteKey() { return String(window.TURNSTILE_SITE_KEY || '').trim(); }
function initTurnstile() {
  const key = turnstileSiteKey(), box = document.getElementById('turnstile-box');
  if (!key || !box) return;
  box.hidden = false;
  if (window.turnstile) { renderTurnstile(); return; }
  if (document.getElementById('turnstile-script')) return;
  window.onTurnstileLoad = renderTurnstile;
  const s = document.createElement('script');
  s.id = 'turnstile-script'; s.async = true; s.defer = true;
  s.src = 'https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit&onload=onTurnstileLoad';
  s.onerror = () => { box.innerHTML = '<p class="text-xs text-red-600">โหลดระบบยืนยันตัวตนไม่สำเร็จ กรุณาตรวจอินเทอร์เน็ตแล้วรีเฟรชหน้า</p>'; };
  document.head.appendChild(s);
}
function renderTurnstile() {
  const box = document.getElementById('turnstile-box');
  if (!box || !window.turnstile) return;
  if (turnstileWidgetId !== null) { resetTurnstile(); return; }
  turnstileWidgetId = window.turnstile.render(box, {
    sitekey: turnstileSiteKey(), language: 'th', theme: 'light', action: 'login',
    callback: (t) => { turnstileToken = t; if (typeof clearLoginError === 'function') clearLoginError(); },
    'expired-callback': () => { turnstileToken = ''; },
    'error-callback': () => { turnstileToken = ''; }
  });
}
function resetTurnstile() {
  turnstileToken = '';
  if (window.turnstile && turnstileWidgetId !== null) { try { window.turnstile.reset(turnstileWidgetId); } catch (e) { /* ignore */ } }
}
function getTurnstileToken() { return turnstileToken; }
window.addEventListener('DOMContentLoaded', initTurnstile);

/* ---------- ตัวเลขเงินไม่ล้นจอ ----------
   องค์ประกอบที่มี class "fit-money" จะแสดงบรรทัดเดียว และย่อขนาดตัวอักษรลงอัตโนมัติ (ไม่ต่ำกว่า 55%)
   เมื่อยอดเงินยาวเกินความกว้างของการ์ด — ตัวเลขครบทุกหลัก ไม่ถูกตัดทศนิยม */
function fitMoneyElements(root) {
  (root || document).querySelectorAll('.fit-money').forEach((el) => {
    el.style.fontSize = '';
    const width = el.clientWidth;
    if (!width || el.scrollWidth <= width) return;
    const base = parseFloat(getComputedStyle(el).fontSize);
    let size = base;
    while (el.scrollWidth > el.clientWidth && size > base * 0.55) { size -= 1; el.style.fontSize = size + 'px'; }
  });
}
let fitMoneyQueued = false;
function queueFitMoney() {
  if (fitMoneyQueued) return;
  fitMoneyQueued = true;
  requestAnimationFrame(() => { fitMoneyQueued = false; fitMoneyElements(); });
}
new MutationObserver(queueFitMoney).observe(document.body, { childList: true, subtree: true, characterData: true });
window.addEventListener('resize', queueFitMoney);

/* ผู้ใช้น้ำ: แจ้งเตือนเมื่อสถานะบิลของตัวเองเปลี่ยนจากเครื่องอื่น (ออกบิลใหม่ / เหรัญญิกอนุมัติหรือปฏิเสธสลิป) */
function noteMemberBillChanges(prev, next) {
  if (!prev || !next || !currentUser || currentUser.role !== 'member') return;
  const before = new Map(prev.bills.map((b) => [b.billId, b.status]));
  next.bills.forEach((b) => {
    if (String(b.houseNo) !== String(currentUser.houseNo)) return;
    const was = before.get(b.billId), cycle = cycleLabel(normMonth(b.billingMonth));
    if (was === undefined) showToast(`มีบิลค่าน้ำรอบ ${cycle} แล้ว ยอด ${formatMoney(b.totalAmount)} บาท`, 'info');
    else if (was === 'รอตรวจสอบ' && b.status === 'ชำระแล้ว') showToast(`เหรัญญิกยืนยันการชำระบิลรอบ ${cycle} แล้ว ขอบคุณครับ`, 'success');
    else if (was === 'รอตรวจสอบ' && b.status === 'รอชำระเงิน') showToast(`สลิปบิลรอบ ${cycle} ไม่ผ่านการตรวจสอบ กรุณาแจ้งโอนใหม่หรือติดต่อเหรัญญิก`, 'error');
  });
}
