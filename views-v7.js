/* =========================================================================
   VIEWS-V7.JS — ส่วนติดต่อผู้ใช้ที่ปรับใหม่ (โหลดต่อจาก app.js)
   1) ตรวจจับ iOS/Android/แอปติดตั้ง + แถบเมนูล่างแบบ native + เมนู "เพิ่มเติม" (มีปุ่มออกจากระบบ)
   2) แดชบอร์ดตามบทบาท (Admin/เหรัญญิก/เจ้าหน้าที่/ลูกบ้าน)
   3) จดมิเตอร์/ออกบิล: เห็นสถานะ "ออกแล้ว/ยังไม่ออก" ต่อรอบบิล และกันออกซ้ำ
   4) รายการบิล (การ์ดบนมือถือ), รับเงินสด, ชำระเงินของลูกบ้าน
   5) สีธีมที่ Admin ตั้ง ใช้กับทุกคน
========================================================================= */

/* ---------- 1. Platform ---------- */
const PLATFORM = (() => {
  const ua = navigator.userAgent || '';
  const isIOS = /iPad|iPhone|iPod/.test(ua) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
  const isAndroid = /Android/i.test(ua);
  const standalone = (window.matchMedia && window.matchMedia('(display-mode: standalone)').matches) || navigator.standalone === true;
  return { isIOS, isAndroid, isMobile: isIOS || isAndroid, standalone };
})();
(function markPlatform() {
  const c = document.documentElement.classList;
  if (PLATFORM.isIOS) c.add('is-ios');
  if (PLATFORM.isAndroid) c.add('is-android');
  if (PLATFORM.standalone) c.add('is-standalone');
  if (PLATFORM.isMobile) c.add('is-mobile');
})();

let deferredInstallPrompt = null;
window.addEventListener('beforeinstallprompt', (e) => { e.preventDefault(); deferredInstallPrompt = e; });
window.addEventListener('appinstalled', () => { deferredInstallPrompt = null; closeMoreSheet(); });

async function installApp() {
  if (!deferredInstallPrompt) return;
  deferredInstallPrompt.prompt();
  try { await deferredInstallPrompt.userChoice; } catch (e) { /* ignore */ }
  deferredInstallPrompt = null;
  renderMoreSheet();
}

/* ---------- ตัวช่วยทั่วไป ---------- */
const TH_MONTHS = ['มกราคม', 'กุมภาพันธ์', 'มีนาคม', 'เมษายน', 'พฤษภาคม', 'มิถุนายน', 'กรกฎาคม', 'สิงหาคม', 'กันยายน', 'ตุลาคม', 'พฤศจิกายน', 'ธันวาคม'];
function nowCycle() { const d = new Date(); return { m: ('0' + (d.getMonth() + 1)).slice(-2), y: String(d.getFullYear() + 543) }; }
function normMonth(v) {
  const m = String(v || '').trim().match(/^(\d{1,2})\s*\/\s*(\d{4})$/);
  return m ? ('0' + parseInt(m[1], 10)).slice(-2) + '/' + m[2] : String(v || '').trim();
}
function cycleLabel(key) {
  const m = String(key).match(/^(\d{2})\/(\d{4})$/);
  return m ? TH_MONTHS[parseInt(m[1], 10) - 1] + ' ' + m[2] : key;
}
function billSortKey(b) {
  const m = normMonth(b.billingMonth).match(/^(\d{2})\/(\d{4})$/);
  const ym = m ? Number(m[2]) * 100 + Number(m[1]) : 0;
  const ts = Number((String(b.billId).match(/(\d{10,})$/) || [])[1] || 0);
  return ym * 1e14 + ts;
}
function sortBillsDesc(list) { return [...list].sort((a, b) => billSortKey(b) - billSortKey(a)); }
function sumBy(list, pick) { return list.reduce((s, x) => s + Number(pick(x) || 0), 0); }
function billsByHouse(cycle) {
  const map = new Map();
  appState.bills.forEach((b) => { if (normMonth(b.billingMonth) === cycle) map.set(String(b.houseNo).trim(), b); });
  return map;
}
function copyText(text, label) {
  const done = () => showToast('คัดลอก' + label + 'แล้ว', 'success');
  if (navigator.clipboard && navigator.clipboard.writeText) { navigator.clipboard.writeText(text).then(done).catch(() => fallbackCopy(text, done)); return; }
  fallbackCopy(text, done);
}
function fallbackCopy(text, done) {
  const ta = document.createElement('textarea'); ta.value = text; ta.style.position = 'fixed'; ta.style.opacity = '0';
  document.body.appendChild(ta); ta.select();
  try { document.execCommand('copy'); done(); } catch (e) { showToast('คัดลอกไม่สำเร็จ กรุณาคัดลอกด้วยตนเอง', 'error'); }
  ta.remove();
}
function statusBadge(status) {
  const cls = status === 'ชำระแล้ว' ? 'bg-emerald-100 text-emerald-700' : status === 'รอตรวจสอบ' ? 'bg-blue-100 text-blue-700' : 'bg-amber-100 text-amber-700';
  const icon = status === 'ชำระแล้ว' ? 'fa-circle-check' : status === 'รอตรวจสอบ' ? 'fa-hourglass-half' : 'fa-clock';
  return `<span class="inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-[11px] font-semibold ${cls}"><i class="fa-solid ${icon}" aria-hidden="true"></i>${escapeHtml(status)}</span>`;
}

/* ---------- แถบเมนูล่าง (มือถือ) ---------- */
const BOTTOM_TABS = {
  admin: [['dashboard', 'ภาพรวม', 'fa-chart-pie'], ['billing-create', 'จดมิเตอร์', 'fa-gauge-high'], ['billing-history', 'บิล', 'fa-file-invoice'], ['fin-overview', 'การเงิน', 'fa-sack-dollar']],
  treasurer: [['fin-overview', 'สรุป', 'fa-chart-line'], ['fin-payers', 'ตรวจสลิป', 'fa-receipt'], ['fin-collectors', 'เงินสด', 'fa-money-bill-transfer'], ['billing-unpaid', 'บิลค้าง', 'fa-file-circle-exclamation']],
  collector: [['collect', 'เก็บเงิน', 'fa-hand-holding-dollar']],
  staff: [['billing-create', 'จดมิเตอร์', 'fa-gauge-high'], ['billing-unpaid', 'บิลค้าง', 'fa-file-circle-exclamation'], ['billing-history', 'บิล', 'fa-file-invoice'], ['master-members', 'ทะเบียน', 'fa-users']],
  member: [['dashboard', 'หน้าหลัก', 'fa-house'], ['billing-unpaid', 'ชำระเงิน', 'fa-credit-card'], ['billing-history', 'บิลของฉัน', 'fa-file-invoice']]
};
function tabBadge(routeId) {
  if (!appState || !currentUser) return 0;
  const role = currentUser.role;
  if (routeId === 'fin-payers' || (routeId === 'fin-overview' && role === 'admin')) return appState.bills.filter((b) => b.status === 'รอตรวจสอบ').length;
  if (routeId === 'billing-unpaid' && role === 'member') return getVisibleBills().filter((b) => b.status === 'รอชำระเงิน').length;
  if ((routeId === 'billing-unpaid' && role === 'staff') || (routeId === 'collect' && role === 'collector')) return appState.bills.filter((b) => b.status === 'รอชำระเงิน').length;
  return 0;
}
function renderBottomNav() {
  const nav = document.getElementById('bottom-nav');
  if (!nav || !currentUser) return;
  const tabs = BOTTOM_TABS[currentUser.role] || [];
  const inTabs = tabs.some((t) => t[0] === activeRoute);
  const item = (id, label, icon, active, onclick, badge) => `
    <button type="button" onclick="${onclick}" ${active ? 'aria-current="page"' : ''} class="bn-item ${active ? 'is-active' : ''}">
      <span class="bn-icon"><i class="fa-solid ${icon}" aria-hidden="true"></i>${badge ? `<span class="bn-badge">${badge > 99 ? '99+' : badge}</span>` : ''}</span>
      <span class="bn-label">${label}</span>
    </button>`;
  nav.innerHTML = tabs.map((t) => item(t[0], t[1], t[2], activeRoute === t[0], `navigateTo('${t[0]}')`, tabBadge(t[0]))).join('')
    + item('more', 'เพิ่มเติม', 'fa-ellipsis', !inTabs, 'openMoreSheet()', 0);
  nav.hidden = false;
}

/* ---------- เมนู "เพิ่มเติม" (bottom sheet): เมนูที่เหลือ + บัญชี + ออกจากระบบ ---------- */
function openMoreSheet() {
  if (!currentUser) return;
  let sheet = document.getElementById('more-sheet');
  if (!sheet) {
    sheet = document.createElement('div');
    sheet.id = 'more-sheet';
    sheet.className = 'more-sheet';
    sheet.innerHTML = '<div class="more-backdrop" onclick="closeMoreSheet()"></div><div class="more-panel" role="dialog" aria-modal="true" aria-label="เมนูเพิ่มเติมและบัญชี"></div>';
    document.body.appendChild(sheet);
  }
  renderMoreSheet();
  requestAnimationFrame(() => sheet.classList.add('is-open'));
  document.body.classList.add('no-scroll');
}
function closeMoreSheet() {
  const sheet = document.getElementById('more-sheet');
  if (!sheet || !sheet.classList.contains('is-open')) return;
  sheet.classList.remove('is-open');
  document.body.classList.remove('no-scroll');
}
function renderMoreSheet() {
  const panel = document.querySelector('#more-sheet .more-panel');
  if (!panel || !currentUser) return;
  const role = currentUser.role;
  const tabIds = (BOTTOM_TABS[role] || []).map((t) => t[0]);
  const links = [];
  MENU_STRUCTURE.forEach((item) => {
    if (!itemAllowed(item, role)) return;
    const entries = item.type === 'group' ? item.children.filter((c) => itemAllowed(c, role)) : [item];
    entries.forEach((e) => { if (!tabIds.includes(e.id)) links.push(e); });
  });
  const installHtml = PLATFORM.standalone ? '' : deferredInstallPrompt
    ? '<button type="button" onclick="installApp()" class="more-action"><i class="fa-solid fa-download"></i><span>ติดตั้งแอปบนหน้าจอโฮม</span></button>'
    : PLATFORM.isIOS ? '<p class="more-hint"><i class="fa-solid fa-circle-info"></i> iPhone/iPad: กดปุ่มแชร์ <i class="fa-solid fa-arrow-up-from-bracket"></i> แล้วเลือก “เพิ่มไปยังหน้าจอโฮม” เพื่อใช้งานเหมือนแอป</p>' : '';
  panel.innerHTML = `
    <div class="more-grab" aria-hidden="true"></div>
    <div class="more-user">
      <div class="more-avatar">${escapeHtml(currentUser.fullName.charAt(0))}</div>
      <div class="min-w-0"><div class="font-bold text-slate-800 truncate">${escapeHtml(currentUser.fullName)}</div>
        <div class="text-xs text-slate-500 truncate">${escapeHtml(getRoleLabel(role))}${role === 'member' && currentUser.houseNo ? ' · บ้านเลขที่ ' + escapeHtml(currentUser.houseNo) : ''}</div></div>
    </div>
    ${links.length ? `<div class="more-grid">${links.map((l) => `<button type="button" onclick="navigateTo('${l.id}')" class="more-tile"><i class="${l.icon || 'fa-solid fa-circle'}"></i><span>${escapeHtml(menuLabel(l, role))}</span></button>`).join('')}</div>` : ''}
    <div class="more-actions">
      <button type="button" onclick="closeMoreSheet();refreshDataNow()" class="more-action"><i class="fa-solid fa-rotate"></i><span>รีเฟรชข้อมูลล่าสุด</span></button>
      ${installHtml}
      <button type="button" onclick="closeMoreSheet();lockSessionNow()" class="more-action"><i class="fa-solid fa-lock"></i><span>ล็อกหน้าจอ</span></button>
      <button type="button" onclick="closeMoreSheet();logoutUser()" class="more-action more-danger"><i class="fa-solid fa-right-from-bracket"></i><span>ออกจากระบบ</span></button>
    </div>`;
}
document.addEventListener('keydown', (e) => { if (e.key === 'Escape') closeMoreSheet(); });

/* รีเฟรชข้อมูลเงียบ ๆ ทุก 1 นาทีเมื่อเปิดหน้าจออยู่ → การเปลี่ยนสีธีม/บิลใหม่จากเครื่องอื่นตามมาเอง */
setInterval(() => { if (!document.hidden && typeof refreshIfStale === 'function') refreshIfStale(120000); }, 60000);

/* ---------- 2. Dashboard ---------- */
let pendingPreselectHouse = '';   // กดชื่อบ้านจากแดชบอร์ด → ไปหน้าจดมิเตอร์พร้อมเลือกบ้านนั้น

function kpiCard({ label, value, sub, icon, tone = 'slate', onclick = '' }) {
  const tones = { emerald: 'bg-emerald-50 text-emerald-600', amber: 'bg-amber-50 text-amber-600', blue: 'bg-blue-50 text-blue-600', red: 'bg-red-50 text-red-600', indigo: 'bg-indigo-50 text-indigo-600', slate: 'bg-slate-100 text-slate-600', theme: 'bg-theme-light text-theme-primary' };
  const tag = onclick ? 'button type="button" onclick="' + onclick + '"' : 'div';
  const close = onclick ? 'button' : 'div';
  return `<${tag} class="kpi-card text-left bg-white p-4 rounded-2xl shadow-xs border border-slate-200/80 w-full">
    <div class="flex items-center justify-between text-slate-500 text-xs"><span>${label}</span><span class="w-8 h-8 rounded-lg ${tones[tone]} flex items-center justify-center"><i class="fa-solid ${icon}" aria-hidden="true"></i></span></div>
    <div class="fit-money text-xl font-bold text-slate-800 mt-2">${value}</div>
    <div class="text-[11px] text-slate-400 mt-1">${sub || ''}</div></${close}>`;
}

function renderDashboardView(container) {
  if (currentUser.role === 'member') { renderMemberHome(container); return; }
  const role = currentUser.role, money = ['admin', 'treasurer'].includes(role), canBill = ['admin', 'staff'].includes(role);
  const cyc = nowCycle(), key = cyc.m + '/' + cyc.y;
  const members = appState.members, bills = appState.bills;
  const billedMap = billsByHouse(key);
  const cycleBills = [...billedMap.values()];
  const unbilled = members.filter((m) => !billedMap.has(String(m.houseNo).trim()));
  const paid = bills.filter((b) => b.status === 'ชำระแล้ว'), unpaid = bills.filter((b) => b.status === 'รอชำระเงิน'), pending = bills.filter((b) => b.status === 'รอตรวจสอบ');
  const cycleBilledAmt = sumBy(cycleBills, (b) => b.totalAmount);
  const cyclePaid = cycleBills.filter((b) => b.status === 'ชำระแล้ว');
  const cyclePaidAmt = sumBy(cyclePaid, (b) => b.totalAmount);
  const rate = cycleBilledAmt ? Math.round((cyclePaidAmt / cycleBilledAmt) * 100) : 0;
  const pct = members.length ? Math.round((billedMap.size / members.length) * 100) : 0;
  const oldUnpaid = unpaid.filter((b) => normMonth(b.billingMonth) !== key);
  const cycleUnits = sumBy(cycleBills, (b) => b.units);
  const fin = money && typeof computeFinancialMetrics === 'function' ? computeFinancialMetrics() : null;

  const cards = [
    kpiCard({ label: 'ออกบิลรอบนี้แล้ว', value: `${billedMap.size}<span class="text-sm font-normal text-slate-400"> / ${members.length} หลัง</span>`, sub: `<div class="progress mt-1"><span style="width:${pct}%"></span></div>รอบ ${cycleLabel(key)}`, icon: 'fa-file-circle-check', tone: 'theme', onclick: canBill ? "navigateTo('billing-create')" : '' }),
    money
      ? kpiCard({ label: 'เก็บเงินแล้วรอบนี้', value: formatMoney(cyclePaidAmt) + ' ฿', sub: `จากยอดบิล ${formatMoney(cycleBilledAmt)} ฿ (${rate}%)`, icon: 'fa-circle-check', tone: 'emerald' })
      : kpiCard({ label: 'ชำระแล้วรอบนี้', value: `${cyclePaid.length} บิล`, sub: `จากที่ออก ${cycleBills.length} บิล`, icon: 'fa-circle-check', tone: 'emerald' }),
    kpiCard({ label: 'ค้างชำระทั้งหมด', value: money ? formatMoney(sumBy(unpaid, (b) => b.totalAmount)) + ' ฿' : `${unpaid.length} บิล`, sub: `${unpaid.length} บิล${oldUnpaid.length ? ` · ค้างข้ามรอบ ${oldUnpaid.length}` : ''}`, icon: 'fa-clock', tone: oldUnpaid.length ? 'red' : 'amber', onclick: "navigateTo('billing-unpaid')" }),
    kpiCard({ label: 'รอตรวจสลิปโอน', value: money ? formatMoney(sumBy(pending, (b) => b.totalAmount)) + ' ฿' : `${pending.length} บิล`, sub: `${pending.length} รายการรอเหรัญญิก`, icon: 'fa-hourglass-half', tone: 'blue', onclick: money ? "navigateTo('fin-payers')" : "navigateTo('billing-unpaid')" })
  ];
  if (money) {
    cards.push(
      kpiCard({ label: 'เงินสดค้างนำส่ง', value: formatMoney(fin ? fin.cashOutstanding : 0) + ' ฿', sub: 'เจ้าหน้าที่เก็บแล้ว ยังไม่ส่งเหรัญญิก', icon: 'fa-money-bill-transfer', tone: fin && fin.cashOutstanding > 0 ? 'red' : 'slate', onclick: "navigateTo('fin-collectors')" }),
      kpiCard({ label: 'รายรับสะสมที่ยืนยันแล้ว', value: formatMoney(sumBy(paid, (b) => b.totalAmount)) + ' ฿', sub: `สด ${formatMoney(sumBy(paid.filter((b) => b.paymentMethod === 'เงินสด'), (b) => b.totalAmount))} · โอน ${formatMoney(sumBy(paid.filter((b) => b.paymentMethod === 'โอนเงิน'), (b) => b.totalAmount))}`, icon: 'fa-sack-dollar', tone: 'emerald' })
    );
  }
  cards.push(
    kpiCard({ label: 'น้ำที่ใช้รอบนี้', value: `${cycleUnits.toLocaleString()} <span class="text-xs font-normal text-slate-500">หน่วย</span>`, sub: cycleBills.length ? `เฉลี่ย ${(cycleUnits / cycleBills.length).toFixed(1)} หน่วย/หลัง` : 'ยังไม่มีบิลรอบนี้', icon: 'fa-water', tone: 'indigo' }),
    kpiCard({ label: 'ผู้ใช้น้ำทั้งหมด', value: `${members.length} หลัง`, sub: `อัตรา ${appState.rates.pricePerUnit} บาท/หน่วย`, icon: 'fa-house', tone: 'slate', onclick: "navigateTo('master-members')" })
  );

  // บ้านที่ยังไม่ออกบิลรอบนี้
  const chips = unbilled.slice(0, 24).map((m) => canBill
    ? `<button type="button" onclick="goBillHouse('${escapeHtml(m.houseNo)}')" class="house-chip">${escapeHtml(m.houseNo)}</button>`
    : `<span class="house-chip is-static">${escapeHtml(m.houseNo)}</span>`).join('');
  const unbilledHtml = `
    <section class="bg-white p-4 sm:p-5 rounded-2xl shadow-xs border border-slate-200/80">
      <div class="flex items-center justify-between gap-2 mb-3">
        <h3 class="font-bold text-sm text-slate-800"><i class="fa-solid fa-gauge-high text-theme-primary mr-1"></i>ยังไม่ได้ออกบิลรอบ ${cycleLabel(key)} (${unbilled.length})</h3>
        ${canBill && unbilled.length ? `<button type="button" onclick="navigateTo('billing-create')" class="text-xs text-theme-primary font-semibold">ไปจดมิเตอร์ →</button>` : ''}
      </div>
      ${unbilled.length ? `<div class="flex flex-wrap gap-1.5">${chips}${unbilled.length > 24 ? `<span class="text-xs text-slate-400 self-center">+${unbilled.length - 24} หลัง</span>` : ''}</div>`
        : '<p class="text-sm text-emerald-600"><i class="fa-solid fa-circle-check mr-1"></i>ออกบิลครบทุกหลังแล้ว</p>'}
    </section>`;

  // บ้านที่ค้างมากที่สุด
  const byHouse = new Map();
  unpaid.forEach((b) => { const k = b.houseNo; const o = byHouse.get(k) || { houseNo: k, name: b.memberName, count: 0, amount: 0 }; o.count += 1; o.amount += Number(b.totalAmount); byHouse.set(k, o); });
  const topOverdue = [...byHouse.values()].sort((a, b) => b.amount - a.amount).slice(0, 5);
  const overdueHtml = `
    <section class="bg-white p-4 sm:p-5 rounded-2xl shadow-xs border border-slate-200/80">
      <h3 class="font-bold text-sm text-slate-800 mb-3"><i class="fa-solid fa-triangle-exclamation text-amber-500 mr-1"></i>บ้านที่ค้างชำระสูงสุด</h3>
      ${topOverdue.length ? `<ul class="divide-y divide-slate-100">${topOverdue.map((o) => `<li class="py-2 flex items-center justify-between gap-3 text-sm"><span class="min-w-0"><b class="text-theme-primary">${escapeHtml(o.houseNo)}</b> <span class="text-slate-600">${escapeHtml(o.name)}</span></span><span class="text-right shrink-0"><b>${money ? formatMoney(o.amount) + ' ฿' : o.count + ' บิล'}</b>${money ? `<span class="block text-[11px] text-slate-400">${o.count} บิล</span>` : ''}</span></li>`).join('')}</ul>`
        : '<p class="text-sm text-emerald-600"><i class="fa-solid fa-circle-check mr-1"></i>ไม่มียอดค้างชำระ</p>'}
    </section>`;

  const logs = (appState.auditLogs || []).slice(0, 6);
  const activityHtml = role === 'admin' ? `
    <section class="bg-white p-4 sm:p-5 rounded-2xl shadow-xs border border-slate-200/80">
      <h3 class="font-bold text-sm text-slate-800 mb-3"><i class="fa-solid fa-clock-rotate-left text-slate-500 mr-1"></i>กิจกรรมล่าสุดในระบบ</h3>
      ${logs.length ? `<ul class="divide-y divide-slate-100 text-xs">${logs.map((l) => `<li class="py-2"><div class="font-semibold text-slate-700">${escapeHtml(l.action)}</div><div class="text-slate-500">${escapeHtml(l.actor)} · ${escapeHtml(l.timestamp)}</div></li>`).join('')}</ul>` : '<p class="text-sm text-slate-400">ยังไม่มีบันทึกกิจกรรม</p>'}
    </section>` : '';

  const recent = sortBillsDesc(bills).slice(0, 6);
  container.innerHTML = `
    <div class="grid grid-cols-2 lg:grid-cols-4 gap-3 sm:gap-4">${cards.join('')}</div>
    <div class="grid grid-cols-1 lg:grid-cols-2 gap-4 sm:gap-5">${unbilledHtml}${overdueHtml}</div>
    <div class="grid grid-cols-1 lg:grid-cols-2 gap-4 sm:gap-5">
      <div class="bg-white p-4 sm:p-5 rounded-2xl shadow-xs border border-slate-200/80">
        <h3 class="font-bold text-sm text-slate-800 mb-3"><i class="fa-solid fa-chart-column text-theme-primary mr-1"></i>ยอดบิลแยกตามรอบ (6 รอบล่าสุด)</h3>
        <canvas id="dashChartRevenue" height="170"></canvas>
      </div>
      <div class="bg-white p-4 sm:p-5 rounded-2xl shadow-xs border border-slate-200/80">
        <h3 class="font-bold text-sm text-slate-800 mb-3"><i class="fa-solid fa-droplet text-cyan-600 mr-1"></i>สัดส่วนสถานะการชำระเงิน</h3>
        <div class="max-w-[260px] mx-auto"><canvas id="dashChartStatus" height="170"></canvas></div>
      </div>
    </div>
    ${activityHtml}
    <section class="bg-white rounded-2xl shadow-xs border border-slate-200/80 overflow-hidden">
      <div class="p-4 sm:p-5 border-b border-slate-100 flex items-center justify-between">
        <h3 class="font-bold text-sm text-slate-800">บิลล่าสุด</h3>
        <button type="button" onclick="navigateTo('billing-history')" class="text-xs text-theme-primary font-semibold">ดูทั้งหมด →</button>
      </div>
      <div class="hidden lg:block overflow-x-auto"><table class="w-full text-left border-collapse text-sm">
        <thead><tr class="bg-slate-50 text-slate-600 border-b"><th class="p-3">รอบบิล</th><th class="p-3">บ้านเลขที่</th><th class="p-3">ชื่อ</th><th class="p-3 text-right">หน่วย</th><th class="p-3 text-right">ยอดรวม</th><th class="p-3">สถานะ</th><th class="p-3 text-center">จัดการ</th></tr></thead>
        <tbody class="divide-y divide-slate-100">${recent.map(renderBillTableRow).join('') || '<tr><td colspan="7" class="p-6 text-center text-slate-400">ยังไม่มีบิล</td></tr>'}</tbody></table></div>
      <div class="lg:hidden p-3 grid gap-3">${recent.map(renderBillCard).join('') || '<p class="text-center text-slate-400 text-sm p-4">ยังไม่มีบิล</p>'}</div>
    </section>`;

  if (!window.Chart) return;
  const cycles = [...new Set(bills.map((b) => normMonth(b.billingMonth)))].sort((a, b) => (a.slice(3) + a.slice(0, 2)).localeCompare(b.slice(3) + b.slice(0, 2))).slice(-6);
  const c1 = new Chart(document.getElementById('dashChartRevenue'), {
    type: 'bar',
    data: { labels: cycles.map(cycleLabel), datasets: [
      { label: 'ชำระแล้ว (บาท)', data: cycles.map((c) => sumBy(bills.filter((b) => normMonth(b.billingMonth) === c && b.status === 'ชำระแล้ว'), (b) => b.totalAmount)), backgroundColor: '#10b981', borderRadius: 6 },
      { label: 'ยังไม่ชำระ/รอตรวจ (บาท)', data: cycles.map((c) => sumBy(bills.filter((b) => normMonth(b.billingMonth) === c && b.status !== 'ชำระแล้ว'), (b) => b.totalAmount)), backgroundColor: '#f59e0b', borderRadius: 6 }
    ] },
    options: { responsive: true, plugins: { legend: { position: 'bottom' } }, scales: { x: { stacked: true }, y: { stacked: true, beginAtZero: true } } }
  });
  const c2 = new Chart(document.getElementById('dashChartStatus'), {
    type: 'doughnut',
    data: { labels: ['ชำระแล้ว', 'รอตรวจสลิป', 'ยังไม่ชำระ'], datasets: [{ data: [paid.length, pending.length, unpaid.length], backgroundColor: ['#10b981', '#3b82f6', '#f59e0b'], borderWidth: 0 }] },
    options: { responsive: true, plugins: { legend: { position: 'bottom' } } }
  });
  activeCharts.push(c1, c2);
}

function goBillHouse(houseNo) {
  pendingPreselectHouse = String(houseNo);
  navigateTo('billing-create', true);
}

/* หน้าหลักของลูกบ้าน (แบบ "ใบแจ้งค่าน้ำ"): บิลล่าสุดหน้าตาเหมือนบิลกระดาษ อ่านจากบนลงล่างได้ว่าทำไมต้องจ่ายเท่านี้
   กด "ชำระเงิน" แล้วค่อยเปิดหน้าต่างโอน/แนบสลิป (มือถือเป็นแผ่นล่าง เดสก์ท็อปเป็นป๊อปอัป) */
const MEMBER_STAMP = { 'รอชำระเงิน': ['ยังไม่ชำระ', 'is-due'], 'รอตรวจสอบ': ['รอตรวจสอบ', 'is-pending'], 'ชำระแล้ว': ['ชำระแล้ว', 'is-paid'] };
const TH_MONTHS_SHORT = ['ม.ค.', 'ก.พ.', 'มี.ค.', 'เม.ย.', 'พ.ค.', 'มิ.ย.', 'ก.ค.', 'ส.ค.', 'ก.ย.', 'ต.ค.', 'พ.ย.', 'ธ.ค.'];
function shortCycle(billingMonth) {                 // "11/2569" → "พ.ย. 69"
  const m = /^(\d{2})\/(\d{4})$/.exec(normMonth(billingMonth));
  return m ? `${TH_MONTHS_SHORT[Number(m[1]) - 1] || m[1]} ${m[2].slice(-2)}` : cycleLabel(normMonth(billingMonth));
}
function formatTransferAt(v) {                     // "2026-12-02 10:32" → "2 ธ.ค. 69 10:32 น."
  const m = /^(\d{4})-(\d{2})-(\d{2}) (\d{2}):(\d{2})$/.exec(String(v || ''));
  return m ? `${Number(m[3])} ${TH_MONTHS_SHORT[Number(m[2]) - 1]} ${String(Number(m[1]) + 543).slice(-2)} ${m[4]}:${m[5]} น.` : String(v || '');
}
const meterDigits = (v) => escapeHtml(String(v ?? 0).padStart(5, '0'));

function memberBillSlip(b, prevBill) {
  const [stampText, stampCls] = MEMBER_STAMP[b.status] || [b.status, 'is-due'];
  const rate = b.units > 0 ? b.waterCost / b.units : 0;
  const diff = prevBill ? b.units - prevBill.units : null;
  const diffText = diff === null ? '' : diff === 0 ? ' · เท่ากับเดือนก่อน' : ` · ${diff > 0 ? 'มากกว่า' : 'น้อยกว่า'}เดือนก่อน ${Math.abs(diff)} หน่วย`;
  const line = (label, v) => `<div class="mb-line"><span>${label}</span><span>${formatMoney(v)}</span></div>`;
  return `<article class="mb-slip" aria-label="ใบแจ้งค่าน้ำรอบ ${escapeHtml(cycleLabel(normMonth(b.billingMonth)))}">
    <div class="mb-head">
      <div class="min-w-0"><h2>ใบแจ้งค่าน้ำประปา</h2><p>รอบ ${escapeHtml(cycleLabel(normMonth(b.billingMonth)))} · เลขที่ ${escapeHtml(b.billId)}</p></div>
      <span class="mb-stamp ${stampCls}">${escapeHtml(stampText)}</span>
    </div>
    <div class="mb-meter"><div><span>ครั้งก่อน</span><b>${meterDigits(b.prevMeter)}</b></div><i class="fa-solid fa-arrow-right" aria-hidden="true"></i><div><span>ครั้งนี้</span><b>${meterDigits(b.currMeter)}</b></div></div>
    <div class="mb-use">ใช้น้ำ <b>${escapeHtml(b.units)}</b> หน่วย${diffText}</div>
    ${line(rate ? `ค่าน้ำ ${b.units} หน่วย × ${formatMoney(rate)} บาท` : 'ค่าน้ำ', b.waterCost)}
    ${b.serviceFee ? line('ค่าบริการ', b.serviceFee) : ''}
    ${b.meterFee ? line('ค่ารักษามิเตอร์', b.meterFee) : ''}
    ${b.vat ? line('ภาษีมูลค่าเพิ่ม', b.vat) : ''}
    <div class="mb-total"><span>${b.status === 'ชำระแล้ว' ? 'ยอดที่ชำระ' : 'รวมที่ต้องชำระ'}</span><b class="fit-money">${formatMoney(b.totalAmount)}<small>บาท</small></b></div>
  </article><div class="mb-tear" aria-hidden="true"></div>`;
}

function memberSlipActions(b, due) {
  const receipt = `<button type="button" onclick="openReceiptModal('${escapeHtml(b.billId)}')" class="mb-btn mb-btn-ghost" aria-label="${b.status === 'ชำระแล้ว' ? 'ดูใบเสร็จ' : 'ดูใบแจ้งหนี้ / พิมพ์'}"><i class="fa-solid fa-print" aria-hidden="true"></i><span class="hidden sm:inline">${b.status === 'ชำระแล้ว' ? 'ใบเสร็จ' : 'พิมพ์'}</span></button>`;
  let main = '', note = '';
  if (b.status === 'รอชำระเงิน') {
    main = `<button type="button" onclick="openMemberPayModal('${escapeHtml(b.billId)}')" class="mb-btn mb-btn-pay"><i class="fa-solid fa-qrcode" aria-hidden="true"></i> ชำระเงิน</button>`;
    note = 'จ่ายเงินสดกับผู้เก็บเงินได้ ไม่ต้องกดแจ้งในระบบ';
  } else if (b.status === 'รอตรวจสอบ') {
    main = `<div class="mb-state is-pending"><i class="fa-solid fa-hourglass-half" aria-hidden="true"></i><span>แจ้งโอนแล้ว${b.transferAt ? ' · โอนเมื่อ ' + escapeHtml(formatTransferAt(b.transferAt)) : ''}<br><small>รอเหรัญญิกตรวจสอบ หน้านี้จะอัปเดตเองเมื่อตรวจเสร็จ</small></span></div>`;
  } else {
    main = `<div class="mb-state is-paid"><i class="fa-solid fa-circle-check" aria-hidden="true"></i><span>ชำระเรียบร้อยแล้ว${b.paidDate ? '<br><small>' + escapeHtml(b.paidDate) + '</small>' : ''}</span></div>`;
  }
  const more = due.length > 1 ? `<button type="button" onclick="navigateTo('billing-unpaid')" class="mb-more"><i class="fa-solid fa-triangle-exclamation" aria-hidden="true"></i> ยังมีบิลค้างรวม ${due.length} บิล ${formatMoney(sumBy(due, (x) => x.totalAmount))} บาท · ดูทั้งหมด</button>` : '';
  return `<div class="mb-actions">${main}${receipt}</div>${note ? `<p class="mb-note">${note}</p>` : ''}${more}`;
}

function renderMemberHome(container) {
  const mine = sortBillsDesc(getVisibleBills());
  const due = mine.filter((b) => b.status === 'รอชำระเงิน');
  const pending = mine.filter((b) => b.status === 'รอตรวจสอบ');
  const focus = due[0] || pending[0] || mine[0];
  const prevOf = (b) => mine[mine.indexOf(b) + 1];
  const others = mine.filter((b) => b !== focus).slice(0, 4);
  const series = mine.slice(0, 12).reverse();
  const avg = series.length ? sumBy(series, (b) => b.units) / series.length : 0;
  const subtitle = due.length ? `มีค่าน้ำ ${due.length} บิลที่ยังไม่ชำระ` : pending.length ? 'แจ้งโอนแล้ว รอเหรัญญิกตรวจสอบ' : mine.length ? 'ไม่มียอดค้างชำระ ขอบคุณที่ชำระตรงเวลา' : 'ยังไม่มีบิลค่าน้ำ';

  container.innerHTML = `
    <header class="mb-hello">
      <div class="min-w-0"><p>สวัสดี</p><h1 class="truncate">คุณ${escapeHtml(currentUser.fullName)}</h1><p class="mb-sub">${subtitle}</p></div>
      <div class="flex items-center gap-2 shrink-0">
        <span class="mb-house"><small>บ้านเลขที่</small>${escapeHtml(currentUser.houseNo || '-')}</span>
        <button type="button" onclick="logoutUser()" class="mb-logout lg:hidden" aria-label="ออกจากระบบ" title="ออกจากระบบ"><i class="fa-solid fa-right-from-bracket" aria-hidden="true"></i><span class="hidden sm:inline">ออกจากระบบ</span></button>
      </div>
    </header>
    <div class="mb-grid">
      <div class="mb-col">
        ${focus ? memberBillSlip(focus, prevOf(focus)) + memberSlipActions(focus, due)
          : '<div class="mb-empty"><i class="fa-solid fa-file-invoice" aria-hidden="true"></i><p>ยังไม่มีบิลค่าน้ำ เมื่อผู้จดมิเตอร์ออกบิลแล้วจะแสดงที่นี่ทันที</p></div>'}
      </div>
      <div class="mb-col">
        ${series.length > 1 ? `<section class="mb-card">
          <div class="mb-card-h"><h3>การใช้น้ำย้อนหลัง</h3><span>เฉลี่ย ${avg.toFixed(1)} หน่วย/เดือน</span></div>
          <div class="mb-chart"><canvas id="memberUsageChart" role="img" aria-label="กราฟหน่วยน้ำที่ใช้ ${series.length} เดือนล่าสุด"></canvas></div>
        </section>` : ''}
        ${others.length ? `<section class="mb-card">
          <div class="mb-card-h"><h3>บิลก่อนหน้า</h3><button type="button" onclick="navigateTo('billing-history')" class="mb-link">ดูทั้งหมด</button></div>
          <div class="mb-rows">${others.map((b) => `<button type="button" onclick="openReceiptModal('${escapeHtml(b.billId)}')" class="mb-row">
            <span class="mb-row-m">${escapeHtml(shortCycle(b.billingMonth))}</span>
            <span class="mb-row-u">${escapeHtml(b.units)} หน่วย ${statusBadge(b.status)}</span>
            <b>${formatMoney(b.totalAmount)}</b></button>`).join('')}</div>
        </section>` : ''}
      </div>
    </div>`;

  if (series.length > 1 && window.Chart) {
    const css = getComputedStyle(document.documentElement);
    const primary = css.getPropertyValue('--primary').trim() || '#1d4ed8';
    const light = css.getPropertyValue('--primary-border').trim() || '#bfdbfe';
    const focusIdx = series.indexOf(focus);
    activeCharts.push(new Chart(document.getElementById('memberUsageChart'), {
      data: {
        labels: series.map((b) => shortCycle(b.billingMonth)),
        datasets: [
          { type: 'bar', label: 'หน่วยที่ใช้', data: series.map((b) => b.units), backgroundColor: series.map((_, i) => (i === focusIdx ? primary : light)), borderRadius: 6, maxBarThickness: 36, order: 2 },
          { type: 'line', label: 'ค่าเฉลี่ย', data: series.map(() => Number(avg.toFixed(1))), borderColor: '#64748b', borderDash: [5, 4], borderWidth: 1.5, pointRadius: 0, order: 1 }
        ]
      },
      options: {
        responsive: true, maintainAspectRatio: false, animation: false,
        plugins: { legend: { display: false }, tooltip: { callbacks: { label: (ctx) => ctx.datasetIndex === 0 ? `${ctx.parsed.y} หน่วย · ${formatMoney(series[ctx.dataIndex].totalAmount)} บาท` : `เฉลี่ย ${ctx.parsed.y} หน่วย` } } },
        scales: { y: { beginAtZero: true, ticks: { precision: 0 }, grid: { color: '#eef2f7' } }, x: { grid: { display: false }, ticks: { maxRotation: 0, autoSkip: true, font: { size: 10 } } } }
      }
    }));
  }
}

/* ---------- 3. จดมิเตอร์ / ออกบิล: สถานะต่อรอบบิล + กันออกซ้ำ ---------- */
let billingCycle = nowCycle();

function renderBillingCreateView(container) {
  const years = [Number(nowCycle().y) - 1, Number(nowCycle().y), Number(nowCycle().y) + 1];
  if (!years.includes(Number(billingCycle.y))) years.push(Number(billingCycle.y));
  container.innerHTML = `
    <section class="bg-white p-4 sm:p-5 rounded-2xl shadow-xs border border-slate-200/80 space-y-3">
      <div class="flex flex-wrap items-end gap-3">
        <div class="grow sm:grow-0"><label class="block text-[11px] font-semibold text-slate-600 mb-1" for="bill-month">รอบบิล (เดือน)</label>
          <select id="bill-month" onchange="onBillingCycleChange()" class="w-full border border-slate-300 rounded-xl p-2.5 text-sm">
            ${TH_MONTHS.map((n, i) => { const v = ('0' + (i + 1)).slice(-2); return `<option value="${v}" ${v === billingCycle.m ? 'selected' : ''}>${n}</option>`; }).join('')}
          </select></div>
        <div><label class="block text-[11px] font-semibold text-slate-600 mb-1" for="bill-year">ปี (พ.ศ.)</label>
          <select id="bill-year" onchange="onBillingCycleChange()" class="border border-slate-300 rounded-xl p-2.5 text-sm">${years.sort().map((y) => `<option ${String(y) === String(billingCycle.y) ? 'selected' : ''}>${y}</option>`).join('')}</select></div>
        <div id="cycle-summary" class="grow min-w-[200px]"></div>
        <div class="hidden lg:block"><div class="seg" role="group" aria-label="รูปแบบการกรอก">
          <button type="button" id="mode-table" onclick="setBillEntryMode('table')" class="seg-btn"><i class="fa-solid fa-table-list" aria-hidden="true"></i> กรอกเป็นตาราง</button>
          <button type="button" id="mode-single" onclick="setBillEntryMode('single')" class="seg-btn"><i class="fa-solid fa-id-card" aria-hidden="true"></i> ทีละบ้าน</button>
        </div></div>
      </div>
      <div id="billing-gate-slot"></div>
    </section>

    <section id="entry-table" class="bg-white rounded-2xl shadow-xs border border-slate-200/80" hidden></section>

    <div id="entry-single" class="grid grid-cols-1 lg:grid-cols-12 gap-4 sm:gap-6 items-start">
      <!-- ซ้าย: จดมิเตอร์และออกบิล (ติดอยู่กับที่ขณะเลื่อนรายการบ้าน) -->
      <section class="meter-panel lg:col-span-5 bg-white rounded-2xl shadow-xs border border-slate-200/80 overflow-hidden" aria-labelledby="meter-panel-title">
        <header class="px-5 pt-5 pb-3 flex flex-wrap items-center justify-between gap-3">
          <h2 id="meter-panel-title" class="font-bold text-base text-slate-800 flex items-center gap-2"><i class="fa-solid fa-gauge-high text-theme-primary" aria-hidden="true"></i>จดมิเตอร์และออกบิล</h2>
          <label class="sr-only" for="bill-member-select">เลือกบ้านเลขที่</label>
          <select id="bill-member-select" onchange="onSelectMemberForBill()" class="w-full sm:w-auto sm:max-w-[55%] border border-slate-300 rounded-lg px-2.5 py-1.5 text-xs bg-white"></select>
        </header>
        <div id="bill-selected" class="mx-5 rounded-xl border border-dashed border-slate-300 bg-slate-50 p-4" aria-live="polite"></div>
        <form id="create-bill-form" class="p-5 space-y-4 text-sm" novalidate>
          <div class="grid grid-cols-[1fr_auto] gap-3 items-end">
            <div><label class="block text-xs font-bold text-slate-700 mb-1.5" for="bill-curr">เลขมิเตอร์ครั้งนี้ *</label>
              <input type="text" id="bill-curr" inputmode="numeric" autocomplete="off" oninput="this.value=this.value.replace(/[^0-9.]/g,'');recalcNewBill()" class="meter-input" placeholder="0000" /></div>
            <div class="text-right pb-1"><div class="text-[11px] text-slate-500">หน่วยที่ใช้</div>
              <input type="text" id="bill-units" readonly tabindex="-1" aria-label="หน่วยที่ใช้" class="units-out" value="0" /></div>
          </div>
          <input type="hidden" id="bill-prev" value="0" />
          <p id="bill-curr-hint" class="text-xs -mt-2 min-h-[1rem]"></p>
          <div class="rounded-xl bg-slate-50 border border-slate-200 p-4 space-y-1.5 text-xs">
            <p id="cycle-rate-info" class="text-[11px] text-slate-500"></p>
            <div class="flex justify-between text-slate-600"><span>ค่าน้ำ</span><span id="calc-water" class="font-semibold tabular-nums">0.00 บาท</span></div>
            <div class="flex justify-between text-slate-600"><span>ค่าบริการ + ค่ารักษามิเตอร์</span><span id="calc-fee" class="font-semibold tabular-nums">0.00 บาท</span></div>
            <div class="flex justify-between text-slate-600"><span>VAT</span><span id="calc-vat" class="font-semibold tabular-nums">0.00 บาท</span></div>
            <div class="flex justify-between items-baseline pt-2 mt-1 border-t border-slate-200"><span class="font-bold text-slate-800 text-sm">ยอดชำระสุทธิ</span><span id="calc-total" class="fit-money min-w-0 text-right text-2xl font-extrabold text-theme-primary tabular-nums">0.00 บาท</span></div>
          </div>
          <div class="flex gap-2">
            <button type="submit" class="grow bg-theme-primary hover:bg-theme-primary-hover disabled:opacity-50 text-white font-semibold py-3 rounded-xl shadow-md transition flex items-center justify-center gap-2">
              <i class="fa-solid fa-paper-plane" aria-hidden="true"></i><span>บันทึกและออกบิล</span></button>
            <input id="meter-camera-input" type="file" accept="image/*" capture="environment" class="hidden" onchange="readMeterFromCamera(this)">
            <label for="meter-camera-input" title="ถ่ายรูปมิเตอร์ให้อ่านเลขอัตโนมัติ" class="cursor-pointer shrink-0 inline-flex items-center justify-center gap-2 border border-slate-300 hover:bg-slate-50 rounded-xl px-4 text-slate-700 text-xs font-semibold"><i class="fa-solid fa-camera" aria-hidden="true"></i><span class="hidden sm:inline">อ่านจากรูป</span></label>
          </div>
          <p class="hidden lg:block text-[11px] text-slate-400"><kbd class="kbd">Enter</kbd> บันทึกแล้วไปบ้านถัดไปอัตโนมัติ</p>
        </form>
      </section>

      <!-- ขวา: รายการบ้าน แยกแท็บ รอจด / ออกบิลแล้ว -->
      <section class="lg:col-span-7 bg-white rounded-2xl shadow-xs border border-slate-200/80 overflow-hidden">
        <header class="p-4 border-b border-slate-100 flex flex-wrap items-center justify-between gap-3">
          <div class="seg" role="tablist" aria-label="รายการบ้าน">
            <button type="button" role="tab" id="tab-unbilled" aria-controls="pane-unbilled" onclick="setHouseTab('unbilled')" class="seg-btn is-active" aria-selected="true"><i class="fa-regular fa-clock" aria-hidden="true"></i> รอจด <span id="unbilled-count"></span></button>
            <button type="button" role="tab" id="tab-billed" aria-controls="pane-billed" onclick="setHouseTab('billed')" class="seg-btn" aria-selected="false"><i class="fa-solid fa-circle-check" aria-hidden="true"></i> ออกบิลแล้ว <span id="billed-count"></span></button>
          </div>
          <input id="unbilled-search" type="search" oninput="paintBillingCycle(true)" placeholder="ค้นหาบ้านเลขที่ / ชื่อ" class="border border-slate-300 rounded-xl px-3 py-2 text-sm w-full sm:w-56" aria-label="ค้นหาบ้านที่รอจดมิเตอร์">
        </header>
        <div id="pane-unbilled" role="tabpanel" aria-labelledby="tab-unbilled" class="house-pane"><div id="unbilled-list" class="house-list"></div></div>
        <div id="pane-billed" role="tabpanel" aria-labelledby="tab-billed" class="house-pane" hidden>
          <p class="px-4 pt-3 text-[11px] text-slate-400">ถ้าผู้ดูแลระบบลบบิล บ้านนั้นจะกลับไปอยู่ในแท็บรอจดโดยอัตโนมัติ</p>
          <div id="billed-list" class="px-4 pb-2 divide-y divide-slate-100"></div>
        </div>
      </section>
    </div>`;

  document.getElementById('create-bill-form').addEventListener('submit', submitNewBill);
  paintBillingCycle(false);
  paintBillingGate();
  recalcNewBill();
  setBillEntryMode(billEntryMode(), true);
  if (pendingPreselectHouse) {
    const m = appState.members.find((x) => String(x.houseNo) === pendingPreselectHouse);
    pendingPreselectHouse = '';
    if (m && !billsByHouse(billingCycle.m + '/' + billingCycle.y).has(String(m.houseNo).trim())) {
      if (billEntryMode() === 'table') focusQuickRow(m.id); else selectBillMember(m.id, true);
    }
  }
}

function currentCycleKey() { return billingCycle.m + '/' + billingCycle.y; }

function onBillingCycleChange() {
  billingCycle = { m: document.getElementById('bill-month').value, y: document.getElementById('bill-year').value };
  quickDone.clear();
  document.getElementById('bill-curr').value = '';
  paintBillingCycle(false);
  paintBillingGate();
  recalcNewBill();
}

/* วาดสถานะรอบบิลใหม่: ความคืบหน้า + รายการรอจด + รายการออกแล้ว + ตัวเลือกบ้านในฟอร์ม */
function paintBillingCycle(onlySearch) {
  const key = currentCycleKey();
  const map = billsByHouse(key);
  const members = [...appState.members].sort((a, b) => String(a.houseNo).localeCompare(String(b.houseNo), 'th', { numeric: true }));
  const unbilled = members.filter((m) => !map.has(String(m.houseNo).trim()));
  const billed = members.filter((m) => map.has(String(m.houseNo).trim()));
  const q = (document.getElementById('unbilled-search')?.value || '').trim().toLowerCase();
  const shown = q ? unbilled.filter((m) => [m.houseNo, m.fullName].some((v) => String(v).toLowerCase().includes(q))) : unbilled;
  const sel = document.getElementById('bill-member-select');
  const keep = sel.value;

  if (!onlySearch) {
    const pct = members.length ? Math.round((billed.length / members.length) * 100) : 0;
    document.getElementById('cycle-summary').innerHTML = `
      <div class="flex justify-between text-xs mb-1"><span class="font-semibold text-slate-700">รอบ ${escapeHtml(cycleLabel(key))}</span><span class="text-slate-500">ออกบิลแล้ว <b class="text-emerald-600">${billed.length}</b> / ${members.length} หลัง</span></div>
      <div class="progress"><span style="width:${pct}%"></span></div>`;
    sel.innerHTML = unbilled.length
      ? '<option value="">-- เลือกบ้านที่ยังไม่ออกบิล --</option>' + unbilled.map((m) => `<option value="${escapeHtml(m.id)}">${escapeHtml(m.houseNo)} - ${escapeHtml(m.fullName)} (มิเตอร์เดิม ${m.lastMeter})</option>`).join('')
      : '<option value="">ออกบิลครบทุกหลังแล้ว ✓</option>';
    if (keep && unbilled.some((m) => m.id === keep)) sel.value = keep; else { sel.value = ''; document.getElementById('bill-prev').value = 0; paintSelectedHouse(null); }
    document.getElementById('billed-count').textContent = billed.length;
    document.getElementById('billed-list').innerHTML = billed.length ? billed.map((m) => {
      const b = map.get(String(m.houseNo).trim());
      return `<div class="py-2.5 flex items-center justify-between gap-3 text-sm">
        <div class="min-w-0"><b class="text-theme-primary">${escapeHtml(m.houseNo)}</b> <span class="text-slate-700">${escapeHtml(m.fullName)}</span>
          <div class="text-[11px] text-slate-400">${b.units} หน่วย · ${formatMoney(b.totalAmount)} ฿ · โดย ${escapeHtml(b.issuedBy || '-')}</div></div>
        <div class="flex items-center gap-1.5 shrink-0">${statusBadge(b.status)}
          ${currentUser.role === 'admin' ? `<button type="button" onclick="openEditBillModal('${b.billId}')" class="px-2 py-1.5 rounded-lg bg-blue-50 text-blue-700 text-xs">แก้ไข</button><button type="button" onclick="deleteBillRecord('${b.billId}')" class="px-2 py-1.5 rounded-lg bg-red-50 text-red-700 text-xs">ลบ</button>` : ''}
        </div></div>`;
    }).join('') : '<p class="text-sm text-slate-400 py-3">ยังไม่มีบ้านที่ออกบิลในรอบนี้</p>';
  }
  if (!onlySearch) paintQuickEntry();
  document.getElementById('unbilled-count').textContent = unbilled.length;
  document.getElementById('unbilled-list').innerHTML = shown.length ? shown.map((m) => `
    <button type="button" onclick="selectBillMember('${escapeHtml(m.id)}', true)" class="house-row ${sel.value === m.id ? 'is-selected' : ''}" ${sel.value === m.id ? 'aria-current="true"' : ''}>
      <span class="house-no">${escapeHtml(m.houseNo)}</span>
      <span class="min-w-0 truncate text-slate-700">${escapeHtml(m.fullName)}</span>
      <span class="text-xs text-slate-400 tabular-nums whitespace-nowrap">มิเตอร์ ${escapeHtml(m.lastMeter)}</span>
      <i class="fa-solid fa-chevron-right text-slate-300 text-xs" aria-hidden="true"></i></button>`).join('')
    : `<p class="text-sm p-6 text-center ${unbilled.length ? 'text-slate-400' : 'text-emerald-600'}">${unbilled.length ? 'ไม่พบบ้านที่ตรงกับคำค้นหา' : '<i class="fa-solid fa-circle-check mr-1"></i>ออกบิลครบทุกหลังของรอบนี้แล้ว'}</p>`;
}

function selectBillMember(memberId, focusMeter) {
  const sel = document.getElementById('bill-member-select');
  sel.value = memberId;
  onSelectMemberForBill();
  paintBillingCycle(true);
  if (focusMeter) {
    const input = document.getElementById('bill-curr');
    input.scrollIntoView({ block: 'center', behavior: 'smooth' });
    setTimeout(() => input.focus({ preventScroll: true }), 250);
  }
}

function onSelectMemberForBill() {
  const member = appState.members.find((m) => m.id === document.getElementById('bill-member-select').value);
  document.getElementById('bill-prev').value = member ? member.lastMeter : 0;
  document.getElementById('bill-curr').value = '';
  paintSelectedHouse(member);
  recalcNewBill();
  document.querySelectorAll('#unbilled-list .house-row').forEach((b) => b.classList.toggle('is-selected', !!member && b.getAttribute('onclick').includes("'" + member.id + "'")));
}

/* การ์ดบ้านที่เลือก: เลขที่ ชื่อ มิเตอร์ครั้งก่อน และการใช้น้ำ 3 รอบล่าสุด (ช่วยจับเลขผิดหลัก) */
function paintSelectedHouse(member) {
  const box = document.getElementById('bill-selected');
  if (!box) return;
  if (!member) {
    box.className = 'mx-5 rounded-xl border border-dashed border-slate-300 bg-slate-50 p-4 text-center';
    box.innerHTML = '<p class="text-sm text-slate-500"><i class="fa-regular fa-hand-pointer mr-1" aria-hidden="true"></i>เลือกบ้านจากรายการ<span class="hidden lg:inline">ด้านขวา</span><span class="lg:hidden">ด้านล่าง</span></p>';
    return;
  }
  const hist = sortBillsDesc(appState.bills.filter((b) => String(b.houseNo).trim() === String(member.houseNo).trim())).slice(0, 3);
  box.className = 'mx-5 rounded-xl border border-theme-light bg-theme-light p-4';
  box.innerHTML = `<div class="flex items-start justify-between gap-3">
      <div class="min-w-0"><div class="text-2xl font-extrabold text-theme-primary leading-tight">${escapeHtml(member.houseNo)}</div>
        <div class="text-sm text-slate-700 truncate">${escapeHtml(member.fullName)}</div></div>
      <div class="text-right shrink-0"><div class="text-[11px] text-slate-500">มิเตอร์ครั้งก่อน</div><div class="text-xl font-bold font-mono text-slate-800">${escapeHtml(member.lastMeter)}</div></div>
    </div>
    ${hist.length ? `<div class="mt-3 flex gap-2 text-[11px] text-slate-600">${hist.map((b) => `<span class="px-2 py-1 rounded-md bg-white/70">${escapeHtml(cycleLabel(normMonth(b.billingMonth)).replace(/ \d{4}$/, ''))} <b>${b.units}</b> หน่วย</span>`).join('')}</div>` : ''}`;
}

function setHouseTab(tab) {
  ['unbilled', 'billed'].forEach((t) => {
    const btn = document.getElementById('tab-' + t), pane = document.getElementById('pane-' + t);
    if (btn) { btn.classList.toggle('is-active', t === tab); btn.setAttribute('aria-selected', String(t === tab)); }
    if (pane) pane.hidden = t !== tab;
  });
  const search = document.getElementById('unbilled-search'); if (search) search.hidden = tab !== 'unbilled';
}

/* เตือนเมื่อใช้น้ำสูงกว่าค่าเฉลี่ยของบ้านนั้นเกิน 3 เท่า (กันพิมพ์เลขมิเตอร์เกิน/ผิดหลัก) */
function isUnusualUsage(member, unitsUsed) {
  const past = sortBillsDesc(appState.bills.filter((b) => b.houseNo === member.houseNo)).slice(0, 6);
  if (!past.length) return unitsUsed >= 100;
  return unitsUsed >= Math.max(60, (sumBy(past, (b) => b.units) / past.length) * 3);
}

/* ออกบิล 1 บ้าน (ใช้ร่วมกันทั้งแบบทีละบ้านและแบบตาราง) — คืน { ok, bill } หรือ { ok:false, message }
   ยอดเงินคำนวณซ้ำที่เซิร์ฟเวอร์จากอัตราของรอบบิล ค่าที่แสดงบนจอเป็นเพียงตัวอย่าง */
async function createBillForMember(member, curr, opts = {}) {
  const key = currentCycleKey();
  const prev = Number(member.lastMeter || 0);
  if (!appSettings().billingEnabled || isCycleClosed(key)) { paintBillingGate(); return { ok: false, message: 'ไม่สามารถออกบิลรอบนี้ได้ (ปิดการออกบิลหรือปิดรอบแล้ว)' }; }
  if (!(curr >= prev)) return { ok: false, message: 'ต้องไม่น้อยกว่ามิเตอร์ครั้งก่อน (' + prev + ')' };
  const existing = billsByHouse(key).get(String(member.houseNo).trim());
  if (existing) return { ok: false, message: 'ออกบิลรอบนี้ไปแล้ว (' + existing.billId + ')', already: true };
  const billId = `BILL-${billingCycle.y}${billingCycle.m}-${Date.now()}-${Math.floor(Math.random() * 1000)}`;
  let res;
  try {
    res = await waterApiRequest('saveBill', { data: {
      bill_id: billId, billing_month: key, house_no: member.houseNo, user_id: member.userId || member.id, full_name: member.fullName,
      prev_meter: prev, curr_meter: curr
    } }, '', { toast: false, busyButton: opts.busyButton === undefined ? false : opts.busyButton });
  } catch (error) {
    if (error.code || /ไปแล้ว|ไม่ตรงกับ|รีเฟรช/.test(error.message || '')) loadAppData({ manual: false });  // ข้อมูลหน้าจอเก่ากว่าเซิร์ฟเวอร์ → ดึงใหม่
    return { ok: false, message: error.message || 'ออกบิลไม่สำเร็จ', code: error.code };
  }
  const sb = (res && res.bill) || {};
  const r = rateForCycle(key);
  const units = sb.units !== undefined ? waterNum(sb.units) : curr - prev;
  const bill = {
    billId: String(sb.bill_id || billId), billingMonth: key, houseNo: member.houseNo, userId: member.userId || member.id, memberName: member.fullName, fullName: member.fullName,
    prevMeter: prev, currMeter: curr, units,
    waterCost: sb.water_cost !== undefined ? waterNum(sb.water_cost) : units * Number(r.pricePerUnit || 0),
    serviceFee: waterNum(sb.service_fee), meterFee: waterNum(sb.meter_fee), vat: waterNum(sb.vat),
    totalAmount: sb.total_amount !== undefined ? waterNum(sb.total_amount) : previewBillTotal(prev, curr, r),
    status: 'รอชำระเงิน', slipUrl: '', paidDate: '', paymentMethod: '', slipRef: '', collectedBy: '', verifiedBy: '',
    issuedBy: currentUser.fullName, createdBy: currentUser.fullName
  };
  member.lastMeter = curr;
  appState.bills.unshift(bill);
  if (res && res.auto_closed) {
    appState.settings.closedCycles = [...new Set([...(appState.settings.closedCycles || []), key])];
    showToast(`ออกบิลครบทุกบ้านแล้ว ระบบปิดรอบ ${cycleLabel(key)} อัตโนมัติ`, 'info');
    paintBillingGate();
  }
  return { ok: true, bill };
}

/* ยอดตัวอย่างบนหน้าจอ (สูตรเดียวกับเซิร์ฟเวอร์) */
function previewBillTotal(prev, curr, rate) {
  const units = Math.max(0, curr - prev);
  const sub = units * Number(rate.pricePerUnit || 0) + Number(rate.serviceFee || 0) + Number(rate.meterFee || 0);
  return +(sub + +(sub * Number(rate.vatPercent || 0) / 100).toFixed(2)).toFixed(2);
}

async function submitNewBill(e) {
  e.preventDefault();
  const member = appState.members.find((m) => m.id === document.getElementById('bill-member-select').value);
  if (!member) { showToast('กรุณาเลือกบ้านเลขที่ที่ต้องการออกบิล', 'error'); return; }
  const currRaw = document.getElementById('bill-curr').value;
  if (currRaw === '') { showToast('กรุณากรอกเลขมิเตอร์ครั้งนี้', 'error'); document.getElementById('bill-curr').focus(); return; }
  const curr = Number(currRaw), unitsUsed = curr - Number(member.lastMeter || 0);
  if (unitsUsed >= 0 && isUnusualUsage(member, unitsUsed) && !confirm(`บ้าน ${member.houseNo} ใช้น้ำ ${unitsUsed} หน่วย ซึ่งสูงผิดปกติเมื่อเทียบกับที่ผ่านมา\nตรวจเลขมิเตอร์ ${curr} แล้วใช่หรือไม่?`)) return;

  const result = await createBillForMember(member, curr, { busyButton: e.submitter || null });
  if (!result.ok) {
    showToast(`บ้าน ${member.houseNo}: ${result.message}`, 'error');
    if (result.already) paintBillingCycle(false);
    return;
  }
  showToast(`ออกบิลบ้าน ${member.houseNo} สำเร็จ · ${formatMoney(result.bill.totalAmount)} บาท`, 'success');
  document.getElementById('unbilled-search').value = '';
  paintBillingCycle(false);
  // ไปบ้านถัดไปที่ยังไม่ออกบิลทันที ไม่ต้องกลับไปคลิกเลือกเอง
  const next = nextUnbilledAfter(member.houseNo);
  if (next) selectBillMember(next.id, true);
  else { document.getElementById('bill-member-select').value = ''; onSelectMemberForBill(); }
}

/* บ้านถัดไป (เรียงตามบ้านเลขที่) ที่ยังไม่ออกบิลในรอบนี้ */
function nextUnbilledAfter(houseNo) {
  const map = billsByHouse(currentCycleKey());
  const list = [...appState.members].filter((m) => m.active !== false && !map.has(String(m.houseNo).trim()))
    .sort((a, b) => String(a.houseNo).localeCompare(String(b.houseNo), 'th', { numeric: true }));
  return list.find((m) => String(m.houseNo).localeCompare(String(houseNo), 'th', { numeric: true }) > 0) || list[0] || null;
}

/* ---------- 4. รายการบิล / รับเงินสด / ชำระเงิน ---------- */
function billActions(b, compact) {
  const role = currentUser.role, btn = (cls, fn, icon, text) => `<button type="button" onclick="${fn}" class="${cls} ${compact ? 'px-3 py-2' : 'px-2.5 py-1.5'} rounded-lg text-xs font-semibold inline-flex items-center gap-1.5"><i class="fa-solid ${icon}" aria-hidden="true"></i>${text}</button>`;
  let out = btn('bg-slate-800 text-white', `openReceiptModal('${b.billId}')`, 'fa-file-lines', b.status === 'ชำระแล้ว' ? 'ใบเสร็จ' : 'ใบแจ้งหนี้');
  if (b.status === 'รอชำระเงิน' && role === 'member') out += btn('bg-emerald-600 text-white', `openMemberPayModal('${b.billId}')`, 'fa-credit-card', 'ชำระเงิน');
  if (b.status === 'รอชำระเงิน' && canCollectCash()) out += btn('bg-emerald-600 text-white', `openCashReceiveModal('${b.billId}')`, 'fa-hand-holding-dollar', 'รับเงินสด');
  const slipAtt = ['admin', 'treasurer'].includes(role) || (role === 'member' && b.status !== 'รอชำระเงิน') ? billSlipAttachmentId(b) : '';
  if (slipAtt) out += btn('bg-slate-100 text-slate-700', `openAttachment('${escapeHtml(slipAtt)}')`, 'fa-image', 'ดูสลิป');
  if (b.status === 'รอตรวจสอบ' && ['admin', 'treasurer'].includes(role)) out += btn('bg-blue-600 text-white', "navigateTo('fin-payers')", 'fa-receipt', 'ตรวจสลิป');
  if (role === 'admin') out += btn('bg-blue-50 text-blue-700', `openEditBillModal('${b.billId}')`, 'fa-pen', 'แก้ไข') + btn('bg-red-50 text-red-700', `deleteBillRecord('${b.billId}')`, 'fa-trash', 'ลบ');
  return out;
}

function renderBillTableRow(b) {
  return `<tr class="hover:bg-slate-50">
    <td class="p-3"><div class="font-mono text-xs font-bold">${escapeHtml(b.billId)}</div><div class="text-[11px] text-slate-400">รอบ ${escapeHtml(cycleLabel(normMonth(b.billingMonth)))}</div></td>
    <td class="p-3 font-bold text-theme-primary">${escapeHtml(b.houseNo)}</td><td class="p-3">${escapeHtml(b.memberName)}</td>
    <td class="p-3 text-right">${b.units}</td><td class="p-3 text-right font-bold">${formatMoney(b.totalAmount)} ฿</td>
    <td class="p-3">${statusBadge(b.status)}</td><td class="p-3"><div class="flex flex-wrap gap-1.5 justify-center">${billActions(b, false)}</div></td></tr>`;
}

function renderBillCard(b) {
  return `<article class="bill-card">
    <div class="flex items-start justify-between gap-3">
      <div class="min-w-0"><div class="text-[11px] text-slate-400">รอบ ${escapeHtml(cycleLabel(normMonth(b.billingMonth)))}</div>
        <div class="font-bold text-slate-800 truncate">บ้าน ${escapeHtml(b.houseNo)} · ${escapeHtml(b.memberName)}</div></div>
      <div class="text-right shrink-0"><div class="text-lg font-extrabold text-slate-900 whitespace-nowrap tabular-nums">${formatMoney(b.totalAmount)}<span class="text-xs font-semibold"> ฿</span></div>${statusBadge(b.status)}</div>
    </div>
    <div class="text-xs text-slate-500 mt-2 flex flex-wrap gap-x-4 gap-y-0.5"><span>มิเตอร์ ${b.prevMeter} → ${b.currMeter}</span><span>ใช้ ${b.units} หน่วย</span>${b.paidDate ? `<span>ชำระ ${escapeHtml(b.paidDate)}</span>` : ''}</div>
    <div class="flex flex-wrap gap-2 mt-3">${billActions(b, true)}</div>
  </article>`;
}

let billListState = { onlyUnpaid: false, status: 'all', month: 'all', q: '' };

function renderBillingListView(container, onlyUnpaid = false) {
  billListState = { onlyUnpaid, status: onlyUnpaid ? 'open' : 'all', month: 'all', q: '' };
  const role = currentUser.role;
  const title = onlyUnpaid ? (role === 'member' ? 'บิลที่ต้องชำระ' : 'บิลค้างชำระ / รับเงิน') : (role === 'member' ? 'บิลของฉัน' : 'บิลทั้งหมด');
  const hint = onlyUnpaid && ['admin', 'staff', 'treasurer'].includes(role) ? 'กด “รับเงินสด” เมื่อลูกบ้านจ่ายเงินสด · ลูกบ้านที่แจ้งโอนแล้วจะอยู่ในสถานะ “รอตรวจสอบ”' : '';
  const months = [...new Set(getVisibleBills().map((b) => normMonth(b.billingMonth)))].sort((a, b) => (b.slice(3) + b.slice(0, 2)).localeCompare(a.slice(3) + a.slice(0, 2)));
  const chips = onlyUnpaid
    ? [['open', 'ยังไม่จ่ายทั้งหมด'], ['รอชำระเงิน', 'ยังไม่ชำระ'], ['รอตรวจสอบ', 'รอตรวจสลิป']]
    : [['all', 'ทั้งหมด'], ['รอชำระเงิน', 'ยังไม่ชำระ'], ['รอตรวจสอบ', 'รอตรวจสลิป'], ['ชำระแล้ว', 'ชำระแล้ว']];
  container.innerHTML = `
    <section class="space-y-3">
      <div class="bg-white p-4 sm:p-5 rounded-2xl shadow-xs border border-slate-200/80 space-y-3">
        <div><h2 class="font-bold text-base text-slate-800">${title}</h2>${hint ? `<p class="text-xs text-slate-500 mt-0.5">${hint}</p>` : ''}</div>
        <div class="flex flex-wrap gap-1.5" id="bill-chips">${chips.map(([v, l]) => `<button type="button" data-status="${v}" onclick="setBillStatusFilter('${v}')" class="chip ${v === billListState.status ? 'is-active' : ''}">${l} <span class="chip-count" id="cc-${v}"></span></button>`).join('')}</div>
        <div class="flex flex-col sm:flex-row gap-2">
          <input type="search" id="search-bill-input" oninput="onBillSearch()" placeholder="ค้นหาบ้านเลขที่ / ชื่อ / เลขที่บิล" class="border border-slate-300 rounded-xl px-3.5 py-2 text-sm w-full sm:w-72" aria-label="ค้นหาบิล">
          <select id="bill-month-filter" onchange="onBillMonthFilter()" class="border border-slate-300 rounded-xl px-3 py-2 text-sm" aria-label="กรองตามรอบบิล"><option value="all">ทุกรอบบิล</option>${months.map((m) => `<option value="${m}">${escapeHtml(cycleLabel(m))}</option>`).join('')}</select>
        </div>
      </div>
      <div id="bill-list-body"></div>
    </section>`;
  paintBillList();
}
function setBillStatusFilter(v) { billListState.status = v; document.querySelectorAll('#bill-chips .chip').forEach((c) => c.classList.toggle('is-active', c.dataset.status === v)); paintBillList(); }
function onBillSearch() { billListState.q = document.getElementById('search-bill-input').value.trim().toLowerCase(); paintBillList(); }
function onBillMonthFilter() { billListState.month = document.getElementById('bill-month-filter').value; paintBillList(); }
function filterBillRows() { onBillSearch(); }   // เผื่อโค้ดเก่าเรียกชื่อเดิม

function paintBillList() {
  const st = billListState;
  let base = getVisibleBills();
  if (st.onlyUnpaid) base = base.filter((b) => b.status !== 'ชำระแล้ว');
  if (st.month !== 'all') base = base.filter((b) => normMonth(b.billingMonth) === st.month);
  if (st.q) base = base.filter((b) => [b.billId, b.houseNo, b.memberName].some((v) => String(v).toLowerCase().includes(st.q)));
  const count = (v) => v === 'all' || v === 'open' ? base.length : base.filter((b) => b.status === v).length;
  document.querySelectorAll('#bill-chips .chip-count').forEach((el) => { el.textContent = count(el.id.slice(3)); });
  const list = sortBillsDesc(st.status === 'all' || st.status === 'open' ? base : base.filter((b) => b.status === st.status));
  const body = document.getElementById('bill-list-body');
  if (!list.length) { body.innerHTML = '<div class="bg-white rounded-2xl border border-slate-200/80 p-8 text-center text-sm text-slate-400">ไม่พบรายการบิลที่ตรงกับเงื่อนไข</div>'; return; }
  const total = sumBy(list, (b) => b.totalAmount);
  const asCards = currentUser.role === 'member';
  body.innerHTML = `
    <div class="text-xs text-slate-500 px-1 mb-2">พบ ${list.length} บิล · รวม <b>${formatMoney(total)}</b> บาท</div>
    ${asCards ? `<div class="grid gap-3 md:grid-cols-2">${list.map(renderBillCard).join('')}</div>` : `
      <div class="hidden lg:block bg-white rounded-2xl shadow-xs border border-slate-200/80 overflow-x-auto"><table class="w-full text-left border-collapse text-sm">
        <thead><tr class="bg-slate-50 text-slate-600 border-b"><th class="p-3">เลขที่บิล / รอบบิล</th><th class="p-3">บ้านเลขที่</th><th class="p-3">ชื่อผู้ใช้น้ำ</th><th class="p-3 text-right">หน่วย</th><th class="p-3 text-right">ยอดรวม</th><th class="p-3">สถานะ</th><th class="p-3 text-center">จัดการ</th></tr></thead>
        <tbody class="divide-y divide-slate-100">${list.map(renderBillTableRow).join('')}</tbody></table></div>
      <div class="lg:hidden grid gap-3">${list.map(renderBillCard).join('')}</div>`}`;
}

/* รับเงินสด: ใส่จำนวนเงินที่รับ ระบบคำนวณเงินทอนให้ — ใช้โดย Admin / เจ้าหน้าที่ / เหรัญญิก */
function openCashReceiveModal(billId) {
  if (!canCollectCash()) { showToast('บัญชีนี้ไม่มีสิทธิ์รับเงินสด', 'error'); return; }
  const b = appState.bills.find((x) => x.billId === billId);
  if (!b) return;
  if (b.status === 'ชำระแล้ว') { showToast('บิลนี้ชำระเงินเรียบร้อยแล้ว', 'info'); return; }
  if (b.status === 'รอตรวจสอบ' && !['admin', 'treasurer'].includes(currentUser.role)) { showToast('ลูกบ้านแจ้งโอนไว้แล้ว รอเหรัญญิกตรวจสลิป', 'info'); return; }
  const due = Number(b.totalAmount);
  const quick = [...new Set([due, Math.ceil(due / 100) * 100, Math.ceil(due / 500) * 500, Math.ceil(due / 1000) * 1000])].filter((v) => v >= due).slice(0, 4);
  openModal(`
    <div class="p-5 sm:p-6 space-y-4">
      <div class="flex justify-between items-center border-b pb-3"><h3 class="font-bold text-base">รับชำระเงินสด</h3>
        <button type="button" onclick="closeModal()" class="text-slate-400 p-1" aria-label="ปิด"><i class="fa-solid fa-xmark"></i></button></div>
      <div class="bg-theme-light rounded-xl p-3.5 text-sm">
        <div class="font-bold text-slate-800">บ้านเลขที่ ${escapeHtml(b.houseNo)} · ${escapeHtml(b.memberName)}</div>
        <div class="text-xs text-slate-500">บิล ${escapeHtml(b.billId)} · รอบ ${escapeHtml(cycleLabel(normMonth(b.billingMonth)))}</div>
        <div class="fit-money text-2xl font-extrabold text-theme-primary mt-1">${formatMoney(due)} <span class="text-sm">บาท</span></div>
      </div>
      <form id="cash-form" class="space-y-3 text-sm" novalidate>
        <div><label class="block text-xs font-semibold mb-1" for="cash-received">จำนวนเงินที่รับ (บาท)</label>
          <input id="cash-received" type="number" inputmode="decimal" step="0.01" min="${due}" value="${due}" class="w-full border-2 border-theme-primary rounded-xl p-3 text-lg font-bold" /></div>
        <div class="flex flex-wrap gap-2">${quick.map((v) => `<button type="button" class="chip" onclick="document.getElementById('cash-received').value=${v};updateCashChange(${due})">${formatMoney(v)}</button>`).join('')}</div>
        <div class="flex justify-between items-center bg-slate-50 rounded-xl p-3"><span class="text-slate-600">เงินทอน</span><b id="cash-change" class="text-lg text-slate-800">0.00 บาท</b></div>
        <p class="text-[11px] text-slate-400">เงินสดที่รับจะถูกบันทึกในชื่อ <b>${escapeHtml(currentUser.fullName)}</b> และรอเหรัญญิกรับยอดนำส่ง</p>
        <div class="flex justify-end gap-2 pt-1">
          <button type="button" onclick="closeModal()" class="px-4 py-2.5 border rounded-xl text-xs">ยกเลิก</button>
          <button type="submit" class="px-5 py-2.5 bg-emerald-600 text-white rounded-xl text-sm font-semibold flex items-center gap-2"><i class="fa-solid fa-check"></i>ยืนยันรับเงินสด</button>
        </div>
      </form>
    </div>`, 'max-w-md');
  const input = document.getElementById('cash-received');
  input.addEventListener('input', () => updateCashChange(due));
  updateCashChange(due);
  document.getElementById('cash-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    const received = Number(input.value);
    if (!(received >= due)) { showToast('จำนวนเงินที่รับน้อยกว่ายอดบิล', 'error'); input.focus(); return; }
    let res;
    try {
      res = await waterApiRequest('approveBill', { bill_id: b.billId, status: 'ชำระแล้ว', payment_method: 'เงินสด' }, '', { toast: false });
    } catch (err) {
      showToast(err.message || 'บันทึกรับเงินไม่สำเร็จ', 'error');
      if (serverError(err)) { closeModal(); refreshSoon(); }
      return;
    }
    // ใช้ข้อมูลที่เซิร์ฟเวอร์บันทึกจริง (ผู้รับเงิน/เวลา กำหนดที่เซิร์ฟเวอร์)
    const sb = (res && res.bill) || {};
    Object.assign(b, { status: String(sb.status || 'ชำระแล้ว'), paymentMethod: String(sb.payment_method || 'เงินสด'), collectedBy: String(sb.collected_by || currentUser.fullName),
      verifiedBy: String(sb.verified_by || ''), paidDate: String(sb.paid_date || new Date().toLocaleString('th-TH')) });
    closeModal();
    showToast(res && res.already_paid ? 'บิลนี้ถูกบันทึกว่าชำระแล้ว' : `รับเงินสด ${formatMoney(due)} บาท${received > due ? ' · ทอน ' + formatMoney(received - due) + ' บาท' : ''}`, 'success');
    renderWorkspaceView(activeRoute);
    openReceiptModal(b.billId);
  });
}
function updateCashChange(due) {
  const received = Number(document.getElementById('cash-received').value || 0);
  const change = Math.max(0, received - due), el = document.getElementById('cash-change');
  el.textContent = formatMoney(change) + ' บาท';
  el.className = 'text-lg ' + (received >= due ? 'text-emerald-600' : 'text-red-600');
}

/* ---------- 5. สีธีม: Admin ตั้งครั้งเดียว ทุกคนเห็นสีเดียวกัน ---------- */
let themeDraft = '';

function renderThemeSettingsView(container) {
  const saved = appState.village.themeColor || localStorage.getItem(STORAGE_KEY_THEME) || '#1d4ed8';
  themeDraft = saved;
  container.innerHTML = `
    <div class="max-w-2xl bg-white p-5 sm:p-6 rounded-2xl shadow-xs border border-slate-200/80 space-y-6">
      <div class="border-b pb-3">
        <h2 class="font-bold text-base text-slate-800 flex items-center gap-2"><i class="fa-solid fa-palette text-theme-primary"></i><span>สีและธีมของเว็บไซต์</span></h2>
        <p class="text-xs text-slate-500 mt-0.5">เลือกสีแล้วกด “บันทึกให้ทุกคน” — ผู้ใช้ทุกบทบาท (เจ้าหน้าที่ เหรัญญิก ลูกบ้าน) จะเห็นสีนี้เมื่อเปิดหรือรีเฟรชหน้าเว็บ</p>
      </div>
      <div>
        <label class="block text-xs font-bold text-slate-700 mb-3">1. เลือกโทนสีแนะนำ</label>
        <div class="grid grid-cols-1 sm:grid-cols-2 gap-3" id="theme-presets">
          ${THEME_PRESETS.map((p) => `<button type="button" data-hex="${p.hex}" onclick="previewTheme('${p.hex}')" class="theme-preset flex items-center gap-3 p-3 rounded-xl border border-slate-200 hover:bg-slate-50 transition text-left">
            <span class="w-8 h-8 rounded-lg shadow-inner shrink-0" style="background-color:${p.hex}"></span>
            <span><span class="block text-xs font-bold text-slate-800">${escapeHtml(p.name)}</span><span class="block text-[11px] font-mono text-slate-400">${p.hex}</span></span></button>`).join('')}
        </div>
      </div>
      <div class="pt-4 border-t border-slate-100">
        <label class="block text-xs font-bold text-slate-700 mb-2" for="custom-color-picker">2. หรือเลือกสีเอง</label>
        <div class="flex flex-wrap items-center gap-3">
          <input type="color" id="custom-color-picker" value="${saved}" oninput="previewTheme(this.value)" class="w-14 h-12 rounded-xl border border-slate-300 cursor-pointer p-1 bg-white" />
          <input type="text" id="custom-color-hex" value="${saved}" maxlength="7" oninput="previewThemeText(this.value)" class="border border-slate-300 rounded-xl px-3.5 py-2.5 font-mono text-sm uppercase w-32" aria-label="รหัสสี Hex" />
        </div>
      </div>
      <div class="flex flex-wrap items-center gap-3 pt-2 border-t border-slate-100">
        <button type="button" id="theme-save-btn" onclick="saveThemeForEveryone()" class="bg-theme-primary hover:bg-theme-primary-hover text-white px-5 py-2.5 rounded-xl text-sm font-semibold shadow flex items-center gap-2"><i class="fa-solid fa-floppy-disk"></i>บันทึกให้ทุกคน</button>
        <button type="button" onclick="previewTheme('${saved}')" class="px-4 py-2.5 border rounded-xl text-xs">ยกเลิกการเปลี่ยน</button>
        <span id="theme-dirty" class="text-xs text-amber-600" hidden>ยังไม่ได้บันทึก — ตอนนี้เป็นเพียงตัวอย่างบนเครื่องคุณ</span>
      </div>
    </div>`;
  markThemeSelection(saved);
}
function markThemeSelection(hex) {
  document.querySelectorAll('#theme-presets .theme-preset').forEach((b) => {
    const on = b.dataset.hex.toLowerCase() === hex.toLowerCase();
    b.classList.toggle('border-theme-primary', on); b.classList.toggle('bg-theme-light', on);
  });
}
/* พรีวิวสีทันทีโดยไม่บันทึก (ไม่วาดหน้าใหม่ ตัวเลือกสีจึงไม่กระตุก) */
function previewTheme(hex) {
  if (!/^#[0-9A-Fa-f]{6}$/.test(hex)) return;
  themeDraft = hex.toLowerCase();
  applyThemeColor(themeDraft, false);
  const p = document.getElementById('custom-color-picker'), t = document.getElementById('custom-color-hex');
  if (p) p.value = themeDraft; if (t) t.value = themeDraft;
  markThemeSelection(themeDraft);
  const dirty = document.getElementById('theme-dirty');
  if (dirty) dirty.hidden = themeDraft === (appState.village.themeColor || localStorage.getItem(STORAGE_KEY_THEME) || '').toLowerCase();
}
function previewThemeText(v) { if (/^#[0-9A-Fa-f]{6}$/.test(v)) previewTheme(v); }
async function saveThemeForEveryone() {
  if (currentUser.role !== 'admin') { showToast('เฉพาะผู้ดูแลระบบเท่านั้นที่เปลี่ยนสีเว็บไซต์ได้', 'error'); return; }
  if (!/^#[0-9A-Fa-f]{6}$/.test(themeDraft)) { showToast('กรุณากรอกรหัสสี Hex ให้ถูกต้อง เช่น #1d4ed8', 'error'); return; }
  await waterApiRequest('saveTheme', { theme_color: themeDraft }, '', { busyButton: document.getElementById('theme-save-btn') });
  appState.village.themeColor = themeDraft;
  applyThemeColor(themeDraft, true);
  showToast('บันทึกสีธีมแล้ว ผู้ใช้ทุกคนจะเห็นสีนี้เมื่อเปิดหรือรีเฟรชหน้าเว็บ', 'success');
  const dirty = document.getElementById('theme-dirty'); if (dirty) dirty.hidden = true;
}
