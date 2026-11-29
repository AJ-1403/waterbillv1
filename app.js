/* =========================================================================
   APP.JS — Main Village Water Billing & Admin Portal Logic (V6)
========================================================================= */
let activeRoute = 'dashboard';
let openMenuGroups = { billing: true, finance: true, master: false, settings: false };
let sessionTimeoutSeconds = 900;
let remainingSeconds = 900;
let sessionTimerInterval = null;
let activeCharts = [];

const MENU_STRUCTURE = [
  {
    id: 'dashboard',
    label: 'แดชบอร์ด (ภาพรวมระบบ)',
    icon: 'fa-solid fa-chart-pie',
    type: 'single',
    roles: ['admin', 'treasurer', 'staff', 'member']
  },
  {
    id: 'billing',
    label: 'ออกบิล',
    icon: 'fa-solid fa-file-invoice-dollar',
    type: 'group',
    roles: ['admin', 'staff', 'member'],
    children: [
      { id: 'billing-create', label: 'จดมิเตอร์และออกบิล', roles: ['admin', 'staff'] },
      { id: 'billing-history', label: 'ประวัติการออกบิล', roles: ['admin', 'staff', 'member'] },
      { id: 'billing-unpaid', label: 'ใบแจ้งหนี้ค้างชำระ', roles: ['admin', 'staff', 'member'] }
    ]
  },
  {
    id: 'finance',
    label: 'การเงินและเหรัญญิก',
    icon: 'fa-solid fa-sack-dollar',
    type: 'group',
    roles: ['admin', 'treasurer', 'staff'],
    children: [
      { id: 'fin-treasurer-page', label: 'เปิดหน้าเหรัญญิก (หน้าแยก)', roles: ['admin', 'treasurer'], external: 'treasurer/treasurer.html' },
      { id: 'fin-payers', label: 'ตรวจสอบคนจ่ายเงิน', roles: ['admin', 'treasurer', 'staff'] },
      { id: 'fin-collectors', label: 'ตรวจสอบคนรับเงิน', roles: ['admin', 'treasurer'] },
      { id: 'fin-ledger', label: 'บันทึกรายรับ-รายจ่ายอื่น ๆ', roles: ['admin', 'treasurer'] }
    ]
  },
  {
    id: 'master',
    label: 'ข้อมูลพื้นฐาน',
    icon: 'fa-solid fa-database',
    type: 'group',
    roles: ['admin', 'treasurer', 'staff'],
    children: [
      { id: 'master-members', label: 'รายชื่อผู้ใช้น้ำ/สมาชิก', roles: ['admin', 'treasurer', 'staff'] },
      { id: 'master-rates', label: 'จัดการอัตราค่าน้ำและ VAT', roles: ['admin'] },
      { id: 'master-users', label: 'จัดการผู้ใช้งานและสิทธิ์', roles: ['admin'] }
    ]
  },
  {
    id: 'settings',
    label: 'ตั้งค่าระบบ',
    icon: 'fa-solid fa-gear',
    type: 'group',
    roles: ['admin'],
    children: [
      { id: 'set-theme', label: 'ตั้งค่าธีมและสีเว็บไซต์', roles: ['admin'] },
      { id: 'set-security', label: 'ตั้งค่าความปลอดภัยและการเข้ารหัส', roles: ['admin'] },
      { id: 'set-village', label: 'ข้อมูลหมู่บ้าน/หัวบิล', roles: ['admin'] }
    ]
  }
];

function renderSidebarMenu() {
  const nav = document.getElementById('sidebar-nav-menu');
  if (!nav || !currentUser) return;
  const role = currentUser.role;
  let html = '';

  MENU_STRUCTURE.forEach((item) => {
    if (!item.roles.includes(role)) return;

    if (item.type === 'single') {
      const isActive = activeRoute === item.id;
      html += `
        <button onclick="navigateTo('${item.id}')"
          class="w-full flex items-center gap-3 px-3.5 py-2.5 rounded-xl font-medium transition ${
            isActive ? 'bg-theme-primary text-white shadow-md' : 'text-slate-300 hover:bg-slate-800 hover:text-white'
          }">
          <i class="${item.icon} w-4 text-center"></i>
          <span class="truncate">${item.label}</span>
        </button>
      `;
    } else if (item.type === 'group') {
      const visibleChildren = item.children.filter((c) => c.roles.includes(role));
      if (visibleChildren.length === 0) return;
      const isChildActive = visibleChildren.some((c) => c.id === activeRoute);
      const isOpen = openMenuGroups[item.id] || isChildActive;

      html += `
        <div class="pt-1">
          <button onclick="toggleMenuGroup('${item.id}')"
            class="w-full flex items-center justify-between px-3.5 py-2.5 rounded-xl font-medium transition ${
              isChildActive ? 'bg-slate-800 text-white' : 'text-slate-300 hover:bg-slate-800/70 hover:text-white'
            }">
            <span class="flex items-center gap-3 truncate">
              <i class="${item.icon} w-4 text-center ${isChildActive ? 'text-theme-primary' : 'text-slate-400'}"></i>
              <span class="truncate">${item.label}</span>
            </span>
            <i id="chev-${item.id}" class="fa-solid fa-chevron-down text-[11px] text-slate-400 chevron-icon ${isOpen ? 'rotated' : ''}"></i>
          </button>
          <div id="sub-${item.id}" class="submenu-wrapper ${isOpen ? 'open' : ''} pl-4 pr-1 mt-1 space-y-1">
            ${visibleChildren
              .map((sub) => {
                if (sub.external) {
                  return `
                    <a href="${sub.external}"
                      class="w-full flex items-center justify-between px-3 py-2 rounded-lg text-xs transition text-emerald-300 hover:text-white hover:bg-emerald-800/60 font-semibold">
                      <span class="flex items-center gap-2.5 truncate">
                        <span class="w-1.5 h-1.5 rounded-full bg-emerald-400"></span>
                        <span class="truncate">${sub.label}</span>
                      </span>
                      <i class="fa-solid fa-arrow-up-right-from-square text-[10px]"></i>
                    </a>
                  `;
                }
                const subActive = activeRoute === sub.id;
                return `
                  <button onclick="navigateTo('${sub.id}')"
                    class="w-full flex items-center gap-2.5 px-3 py-2 rounded-lg text-xs transition text-left ${
                      subActive
                        ? 'bg-theme-primary text-white font-semibold shadow-xs'
                        : 'text-slate-400 hover:text-white hover:bg-slate-800/60'
                    }">
                    <span class="w-1.5 h-1.5 rounded-full ${subActive ? 'bg-white' : 'bg-slate-600'}"></span>
                    <span class="truncate">${sub.label}</span>
                  </button>
                `;
              })
              .join('')}
          </div>
        </div>
      `;
    }
  });

  nav.innerHTML = html;
}

function toggleMenuGroup(groupId) {
  openMenuGroups[groupId] = !openMenuGroups[groupId];
  const subEl = document.getElementById('sub-' + groupId);
  const chevEl = document.getElementById('chev-' + groupId);
  if (subEl) subEl.classList.toggle('open', openMenuGroups[groupId]);
  if (chevEl) chevEl.classList.toggle('rotated', openMenuGroups[groupId]);
}

function toggleMobileSidebar(show) {
  const sidebar = document.getElementById('app-sidebar');
  const backdrop = document.getElementById('sidebar-backdrop');
  if (show) {
    sidebar.classList.remove('-translate-x-full');
    backdrop.classList.remove('hidden');
  } else {
    sidebar.classList.add('-translate-x-full');
    backdrop.classList.add('hidden');
  }
}

/* =========================================================================
   MOBILE BOTTOM NAVIGATION BAR — ตามสิทธิ์ role
   ========================================================================= */
const BOTTOM_NAV_ITEMS = {
  dashboard:   { label: 'หน้าหลัก', icon: 'fa-solid fa-chart-pie', route: 'dashboard', roles: ['admin', 'treasurer', 'staff', 'member'] },
  billing:     { label: 'ออกบิล',   icon: 'fa-solid fa-file-invoice-dollar', route: 'billing-create', roles: ['admin', 'staff'] },
  bills:       { label: 'ประวัติบิล', icon: 'fa-solid fa-file-invoice', route: 'billing-history', roles: ['admin', 'staff', 'member'] },
  finance:     { label: 'การเงิน',   icon: 'fa-solid fa-sack-dollar', route: 'fin-payers', roles: ['admin', 'treasurer', 'staff'] },
  members:     { label: 'สมาชิก',    icon: 'fa-solid fa-users', route: 'master-members', roles: ['admin', 'treasurer', 'staff'] },
  settings:    { label: 'ตั้งค่า',    icon: 'fa-solid fa-gear', route: 'set-theme', roles: ['admin'] },
  profile:     { label: 'โปรไฟล์',   icon: 'fa-solid fa-user', route: 'profile', roles: ['admin', 'treasurer', 'staff', 'member'] }
};

function getBottomNavItems() {
  if (!currentUser) return [];
  const role = currentUser.role;
  return Object.values(BOTTOM_NAV_ITEMS).filter((item) => item.roles.includes(role));
}

function renderMobileBottomNav() {
  const container = document.getElementById('bottom-nav-container');
  const nav = document.getElementById('mobile-bottom-nav');
  if (!container || !nav || !currentUser) return;

  const items = getBottomNavItems();
  if (items.length === 0) {
    nav.classList.add('hidden');
    return;
  }
  nav.classList.remove('hidden');

  container.innerHTML = items.map((item) => {
    const isActive = activeRoute === item.route;
    return `
      <a href="javascript:void(0)"
         onclick="navigateTo('${item.route}')"
         class="mobile-bottom-nav-item ${isActive ? 'active' : ''} ${isActive ? 'bg-theme-primary/10' : ''}"
         data-route="${item.route}">
        <i class="${item.icon}"></i>
        <span class="bottom-nav-label">${item.label}</span>
      </a>
    `;
  }).join('');
}

function updateBottomNavActive() {
  document.querySelectorAll('#bottom-nav-container .mobile-bottom-nav-item').forEach((el) => {
    const route = el.getAttribute('data-route');
    const isActive = route === activeRoute;
    el.classList.toggle('active', isActive);
    el.classList.toggle('bg-theme-primary/10', isActive);
  });
}

function navigateTo(routeId) {
  activeRoute = routeId;
  toggleMobileSidebar(false);
  updateTopHeader(routeId);
  renderSidebarMenu();
  renderWorkspaceView(routeId);
  updateBottomNavActive();
  resetSessionTimer();
}

function updateTopHeader(routeId) {
  const titleEl = document.getElementById('top-page-title');
  const breadEl = document.getElementById('top-breadcrumb');
  let groupLabel = 'หน้าหลัก';
  let pageLabel = 'แดชบอร์ด (ภาพรวมระบบ)';

  for (const item of MENU_STRUCTURE) {
    if (item.id === routeId) {
      groupLabel = 'หน้าหลัก';
      pageLabel = item.label;
      break;
    }
    if (item.children) {
      const found = item.children.find((c) => c.id === routeId);
      if (found) {
        groupLabel = item.label;
        pageLabel = found.label;
        openMenuGroups[item.id] = true;
        break;
      }
    }
  }

  titleEl.innerText = pageLabel;
  breadEl.innerHTML = `
    <span>ระบบประปาหมู่บ้าน</span>
    <i class="fa-solid fa-chevron-right text-[9px]"></i>
    <span>${groupLabel}</span>
    <i class="fa-solid fa-chevron-right text-[9px]"></i>
    <span class="text-theme-primary font-semibold">${pageLabel}</span>
  `;
}

function selectLoginPreset(username, password) {
  document.getElementById('login-username').value = username;
  document.getElementById('login-password').value = password;
}

document.getElementById('login-form').addEventListener('submit', async (e) => {
  e.preventDefault();
  const uname = document.getElementById('login-username').value.trim();
  const pwd = document.getElementById('login-password').value.trim();
  const inputHash = await sha256Hash(pwd);

  let foundUser = appState.users.find((u) => u.username === uname && u.passwordHash === inputHash);
  let loggedInUser = null;

  if (foundUser) {
    if (!foundUser.active) {
      showToast('บัญชีผู้ใช้งานนี้ถูกระงับสิทธิ์ชั่วคราว', 'error');
      return;
    }
    loggedInUser = {
      id: foundUser.id,
      username: foundUser.username,
      fullName: foundUser.fullName,
      role: foundUser.role,
      position: foundUser.position
    };
  } else {
    const foundMember = appState.members.find((m) => (m.username === uname || m.houseNo === uname) && m.passwordHash === inputHash);
    if (foundMember) {
      loggedInUser = {
        id: foundMember.id,
        username: foundMember.username,
        houseNo: foundMember.houseNo,
        fullName: foundMember.fullName,
        role: 'member',
        position: `สมาชิกบ้านเลขที่ ${foundMember.houseNo}`
      };
    }
  }

  if (!loggedInUser) {
    await recordAuditLog('พยายามเข้าสู่ระบบไม่สำเร็จ', `ชื่อผู้ใช้: ${uname}`, 'ล้มเหลว');
    showToast('ชื่อผู้ใช้งานหรือรหัสผ่านไม่ถูกต้อง', 'error');
    return;
  }

  await saveEncryptedSession(loggedInUser);
  await recordAuditLog('เข้าสู่ระบบสำเร็จ', `เข้าใช้งานด้วยสิทธิ์ ${getRoleLabel(loggedInUser.role)}`, 'สำเร็จ');

  // If treasurer logs in directly, redirect seamlessly to dedicated treasurer.html
  if (loggedInUser.role === 'treasurer') {
    window.location.href = 'treasurer/treasurer.html';
    return;
  }

  enterApplication();
});

function enterApplication() {
  document.getElementById('login-screen').classList.add('hidden');
  document.getElementById('app-shell').classList.remove('hidden');

  document.getElementById('sidebar-village-name').innerText = appState.village.name;
  document.getElementById('sidebar-user-name').innerText = currentUser.fullName;
  document.getElementById('sidebar-user-role').innerText = getRoleLabel(currentUser.role);
  document.getElementById('user-avatar-badge').innerText = currentUser.fullName.charAt(0);

  const btnBill = document.getElementById('quick-btn-billing');
  const btnTreas = document.getElementById('quick-btn-treasurer');
  const sideTreas = document.getElementById('sidebar-treasurer-link');
  btnBill.classList.toggle('hidden', !['admin', 'staff'].includes(currentUser.role));
  btnTreas.classList.toggle('hidden', !['admin', 'treasurer'].includes(currentUser.role));
  sideTreas.classList.toggle('hidden', !['admin', 'treasurer'].includes(currentUser.role));

  sessionTimeoutSeconds = (appState.security?.timeoutMinutes || 15) * 60;
  startSessionTimer();

  // วาด bottom nav ตาม role ก่อนเข้าหน้าแรก
  renderMobileBottomNav();

  // ซิงก์ข้อมูลจาก Google Sheet หลังล็อกอินสำเร็จ (รอบแรกที่รันก่อนล็อกอินจะดึงไม่ได้เพราะยังไม่มี requester)
  if (typeof syncFromCloudIfAvailable === 'function') {
    syncFromCloudIfAvailable().then(() => {
      renderSidebarMenu();
      renderMobileBottomNav();
    });
  }

  if (currentUser.role === 'staff') navigateTo('billing-create');
  else navigateTo('dashboard');
}

function startSessionTimer() {
  remainingSeconds = sessionTimeoutSeconds;
  if (sessionTimerInterval) clearInterval(sessionTimerInterval);
  sessionTimerInterval = setInterval(() => {
    remainingSeconds--;
    const mins = String(Math.floor(remainingSeconds / 60)).padStart(2, '0');
    const secs = String(remainingSeconds % 60).padStart(2, '0');
    const badge = document.getElementById('session-timer-badge');
    if (badge) badge.innerText = `${mins}:${secs}`;
    if (remainingSeconds <= 0) {
      clearInterval(sessionTimerInterval);
      lockSessionNow(true);
    }
  }, 1000);
}

function resetSessionTimer() {
  remainingSeconds = sessionTimeoutSeconds;
}

['click', 'keydown', 'touchstart'].forEach((evt) => {
  document.addEventListener(evt, () => {
    if (currentUser) resetSessionTimer();
  }, { passive: true });
});

async function lockSessionNow(isAuto = false) {
  if (currentUser) {
    await recordAuditLog(isAuto ? 'ล็อกหน้าจออัตโนมัติ' : 'ล็อกหน้าจอโดยผู้ใช้', 'ปิดเซสชันเพื่อความปลอดภัย', 'สำเร็จ');
  }
  await saveEncryptedSession(null);
  if (sessionTimerInterval) clearInterval(sessionTimerInterval);
  document.getElementById('app-shell').classList.add('hidden');
  document.getElementById('login-screen').classList.remove('hidden');
  document.getElementById('login-password').value = '';
  showToast(isAuto ? 'หมดเวลาเชื่อมต่ออัตโนมัติ กรุณาเข้าสู่ระบบใหม่' : 'ล็อกหน้าจอเรียบร้อยแล้ว', 'info');
}

function logoutUser() {
  lockSessionNow(false);
}

function destroyActiveCharts() {
  activeCharts.forEach((c) => c.destroy());
  activeCharts = [];
}

function getVisibleBills() {
  if (currentUser.role === 'member') {
    return appState.bills.filter((b) => b.houseNo === currentUser.houseNo);
  }
  return appState.bills;
}

function renderWorkspaceView(routeId) {
  destroyActiveCharts();
  const container = document.getElementById('workspace-content');

  switch (routeId) {
    case 'dashboard': renderDashboardView(container); break;
    case 'billing-create': renderBillingCreateView(container); break;
    case 'billing-history': renderBillingListView(container, false); break;
    case 'billing-unpaid': renderBillingListView(container, true); break;
    case 'fin-payers': renderPayerVerificationView(container); break;
    case 'fin-collectors': renderCollectorAuditView(container); break;
    case 'fin-ledger': renderOtherLedgerView(container); break;
    case 'master-members': renderMembersMasterView(container); break;
    case 'master-rates': renderRatesMasterView(container); break;
    case 'master-users': renderUsersMasterView(container); break;
    case 'set-theme': renderThemeSettingsView(container); break;
    case 'set-security': renderSecuritySettingsView(container); break;
    case 'set-village': renderVillageSettingsView(container); break;
    case 'profile': renderProfileView(container); break;
    default: renderDashboardView(container);
  }
}

function renderDashboardView(container) {
  const bills = getVisibleBills();
  const paidBills = bills.filter((b) => b.status === 'ชำระแล้ว');
  const unpaidBills = bills.filter((b) => b.status !== 'ชำระแล้ว');
  const totalPaid = paidBills.reduce((s, b) => s + Number(b.totalAmount), 0);
  const totalUnpaid = unpaidBills.reduce((s, b) => s + Number(b.totalAmount), 0);
  const totalUnits = bills.reduce((s, b) => s + Number(b.units), 0);

  container.innerHTML = `
    <div class="grid grid-cols-2 lg:grid-cols-4 gap-3 sm:gap-4">
      <div class="bg-white p-4 sm:p-5 rounded-2xl shadow-xs border border-slate-200/80">
        <div class="flex items-center justify-between text-slate-500 text-xs">
          <span>รายรับค่าน้ำที่ชำระแล้ว</span>
          <span class="w-8 h-8 rounded-lg bg-emerald-50 text-emerald-600 flex items-center justify-center"><i class="fa-solid fa-circle-check"></i></span>
        </div>
        <div class="text-xl sm:text-2xl font-bold text-emerald-600 mt-2">${formatMoney(totalPaid)} ฿</div>
        <div class="text-[11px] text-slate-400 mt-1">จำนวน ${paidBills.length} รายการ</div>
      </div>

      <div class="bg-white p-4 sm:p-5 rounded-2xl shadow-xs border border-slate-200/80">
        <div class="flex items-center justify-between text-slate-500 text-xs">
          <span>ยอดค้างชำระ / รอตรวจ</span>
          <span class="w-8 h-8 rounded-lg bg-amber-50 text-amber-600 flex items-center justify-center"><i class="fa-solid fa-clock"></i></span>
        </div>
        <div class="text-xl sm:text-2xl font-bold text-amber-600 mt-2">${formatMoney(totalUnpaid)} ฿</div>
        <div class="text-[11px] text-slate-400 mt-1">จำนวน ${unpaidBills.length} รายการ</div>
      </div>

      <div class="bg-white p-4 sm:p-5 rounded-2xl shadow-xs border border-slate-200/80">
        <div class="flex items-center justify-between text-slate-500 text-xs">
          <span>ปริมาณน้ำใช้รวม</span>
          <span class="w-8 h-8 rounded-lg bg-theme-light text-theme-primary flex items-center justify-center"><i class="fa-solid fa-water"></i></span>
        </div>
        <div class="text-xl sm:text-2xl font-bold text-slate-800 mt-2">${totalUnits.toLocaleString()} <span class="text-xs font-normal text-slate-500">หน่วย</span></div>
        <div class="text-[11px] text-slate-400 mt-1">อัตรา ${appState.rates.pricePerUnit} บาท/หน่วย</div>
      </div>

      <div class="bg-white p-4 sm:p-5 rounded-2xl shadow-xs border border-slate-200/80">
        <div class="flex items-center justify-between text-slate-500 text-xs">
          <span>${currentUser.role === 'member' ? 'เลขมิเตอร์ล่าสุด' : 'สมาชิกผู้ใช้น้ำทั้งหมด'}</span>
          <span class="w-8 h-8 rounded-lg bg-indigo-50 text-indigo-600 flex items-center justify-center"><i class="fa-solid fa-house"></i></span>
        </div>
        <div class="text-xl sm:text-2xl font-bold text-indigo-600 mt-2">
          ${currentUser.role === 'member'
            ? (appState.members.find((m) => m.houseNo === currentUser.houseNo)?.lastMeter || 0)
            : appState.members.length + ' หลัง'}
        </div>
        <div class="text-[11px] text-slate-400 mt-1">สถานะระบบปกติ</div>
      </div>
    </div>

    <div class="grid grid-cols-1 lg:grid-cols-2 gap-5">
      <div class="bg-white p-5 rounded-2xl shadow-xs border border-slate-200/80">
        <h3 class="font-bold text-sm text-slate-800 mb-3 flex items-center gap-2">
          <i class="fa-solid fa-chart-column text-theme-primary"></i>
          <span>สรุปยอดรายรับค่าน้ำแยกตามรอบบิล</span>
        </h3>
        <canvas id="dashChartRevenue" height="170"></canvas>
      </div>

      <div class="bg-white p-5 rounded-2xl shadow-xs border border-slate-200/80">
        <h3 class="font-bold text-sm text-slate-800 mb-3 flex items-center gap-2">
          <i class="fa-solid fa-droplet text-cyan-600"></i>
          <span>สัดส่วนสถานะการชำระเงิน</span>
        </h3>
        <div class="max-w-[260px] mx-auto">
          <canvas id="dashChartStatus" height="170"></canvas>
        </div>
      </div>
    </div>

    <div class="bg-white rounded-2xl shadow-xs border border-slate-200/80 overflow-hidden">
      <div class="p-4 sm:p-5 border-b border-slate-100 flex items-center justify-between">
        <h3 class="font-bold text-sm text-slate-800">รายการบิลค่าน้ำล่าสุด</h3>
        <button onclick="navigateTo('billing-history')" class="text-xs text-theme-primary font-semibold hover:underline">ดูทั้งหมด →</button>
      </div>
      <div class="overflow-x-auto">
        <table class="w-full text-left border-collapse text-xs sm:text-sm">
          <thead>
            <tr class="bg-slate-50 text-slate-600 border-b">
              <th class="p-3">รอบบิล</th>
              <th class="p-3">บ้านเลขที่</th>
              <th class="p-3">ชื่อผู้ใช้น้ำ</th>
              <th class="p-3 text-right">หน่วยใช้</th>
              <th class="p-3 text-right">ยอดรวม</th>
              <th class="p-3">สถานะ</th>
              <th class="p-3 text-center">จัดการ</th>
            </tr>
          </thead>
          <tbody class="divide-y divide-slate-100">
            ${bills.slice(0, 6).map((b) => renderBillTableRow(b)).join('')}
          </tbody>
        </table>
      </div>
    </div>
  `;

  const months = [...new Set(bills.map((b) => b.billingMonth))];
  const paidByMonth = months.map((m) => bills.filter((b) => b.billingMonth === m && b.status === 'ชำระแล้ว').reduce((s, b) => s + b.totalAmount, 0));
  const unpaidByMonth = months.map((m) => bills.filter((b) => b.billingMonth === m && b.status !== 'ชำระแล้ว').reduce((s, b) => s + b.totalAmount, 0));

  const c1 = new Chart(document.getElementById('dashChartRevenue'), {
    type: 'bar',
    data: {
      labels: months,
      datasets: [
        { label: 'ชำระแล้ว (บาท)', data: paidByMonth, backgroundColor: '#10b981', borderRadius: 6 },
        { label: 'ค้างชำระ/รอตรวจ (บาท)', data: unpaidByMonth, backgroundColor: '#f59e0b', borderRadius: 6 }
      ]
    },
    options: { responsive: true, plugins: { legend: { position: 'bottom' } } }
  });

  const pendingCount = bills.filter((b) => b.status === 'รอตรวจสอบ').length;
  const unpaidOnlyCount = bills.filter((b) => b.status === 'รอชำระเงิน').length;
  const c2 = new Chart(document.getElementById('dashChartStatus'), {
    type: 'doughnut',
    data: {
      labels: ['ชำระแล้ว', 'รอตรวจสอบสลิป', 'รอชำระเงิน'],
      datasets: [{
        data: [paidBills.length, pendingCount, unpaidOnlyCount],
        backgroundColor: ['#10b981', '#3b82f6', '#f59e0b'],
        borderWidth: 0
      }]
    },
    options: { responsive: true, plugins: { legend: { position: 'bottom' } } }
  });

  activeCharts.push(c1, c2);
}

function renderBillingCreateView(container) {
  container.innerHTML = `
    <div class="grid grid-cols-1 lg:grid-cols-12 gap-6">
      <div class="lg:col-span-5 bg-white p-5 sm:p-6 rounded-2xl shadow-xs border border-slate-200/80 space-y-4">
        <div class="border-b pb-3">
          <h2 class="font-bold text-base text-slate-800 flex items-center gap-2">
            <i class="fa-solid fa-gauge-high text-theme-primary"></i>
            <span>บันทึกเลขมิเตอร์และคำนวณบิล</span>
          </h2>
          <p class="text-xs text-slate-500 mt-0.5">เลือกบ้านเลขที่และกรอกเลขมิเตอร์ปัจจุบัน ระบบจะคำนวณค่าน้ำและ VAT อัตโนมัติ</p>
        </div>

        <form id="create-bill-form" class="space-y-3.5 text-sm">
          <div>
            <label class="block text-xs font-semibold text-slate-700 mb-1">เลือกบ้านเลขที่ผู้ใช้น้ำ *</label>
            <select id="bill-member-select" onchange="onSelectMemberForBill()" required class="w-full border border-slate-300 rounded-xl p-2.5 bg-slate-50 focus:bg-white focus:ring-2 focus:ring-blue-500">
              <option value="">-- กรุณาเลือกบ้านเลขที่ --</option>
              ${appState.members.map((m) => `<option value="${m.id}">${m.houseNo} - ${m.fullName} (มิเตอร์เดิม: ${m.lastMeter})</option>`).join('')}
            </select>
          </div>

          <div class="grid grid-cols-2 gap-3">
            <div>
              <label class="block text-xs font-semibold text-slate-700 mb-1">รอบบิล (เดือน)</label>
              <select id="bill-month" class="w-full border border-slate-300 rounded-xl p-2.5">
                <option value="11">พฤศจิกายน (11)</option>
                <option value="12" selected>ธันวาคม (12)</option>
                <option value="01">มกราคม (01)</option>
              </select>
            </div>
            <div>
              <label class="block text-xs font-semibold text-slate-700 mb-1">ปี (พ.ศ.)</label>
              <input type="number" id="bill-year" value="2569" required class="w-full border border-slate-300 rounded-xl p-2.5" />
            </div>
          </div>

          <div class="grid grid-cols-3 gap-2.5">
            <div>
              <label class="block text-[11px] font-medium text-slate-500 mb-1">มิเตอร์ครั้งก่อน</label>
              <input type="number" id="bill-prev" readonly class="w-full border border-slate-200 rounded-xl p-2.5 bg-slate-100 font-mono text-slate-600" value="0" />
            </div>
            <div>
              <label class="block text-[11px] font-bold text-theme-primary mb-1">มิเตอร์ครั้งนี้ *</label>
              <input type="number" id="bill-curr" oninput="recalcNewBill()" required class="w-full border-2 border-theme-primary rounded-xl p-2.5 font-mono font-bold text-slate-900" placeholder="0" />
            </div>
            <div>
              <label class="block text-[11px] font-medium text-slate-500 mb-1">หน่วยที่ใช้</label>
              <input type="number" id="bill-units" readonly class="w-full border border-slate-200 rounded-xl p-2.5 bg-theme-light font-mono font-bold text-theme-primary" value="0" />
            </div>
          </div>

          <div class="bg-slate-50 border border-slate-200 rounded-xl p-3.5 space-y-1.5 text-xs">
            <div class="flex justify-between text-slate-600">
              <span>ค่าน้ำ (${appState.rates.pricePerUnit} บ./หน่วย):</span>
              <span id="calc-water" class="font-semibold">0.00 บาท</span>
            </div>
            <div class="flex justify-between text-slate-600">
              <span>ค่าบริการ + ค่ารักษามิเตอร์:</span>
              <span class="font-semibold">${formatMoney(Number(appState.rates.serviceFee) + Number(appState.rates.meterFee))} บาท</span>
            </div>
            <div class="flex justify-between text-slate-600">
              <span>ภาษีมูลค่าเพิ่ม VAT (${appState.rates.vatPercent}%):</span>
              <span id="calc-vat" class="font-semibold">0.00 บาท</span>
            </div>
            <div class="flex justify-between text-base font-bold text-theme-primary pt-2 border-t border-slate-200">
              <span>ยอดชำระสุทธิ:</span>
              <span id="calc-total">0.00 บาท</span>
            </div>
          </div>

          <button type="submit" class="w-full bg-theme-primary hover:bg-theme-primary-hover text-white font-semibold py-3 rounded-xl shadow-md transition flex items-center justify-center gap-2">
            <i class="fa-solid fa-paper-plane"></i>
            <span>บันทึกและออกบิลค่าน้ำ</span>
          </button>
        </form>
      </div>

      <div class="lg:col-span-7 bg-white p-5 sm:p-6 rounded-2xl shadow-xs border border-slate-200/80 overflow-hidden">
        <h3 class="font-bold text-base text-slate-800 mb-3">รายการบิลที่ออกล่าสุด</h3>
        <div class="overflow-x-auto">
          <table class="w-full text-left border-collapse text-xs sm:text-sm">
            <thead>
              <tr class="bg-slate-50 border-b text-slate-600">
                <th class="p-3">เลขที่บิล</th>
                <th class="p-3">บ้านเลขที่</th>
                <th class="p-3">มิเตอร์</th>
                <th class="p-3 text-right">หน่วย</th>
                <th class="p-3 text-right">ยอดรวม</th>
                <th class="p-3">ผู้ออกบิล</th>
              </tr>
            </thead>
            <tbody class="divide-y divide-slate-100">
              ${appState.bills.slice(0, 8).map((b) => `
                <tr class="hover:bg-slate-50">
                  <td class="p-3 font-mono text-xs font-semibold text-theme-primary">${b.billId}</td>
                  <td class="p-3 font-bold">${b.houseNo}</td>
                  <td class="p-3 text-xs text-slate-500">${b.prevMeter} → ${b.currMeter}</td>
                  <td class="p-3 text-right font-semibold">${b.units}</td>
                  <td class="p-3 text-right font-bold">${formatMoney(b.totalAmount)}</td>
                  <td class="p-3 text-xs text-slate-500">${b.issuedBy}</td>
                </tr>
              `).join('')}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  `;

  document.getElementById('create-bill-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    const memId = document.getElementById('bill-member-select').value;
    const member = appState.members.find((m) => m.id === memId);
    if (!member) return;

    const prev = Number(document.getElementById('bill-prev').value);
    const curr = Number(document.getElementById('bill-curr').value);
    if (curr < prev) {
      showToast('เลขมิเตอร์ครั้งนี้ต้องไม่น้อยกว่าครั้งก่อน', 'error');
      return;
    }

    const calc = recalcNewBill();
    const billingMonth = `${document.getElementById('bill-month').value}/${document.getElementById('bill-year').value}`;
    const newBill = {
      billId: `BILL-${document.getElementById('bill-year').value}${document.getElementById('bill-month').value}-${String(appState.bills.length + 1).padStart(3, '0')}`,
      billingMonth,
      houseNo: member.houseNo,
      memberName: member.fullName,
      prevMeter: prev,
      currMeter: curr,
      units: calc.units,
      waterCost: calc.waterCost,
      serviceFee: calc.serviceFee,
      vat: calc.vat,
      totalAmount: calc.totalAmount,
      status: 'รอชำระเงิน',
      paymentMethod: '',
      paidDate: '',
      issuedBy: currentUser.fullName,
      collectedBy: '',
      verifiedBy: '',
      slipRef: ''
    };

    member.lastMeter = curr;
    appState.bills.unshift(newBill);
    await recordAuditLog('ออกบิลค่าน้ำใหม่', `เลขที่ ${newBill.billId} บ้าน ${member.houseNo} ยอด ${formatMoney(calc.totalAmount)} บาท`);

    // ส่งข้อมูลบิลไปยัง Google Sheet ผ่าน Apps Script API
    if (typeof apiCall === 'function') {
      try {
        await apiCall('saveBill', { data: toSnakeCase(newBill) }, { showLoader: true });
      } catch (e) {
        console.warn('ไม่สามารถส่งข้อมูลบิลไปยัง Google Sheet:', e);
      }
    }

    showToast(`ออกบิล ${newBill.billId} สำเร็จ`, 'success');
    renderBillingCreateView(container);
  });
}

function onSelectMemberForBill() {
  const memId = document.getElementById('bill-member-select').value;
  const member = appState.members.find((m) => m.id === memId);
  document.getElementById('bill-prev').value = member ? member.lastMeter : 0;
  document.getElementById('bill-curr').value = '';
  recalcNewBill();
}

function recalcNewBill() {
  const prev = Number(document.getElementById('bill-prev').value || 0);
  const curr = Number(document.getElementById('bill-curr').value || 0);
  const units = Math.max(0, curr - prev);
  document.getElementById('bill-units').value = units;

  const waterCost = units * Number(appState.rates.pricePerUnit || 0);
  const serviceFee = Number(appState.rates.serviceFee || 0) + Number(appState.rates.meterFee || 0);
  const subTotal = waterCost + serviceFee;
  const vat = +(subTotal * (Number(appState.rates.vatPercent || 0) / 100)).toFixed(2);
  const totalAmount = +(subTotal + vat).toFixed(2);

  document.getElementById('calc-water').innerText = `${formatMoney(waterCost)} บาท`;
  document.getElementById('calc-vat').innerText = `${formatMoney(vat)} บาท`;
  document.getElementById('calc-total').innerText = `${formatMoney(totalAmount)} บาท`;
  return { units, waterCost, serviceFee, vat, totalAmount };
}

function renderBillingListView(container, onlyUnpaid = false) {
  let bills = getVisibleBills();
  if (onlyUnpaid) bills = bills.filter((b) => b.status !== 'ชำระแล้ว');

  container.innerHTML = `
    <div class="bg-white rounded-2xl shadow-xs border border-slate-200/80 overflow-hidden">
      <div class="p-4 sm:p-5 border-b border-slate-100 flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 class="font-bold text-base text-slate-800">${onlyUnpaid ? 'รายการใบแจ้งหนี้ค้างชำระ' : 'ประวัติการออกบิลค่าน้ำทั้งหมด'}</h2>
          <p class="text-xs text-slate-500">พบทั้งหมด ${bills.length} รายการ</p>
        </div>
        <input type="text" id="search-bill-input" oninput="filterBillRows(${onlyUnpaid})" placeholder="🔍 ค้นหาบ้านเลขที่ / ชื่อ / เลขที่บิล..." class="border border-slate-300 rounded-xl px-3.5 py-2 text-xs sm:text-sm w-full sm:w-64" />
      </div>
      <div class="overflow-x-auto">
        <table class="w-full text-left border-collapse text-xs sm:text-sm">
          <thead>
            <tr class="bg-slate-50 text-slate-600 border-b">
              <th class="p-3">เลขที่บิล / รอบบิล</th>
              <th class="p-3">บ้านเลขที่</th>
              <th class="p-3">ชื่อผู้ใช้น้ำ</th>
              <th class="p-3 text-right">หน่วย</th>
              <th class="p-3 text-right">ยอดรวม</th>
              <th class="p-3">สถานะ</th>
              <th class="p-3 text-center">จัดการ</th>
            </tr>
          </thead>
          <tbody id="bill-list-tbody" class="divide-y divide-slate-100">
            ${bills.map((b) => renderBillTableRow(b)).join('')}
          </tbody>
        </table>
      </div>
    </div>
  `;
}

function filterBillRows(onlyUnpaid) {
  const kw = document.getElementById('search-bill-input').value.toLowerCase();
  let bills = getVisibleBills();
  if (onlyUnpaid) bills = bills.filter((b) => b.status !== 'ชำระแล้ว');
  bills = bills.filter((b) =>
    b.billId.toLowerCase().includes(kw) ||
    b.houseNo.toLowerCase().includes(kw) ||
    b.memberName.toLowerCase().includes(kw)
  );
  document.getElementById('bill-list-tbody').innerHTML = bills.map((b) => renderBillTableRow(b)).join('');
}

function renderBillTableRow(b) {
  const badge =
    b.status === 'ชำระแล้ว'
      ? 'bg-emerald-100 text-emerald-700'
      : b.status === 'รอตรวจสอบ'
      ? 'bg-blue-100 text-blue-700'
      : 'bg-amber-100 text-amber-700';

  return `
    <tr class="hover:bg-slate-50">
      <td class="p-3">
        <div class="font-mono text-xs font-bold text-slate-800">${b.billId}</div>
        <div class="text-[11px] text-slate-400">รอบ ${b.billingMonth}</div>
      </td>
      <td class="p-3 font-bold text-theme-primary">${b.houseNo}</td>
      <td class="p-3">${b.memberName}</td>
      <td class="p-3 text-right">${b.units}</td>
      <td class="p-3 text-right font-bold">${formatMoney(b.totalAmount)} ฿</td>
      <td class="p-3"><span class="px-2.5 py-1 rounded-full text-[11px] font-semibold ${badge}">${b.status}</span></td>
      <td class="p-3 text-center whitespace-nowrap space-x-1">
        <button onclick="openReceiptModal('${b.billId}')" class="bg-slate-800 hover:bg-slate-700 text-white px-2.5 py-1.5 rounded-lg text-xs font-medium">
          <i class="fa-solid fa-print"></i> ใบเสร็จ
        </button>
        ${b.status === 'รอชำระเงิน' ? `
          <button onclick="openMemberPayModal('${b.billId}')" class="bg-emerald-600 hover:bg-emerald-700 text-white px-2.5 py-1.5 rounded-lg text-xs font-medium">
            <i class="fa-solid fa-wallet"></i> ชำระเงิน
          </button>
        ` : ''}
      </td>
    </tr>
  `;
}

function renderPayerVerificationView(container) {
  const pendingBills = appState.bills.filter((b) => b.status === 'รอตรวจสอบ');
  const verifiedBills = appState.bills.filter((b) => b.status === 'ชำระแล้ว');

  container.innerHTML = `
    <div class="space-y-6">
      <div class="bg-white rounded-2xl shadow-xs border border-blue-200 overflow-hidden">
        <div class="p-4 sm:p-5 bg-blue-50/70 border-b border-blue-100 flex items-center justify-between">
          <div>
            <h2 class="font-bold text-base text-blue-950 flex items-center gap-2">
              <i class="fa-solid fa-magnifying-glass-dollar text-blue-600"></i>
              <span>รายการแจ้งชำระเงินที่รอตรวจสอบ (${pendingBills.length} รายการ)</span>
            </h2>
            <p class="text-xs text-blue-700 mt-0.5">ตรวจสอบหลักฐานสลิปโอนเงินกับยอดเงินเข้าบัญชีหมู่บ้านก่อนกดอนุมัติ</p>
          </div>
        </div>
        <div class="p-4 sm:p-5">
          ${pendingBills.length === 0
            ? '<div class="text-center py-8 text-sm text-slate-400">✅ ไม่มีรายการแจ้งชำระเงินค้างตรวจสอบในขณะนี้</div>'
            : `<div class="grid grid-cols-1 md:grid-cols-2 gap-4">
                ${pendingBills.map((b) => `
                  <div class="border border-slate-200 rounded-2xl p-4 flex flex-col justify-between gap-3 bg-slate-50/50">
                    <div class="flex justify-between items-start gap-2">
                      <div>
                        <span class="text-[11px] font-mono bg-blue-100 text-blue-800 px-2 py-0.5 rounded font-bold">${b.billId}</span>
                        <h4 class="font-bold text-base text-slate-800 mt-1">บ้านเลขที่ ${b.houseNo} - ${b.memberName}</h4>
                        <p class="text-xs text-slate-500">แจ้งโอนเมื่อ: ${b.paidDate || '-'}</p>
                        <p class="text-xs text-slate-500">เลขอ้างอิงสลิป: <b class="font-mono text-slate-700">${b.slipRef || 'แนบหลักฐานแล้ว'}</b></p>
                      </div>
                      <div class="text-right">
                        <div class="text-lg font-bold text-blue-700">${formatMoney(b.totalAmount)} ฿</div>
                        <span class="text-[11px] text-slate-500">${b.paymentMethod}</span>
                      </div>
                    </div>
                    <div class="flex items-center gap-2 pt-3 border-t border-slate-200">
                      <button onclick="openSlipPreviewModal('${b.billId}')" class="flex-1 bg-white border border-slate-300 hover:bg-slate-100 text-slate-700 py-2 rounded-xl text-xs font-semibold">
                        <i class="fa-solid fa-image"></i> ดูหลักฐานสลิป
                      </button>
                      <button onclick="verifyPayerBill('${b.billId}', true)" class="flex-1 bg-emerald-600 hover:bg-emerald-700 text-white py-2 rounded-xl text-xs font-semibold shadow-xs">
                        <i class="fa-solid fa-check"></i> อนุมัติยอด
                      </button>
                      <button onclick="verifyPayerBill('${b.billId}', false)" class="px-3 py-2 bg-red-100 hover:bg-red-200 text-red-700 rounded-xl text-xs font-semibold">
                        ปฏิเสธ
                      </button>
                    </div>
                  </div>
                `).join('')}
              </div>`
          }
        </div>
      </div>

      <div class="bg-white rounded-2xl shadow-xs border border-slate-200/80 overflow-hidden">
        <div class="p-4 sm:p-5 border-b border-slate-100">
          <h3 class="font-bold text-sm text-slate-800">ประวัติการตรวจสอบผู้จ่ายเงินที่อนุมัติแล้ว</h3>
        </div>
        <div class="overflow-x-auto">
          <table class="w-full text-left border-collapse text-xs sm:text-sm">
            <thead>
              <tr class="bg-slate-50 border-b text-slate-600">
                <th class="p-3">วัน-เวลาที่ชำระ</th>
                <th class="p-3">บ้านเลขที่ / ผู้จ่ายเงิน</th>
                <th class="p-3">ช่องทาง</th>
                <th class="p-3 text-right">ยอดชำระ</th>
                <th class="p-3">ผู้ตรวจสอบยืนยันยอด</th>
              </tr>
            </thead>
            <tbody class="divide-y divide-slate-100">
              ${verifiedBills.map((b) => `
                <tr class="hover:bg-slate-50">
                  <td class="p-3 text-xs text-slate-600">${b.paidDate}</td>
                  <td class="p-3"><b>${b.houseNo}</b> - ${b.memberName}</td>
                  <td class="p-3">${b.paymentMethod}</td>
                  <td class="p-3 text-right font-bold text-emerald-600">${formatMoney(b.totalAmount)} ฿</td>
                  <td class="p-3 text-xs font-medium text-slate-700">
                    <i class="fa-solid fa-user-check text-emerald-600 mr-1"></i>${b.verifiedBy || '-'}
                  </td>
                </tr>
              `).join('')}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  `;
}

async function verifyPayerBill(billId, isApproved) {
  const bill = appState.bills.find((b) => b.billId === billId);
  if (!bill) return;

  if (isApproved) {
    bill.status = 'ชำระแล้ว';
    bill.verifiedBy = currentUser.fullName;
    if (typeof syncBillApprovalToCloud === 'function') syncBillApprovalToCloud(bill.billId, 'ชำระแล้ว', bill.paymentMethod);
    await recordAuditLog('อนุมัติการชำระเงิน (ตรวจสอบคนจ่ายเงิน)', `บิล ${bill.billId} บ้าน ${bill.houseNo} ยอด ${formatMoney(bill.totalAmount)} บาท`);
    showToast(`อนุมัติยอดบิล ${bill.billId} เรียบร้อยแล้ว`, 'success');
  } else {
    bill.status = 'รอชำระเงิน';
    bill.verifiedBy = '';
    if (typeof syncBillApprovalToCloud === 'function') syncBillApprovalToCloud(bill.billId, 'รอชำระเงิน', bill.paymentMethod);
    await recordAuditLog('ปฏิเสธหลักฐานการชำระเงิน', `บิล ${bill.billId} บ้าน ${bill.houseNo} ส่งกลับสถานะรอชำระเงิน`);
    showToast(`ปฏิเสธรายการ ${bill.billId} และแจ้งเตือนผู้ใช้น้ำแล้ว`, 'info');
  }
  renderPayerVerificationView(document.getElementById('workspace-content'));
}

function renderCollectorAuditView(container) {
  const staffMembers = appState.users.filter((u) => u.role === 'staff' || u.role === 'admin');
  const collectorStats = staffMembers.map((staff) => {
    const collectedBills = appState.bills.filter((b) => b.status === 'ชำระแล้ว' && b.paymentMethod === 'เงินสด' && b.collectedBy === staff.fullName);
    const totalCollected = collectedBills.reduce((s, b) => s + b.totalAmount, 0);
    const remittedRecords = appState.remittances.filter((r) => r.collectorName === staff.fullName && r.status === 'รับยอดแล้ว');
    const totalRemitted = remittedRecords.reduce((s, r) => s + r.amount, 0);
    const pendingRemit = +(totalCollected - totalRemitted).toFixed(2);
    return { staff, billCount: collectedBills.length, totalCollected, totalRemitted, pendingRemit };
  });

  container.innerHTML = `
    <div class="space-y-6">
      <div class="bg-white p-5 rounded-2xl shadow-xs border border-slate-200/80 flex flex-wrap items-center justify-between gap-4">
        <div>
          <h2 class="font-bold text-base text-slate-800 flex items-center gap-2">
            <i class="fa-solid fa-user-shield text-theme-primary"></i>
            <span>ตรวจสอบคนรับเงิน (กระทบยอดเงินสดเจ้าหน้าที่กับเหรัญญิก)</span>
          </h2>
          <p class="text-xs text-slate-500 mt-0.5">เปรียบเทียบยอดเงินสดที่เจ้าหน้าที่เก็บจากลูกบ้าน กับยอดเงินที่นำส่งเข้ากองทุนเหรัญญิกจริง</p>
        </div>
        ${['admin', 'treasurer'].includes(currentUser.role) ? `
          <button onclick="openRemittanceModal()" class="bg-theme-primary hover:bg-theme-primary-hover text-white px-4 py-2.5 rounded-xl text-xs font-semibold shadow flex items-center gap-2">
            <i class="fa-solid fa-hand-holding-dollar"></i>
            <span>บันทึกรับเงินนำส่งจากเจ้าหน้าที่</span>
          </button>
        ` : ''}
      </div>

      <div class="grid grid-cols-1 md:grid-cols-3 gap-4">
        ${collectorStats.map((c) => `
          <div class="bg-white p-5 rounded-2xl shadow-xs border ${c.pendingRemit > 0 ? 'border-amber-300' : 'border-slate-200'} space-y-3">
            <div class="flex items-center gap-3">
              <div class="w-10 h-10 rounded-xl bg-slate-100 text-slate-700 flex items-center justify-center font-bold">
                <i class="fa-solid fa-user-tie"></i>
              </div>
              <div>
                <div class="font-bold text-sm text-slate-800">${c.staff.fullName}</div>
                <div class="text-[11px] text-slate-400">${c.staff.position}</div>
              </div>
            </div>
            <div class="space-y-1.5 text-xs pt-2 border-t border-slate-100">
              <div class="flex justify-between"><span class="text-slate-500">เก็บเงินสดได้ (${c.billCount} บิล):</span><span class="font-bold text-slate-800">${formatMoney(c.totalCollected)} ฿</span></div>
              <div class="flex justify-between"><span class="text-slate-500">นำส่งเหรัญญิกแล้ว:</span><span class="font-bold text-emerald-600">${formatMoney(c.totalRemitted)} ฿</span></div>
              <div class="flex justify-between pt-1.5 border-t border-dashed"><span class="font-semibold text-slate-700">ยอดค้างนำส่ง (ส่วนต่าง):</span><span class="font-bold ${c.pendingRemit > 0 ? 'text-amber-600' : 'text-emerald-600'}">${formatMoney(c.pendingRemit)} ฿</span></div>
            </div>
          </div>
        `).join('')}
      </div>
    </div>
  `;
}

function openRemittanceModal() {
  const staffOptions = appState.users
    .filter((u) => u.role === 'staff' || u.role === 'admin')
    .map((u) => `<option value="${u.fullName}">${u.fullName}</option>`)
    .join('');

  openModal(`
    <div class="p-6 space-y-4">
      <div class="flex justify-between items-center border-b pb-3">
        <h3 class="font-bold text-base text-slate-800">บันทึกรับเงินนำส่งจากเจ้าหน้าที่</h3>
        <button onclick="closeModal()" class="text-slate-400 hover:text-slate-600"><i class="fa-solid fa-xmark"></i></button>
      </div>
      <form id="remit-form" class="space-y-3 text-sm">
        <div><label class="block text-xs font-semibold mb-1">เจ้าหน้าที่ผู้นำส่งเงินสด</label><select id="remit-collector" class="w-full border rounded-xl p-2.5">${staffOptions}</select></div>
        <div><label class="block text-xs font-semibold mb-1">จำนวนเงินสดที่นำส่ง (บาท)</label><input type="number" step="0.01" id="remit-amount" required class="w-full border rounded-xl p-2.5 font-bold" placeholder="0.00" /></div>
        <div><label class="block text-xs font-semibold mb-1">หมายเหตุ / รอบบิลที่นำส่ง</label><input type="text" id="remit-note" required class="w-full border rounded-xl p-2.5" placeholder="เช่น นำส่งเงินสดค่าประปาบ้าน 99/4" /></div>
        <div class="flex justify-end gap-2 pt-3">
          <button type="button" onclick="closeModal()" class="px-4 py-2 border rounded-xl text-xs">ยกเลิก</button>
          <button type="submit" class="px-4 py-2 bg-emerald-600 text-white rounded-xl text-xs font-semibold">ยืนยันรับเงินเข้ากองทุน</button>
        </div>
      </form>
    </div>
  `, 'max-w-md');

  document.getElementById('remit-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    const collectorName = document.getElementById('remit-collector').value;
    const amount = parseFloat(document.getElementById('remit-amount').value);
    const note = document.getElementById('remit-note').value.trim();
    const now = new Date();
    appState.remittances.unshift({
      id: 'REM-' + Date.now(),
      date: now.toLocaleDateString('th-TH') + ' ' + now.toLocaleTimeString('th-TH', { hour: '2-digit', minute: '2-digit' }),
      collectorName,
      amount,
      note,
      status: 'รับยอดแล้ว',
      receivedBy: currentUser.fullName
    });
    await recordAuditLog('บันทึกรับเงินนำส่งจากเจ้าหน้าที่', `รับเงินจาก ${collectorName} จำนวน ${formatMoney(amount)} บาท`);
    closeModal();
    showToast('บันทึกรับเงินนำส่งเรียบร้อยแล้ว', 'success');
    renderCollectorAuditView(document.getElementById('workspace-content'));
  });
}

function renderOtherLedgerView(container) {
  container.innerHTML = `
    <div class="grid grid-cols-1 lg:grid-cols-12 gap-6">
      <div class="lg:col-span-4 bg-white p-5 rounded-2xl shadow-xs border border-slate-200/80 space-y-4">
        <h3 class="font-bold text-base text-slate-800 border-b pb-2.5">บันทึกรายรับ-รายจ่ายอื่น ๆ</h3>
        <form id="ledger-form" class="space-y-3 text-sm">
          <div>
            <label class="block text-xs font-semibold mb-1">ประเภทรายการ</label>
            <select id="trx-type" class="w-full border rounded-xl p-2.5">
              <option value="รายจ่าย">รายจ่าย (ค่าไฟฟ้า / ซ่อมบำรุง / อะไหล่)</option>
              <option value="รายรับ">รายรับ (ค่าติดตั้งมิเตอร์ / เงินสมทบ)</option>
            </select>
          </div>
          <div><label class="block text-xs font-semibold mb-1">หมวดหมู่ / รายการ</label><input type="text" id="trx-cat" required class="w-full border rounded-xl p-2.5" placeholder="เช่น ค่าไฟฟ้าปั๊มน้ำประจำเดือน" /></div>
          <div><label class="block text-xs font-semibold mb-1">จำนวนเงิน (บาท)</label><input type="number" step="0.01" id="trx-amt" required class="w-full border rounded-xl p-2.5 font-bold" placeholder="0.00" /></div>
          <div><label class="block text-xs font-semibold mb-1">รายละเอียดเพิ่มเติม</label><input type="text" id="trx-note" class="w-full border rounded-xl p-2.5" placeholder="เลขที่ใบเสร็จ / หมายเหตุ" /></div>
          <button type="submit" class="w-full bg-theme-primary hover:bg-theme-primary-hover text-white font-semibold py-2.5 rounded-xl shadow">บันทึกรายการบัญชี</button>
        </form>
      </div>

      <div class="lg:col-span-8 bg-white rounded-2xl shadow-xs border border-slate-200/80 overflow-hidden">
        <div class="p-4 sm:p-5 border-b border-slate-100"><h3 class="font-bold text-base text-slate-800">สมุดบันทึกรายรับ-รายจ่ายอื่น ๆ ของกองทุนประปา</h3></div>
        <div class="overflow-x-auto">
          <table class="w-full text-left border-collapse text-xs sm:text-sm">
            <thead>
              <tr class="bg-slate-50 border-b text-slate-600">
                <th class="p-3">วันที่</th>
                <th class="p-3">ประเภท</th>
                <th class="p-3">รายการ</th>
                <th class="p-3 text-right">จำนวนเงิน</th>
                <th class="p-3">ผู้บันทึก</th>
              </tr>
            </thead>
            <tbody class="divide-y divide-slate-100">
              ${appState.otherTransactions.map((t) => `
                <tr class="hover:bg-slate-50">
                  <td class="p-3 text-xs">${t.date}</td>
                  <td class="p-3"><span class="px-2 py-0.5 rounded-full text-[11px] font-semibold ${t.type === 'รายรับ' ? 'bg-emerald-100 text-emerald-700' : 'bg-red-100 text-red-700'}">${t.type}</span></td>
                  <td class="p-3"><div class="font-medium text-slate-800">${t.category}</div><div class="text-[11px] text-slate-400">${t.note || '-'}</div></td>
                  <td class="p-3 text-right font-bold ${t.type === 'รายรับ' ? 'text-emerald-600' : 'text-red-600'}">${t.type === 'รายรับ' ? '+' : '-'}${formatMoney(t.amount)} ฿</td>
                  <td class="p-3 text-xs text-slate-500">${t.recordedBy}</td>
                </tr>
              `).join('')}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  `;

  document.getElementById('ledger-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    const type = document.getElementById('trx-type').value;
    const category = document.getElementById('trx-cat').value.trim();
    const amount = parseFloat(document.getElementById('trx-amt').value);
    const note = document.getElementById('trx-note').value.trim();
    appState.otherTransactions.unshift({
      id: 'TRX-' + Date.now(),
      date: new Date().toLocaleDateString('th-TH'),
      type,
      category,
      amount,
      note,
      recordedBy: currentUser.fullName
    });
    await recordAuditLog(`บันทึก${type}อื่น ๆ`, `${category} จำนวน ${formatMoney(amount)} บาท`);
    showToast('บันทึกรายการเรียบร้อยแล้ว', 'success');
    renderOtherLedgerView(container);
  });
}

function renderMembersMasterView(container) {
  const canEdit = ['admin', 'staff'].includes(currentUser.role);
  container.innerHTML = `
    <div class="bg-white rounded-2xl shadow-xs border border-slate-200/80 overflow-hidden">
      <div class="p-4 sm:p-5 border-b border-slate-100 flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 class="font-bold text-base text-slate-800">ทะเบียนรายชื่อผู้ใช้น้ำ / สมาชิกหมู่บ้าน</h2>
          <p class="text-xs text-slate-500">รหัสผ่านของสมาชิกถูกเข้ารหัส SHA-256 ป้องกันการเปิดดู</p>
        </div>
        ${canEdit ? `<button onclick="openAddMemberModal()" class="bg-theme-primary hover:bg-theme-primary-hover text-white px-4 py-2 rounded-xl text-xs font-semibold shadow">+ เพิ่มผู้ใช้น้ำใหม่</button>` : ''}
      </div>
      <div class="overflow-x-auto">
        <table class="w-full text-left border-collapse text-xs sm:text-sm">
          <thead>
            <tr class="bg-slate-50 border-b text-slate-600">
              <th class="p-3">บ้านเลขที่</th>
              <th class="p-3">ชื่อ-นามสกุลผู้ใช้น้ำ</th>
              <th class="p-3">เบอร์โทรศัพท์</th>
              <th class="p-3 text-right">เลขมิเตอร์ล่าสุด</th>
              <th class="p-3">ความปลอดภัยรหัสผ่าน</th>
            </tr>
          </thead>
          <tbody class="divide-y divide-slate-100">
            ${appState.members.map((m) => `
              <tr class="hover:bg-slate-50">
                <td class="p-3 font-bold text-theme-primary">${m.houseNo}</td>
                <td class="p-3 font-medium">${m.fullName}</td>
                <td class="p-3 text-slate-600">${m.phone || '-'}</td>
                <td class="p-3 text-right font-mono font-bold">${m.lastMeter}</td>
                <td class="p-3"><span class="px-2 py-0.5 rounded-full text-[11px] bg-slate-100 text-slate-600 border"><i class="fa-solid fa-lock text-[10px] mr-1"></i>SHA-256 Encrypted</span></td>
              </tr>
            `).join('')}
          </tbody>
        </table>
      </div>
    </div>
  `;
}

function openAddMemberModal() {
  openModal(`
    <div class="p-6 space-y-4">
      <div class="flex justify-between items-center border-b pb-3">
        <h3 class="font-bold text-base">เพิ่มทะเบียนผู้ใช้น้ำ / สมาชิกใหม่</h3>
        <button onclick="closeModal()" class="text-slate-400"><i class="fa-solid fa-xmark"></i></button>
      </div>
      <form id="add-member-form" class="space-y-3 text-sm">
        <div><label class="block text-xs font-semibold mb-1">บ้านเลขที่ (ใช้เป็น Username ล็อกอิน)</label><input type="text" id="nm-house" required class="w-full border rounded-xl p-2.5" placeholder="เช่น 99/6" /></div>
        <div><label class="block text-xs font-semibold mb-1">ชื่อ-นามสกุล</label><input type="text" id="nm-name" required class="w-full border rounded-xl p-2.5" /></div>
        <div><label class="block text-xs font-semibold mb-1">เบอร์โทรศัพท์</label><input type="text" id="nm-phone" class="w-full border rounded-xl p-2.5" /></div>
        <div><label class="block text-xs font-semibold mb-1">เลขมิเตอร์เริ่มต้น</label><input type="number" id="nm-meter" value="0" class="w-full border rounded-xl p-2.5" /></div>
        <div><label class="block text-xs font-semibold mb-1">รหัสผ่านเริ่มต้น (เข้ารหัส SHA-256)</label><input type="password" id="nm-pass" value="1234" required class="w-full border rounded-xl p-2.5" /></div>
        <div class="flex justify-end gap-2 pt-2">
          <button type="button" onclick="closeModal()" class="px-4 py-2 border rounded-xl text-xs">ยกเลิก</button>
          <button type="submit" class="px-4 py-2 bg-theme-primary text-white rounded-xl text-xs font-semibold">บันทึกข้อมูลสมาชิก</button>
        </div>
      </form>
    </div>
  `, 'max-w-md');

  document.getElementById('add-member-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    const houseNo = document.getElementById('nm-house').value.trim();
    const passHash = await sha256Hash(document.getElementById('nm-pass').value.trim());
    appState.members.push({
      id: 'M' + Date.now(),
      houseNo,
      username: houseNo,
      passwordHash: passHash,
      fullName: document.getElementById('nm-name').value.trim(),
      phone: document.getElementById('nm-phone').value.trim(),
      lastMeter: Number(document.getElementById('nm-meter').value || 0),
      status: 'ปกติ'
    });
    await recordAuditLog('เพิ่มสมาชิกผู้ใช้น้ำใหม่', `บ้านเลขที่ ${houseNo}`);
    closeModal();
    showToast('เพิ่มข้อมูลผู้ใช้น้ำเรียบร้อยแล้ว', 'success');
    renderMembersMasterView(document.getElementById('workspace-content'));
  });
}

function renderRatesMasterView(container) {
  container.innerHTML = `
    <div class="max-w-xl bg-white p-6 rounded-2xl shadow-xs border border-slate-200/80 space-y-4">
      <div class="border-b pb-3">
        <h2 class="font-bold text-base text-slate-800">จัดการอัตราค่าน้ำประปา ค่าบริการ และภาษี (VAT)</h2>
        <p class="text-xs text-slate-500 mt-0.5">การเปลี่ยนแปลงอัตราจะมีผลกับการออกบิลครั้งถัดไปทันที</p>
      </div>
      <form id="rates-form" class="space-y-3.5 text-sm">
        <div><label class="block text-xs font-semibold mb-1">อัตราค่าน้ำต่อหน่วย (บาท / หน่วย)</label><input type="number" step="0.01" id="rate-unit" value="${appState.rates.pricePerUnit}" required class="w-full border rounded-xl p-2.5 font-bold" /></div>
        <div class="grid grid-cols-2 gap-3">
          <div><label class="block text-xs font-semibold mb-1">ค่าบริการรายเดือน (บาท)</label><input type="number" step="0.01" id="rate-svc" value="${appState.rates.serviceFee}" required class="w-full border rounded-xl p-2.5" /></div>
          <div><label class="block text-xs font-semibold mb-1">ค่ารักษามิเตอร์ (บาท)</label><input type="number" step="0.01" id="rate-meter" value="${appState.rates.meterFee}" required class="w-full border rounded-xl p-2.5" /></div>
        </div>
        <div><label class="block text-xs font-semibold mb-1">ภาษีมูลค่าเพิ่ม VAT (%)</label><input type="number" step="0.01" id="rate-vat" value="${appState.rates.vatPercent}" required class="w-full border rounded-xl p-2.5" /></div>
        <button type="submit" class="w-full bg-theme-primary hover:bg-theme-primary-hover text-white font-semibold py-3 rounded-xl shadow">บันทึกอัตราค่าน้ำและ VAT</button>
      </form>
    </div>
  `;

  document.getElementById('rates-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    appState.rates.pricePerUnit = parseFloat(document.getElementById('rate-unit').value);
    appState.rates.serviceFee = parseFloat(document.getElementById('rate-svc').value);
    appState.rates.meterFee = parseFloat(document.getElementById('rate-meter').value);
    appState.rates.vatPercent = parseFloat(document.getElementById('rate-vat').value);
    await recordAuditLog('แก้ไขอัตราค่าน้ำและ VAT', `หน่วยละ ${appState.rates.pricePerUnit} บาท, VAT ${appState.rates.vatPercent}%`);
    showToast('บันทึกอัตราค่าน้ำและ VAT เรียบร้อยแล้ว', 'success');
  });
}

function renderUsersMasterView(container) {
  container.innerHTML = `
    <div class="bg-white rounded-2xl shadow-xs border border-slate-200/80 overflow-hidden">
      <div class="p-4 sm:p-5 border-b border-slate-100 flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 class="font-bold text-base text-slate-800">จัดการผู้ใช้งานและสิทธิ์การเข้าถึง (RBAC)</h2>
          <p class="text-xs text-slate-500">กำหนดบทบาทผู้ดูแลระบบ เหรัญญิก พนักงานออกบิล และรีเซ็ตรหัสผ่าน</p>
        </div>
      </div>
      <div class="overflow-x-auto">
        <table class="w-full text-left border-collapse text-xs sm:text-sm">
          <thead>
            <tr class="bg-slate-50 border-b text-slate-600">
              <th class="p-3">Username</th>
              <th class="p-3">ชื่อ-นามสกุล</th>
              <th class="p-3">บทบาทสิทธิ์ (Role)</th>
              <th class="p-3">ตำแหน่ง</th>
              <th class="p-3 text-center">จัดการความปลอดภัย</th>
            </tr>
          </thead>
          <tbody class="divide-y divide-slate-100">
            ${appState.users.map((u) => `
              <tr class="hover:bg-slate-50">
                <td class="p-3 font-mono font-bold text-theme-primary">${u.username}</td>
                <td class="p-3 font-medium">${u.fullName}</td>
                <td class="p-3"><span class="px-2.5 py-1 rounded-full text-[11px] font-semibold bg-slate-100 text-slate-800">${getRoleLabel(u.role)}</span></td>
                <td class="p-3 text-xs text-slate-500">${u.position}</td>
                <td class="p-3 text-center">
                  <button onclick="openResetUserPasswordModal('${u.id}', '${u.fullName}')" class="bg-indigo-600 hover:bg-indigo-700 text-white px-3 py-1.5 rounded-lg text-xs font-medium">
                    <i class="fa-solid fa-key"></i> รีเซ็ตรหัสผ่าน
                  </button>
                </td>
              </tr>
            `).join('')}
          </tbody>
        </table>
      </div>
    </div>
  `;
}

function openResetUserPasswordModal(userId, fullName) {
  openModal(`
    <div class="p-6 space-y-4">
      <div class="flex justify-between items-center border-b pb-3">
        <h3 class="font-bold text-base">รีเซ็ตรหัสผ่านผู้ใช้งาน</h3>
        <button onclick="closeModal()" class="text-slate-400"><i class="fa-solid fa-xmark"></i></button>
      </div>
      <p class="text-xs text-slate-500">บัญชีเป้าหมาย: <b class="text-slate-800">${fullName}</b> (ระบบจะเข้ารหัส SHA-256 ทันที)</p>
      <form id="reset-pwd-form" class="space-y-3 text-sm">
        <div><label class="block text-xs font-semibold mb-1">รหัสผ่านใหม่</label><input type="password" id="rp-new" required minlength="4" class="w-full border rounded-xl p-2.5" /></div>
        <div class="flex justify-end gap-2 pt-2">
          <button type="button" onclick="closeModal()" class="px-4 py-2 border rounded-xl text-xs">ยกเลิก</button>
          <button type="submit" class="px-4 py-2 bg-indigo-600 text-white rounded-xl text-xs font-semibold">ยืนยันเปลี่ยนรหัสผ่าน</button>
        </div>
      </form>
    </div>
  `, 'max-w-sm');

  document.getElementById('reset-pwd-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    const user = appState.users.find((u) => u.id === userId);
    if (user) {
      user.passwordHash = await sha256Hash(document.getElementById('rp-new').value.trim());
      await recordAuditLog('รีเซ็ตรหัสผ่านผู้ใช้งาน', `เปลี่ยนรหัสผ่านให้ ${fullName}`);
      closeModal();
      showToast('รีเซ็ตรหัสผ่านใหม่เรียบร้อยแล้ว', 'success');
    }
  });
}

function renderThemeSettingsView(container) {
  const currentHex = localStorage.getItem(STORAGE_KEY_THEME) || '#1d4ed8';
  container.innerHTML = `
    <div class="max-w-2xl bg-white p-6 rounded-2xl shadow-xs border border-slate-200/80 space-y-6">
      <div class="border-b pb-3">
        <h2 class="font-bold text-base text-slate-800 flex items-center gap-2">
          <i class="fa-solid fa-palette text-theme-primary"></i>
          <span>ตั้งค่าธีมและสีหลักของเว็บไซต์ (Theme Customizer)</span>
        </h2>
        <p class="text-xs text-slate-500 mt-0.5">เลือกชุดสีมาตรฐานหรือกำหนดรหัสสี Hex ด้วยตนเอง ระบบจะเปลี่ยนสีแถบเมนู ปุ่ม และไฮไลต์ทันทีแบบ Real-time</p>
      </div>

      <div>
        <label class="block text-xs font-bold text-slate-700 mb-3">1. เลือกโทนสีแนะนำ (Presets)</label>
        <div class="grid grid-cols-1 sm:grid-cols-2 gap-3">
          ${THEME_PRESETS.map((p) => `
            <button type="button" onclick="handleThemeChange('${p.hex}')"
              class="flex items-center justify-between p-3 rounded-xl border ${currentHex.toLowerCase() === p.hex.toLowerCase() ? 'border-theme-primary bg-theme-light' : 'border-slate-200 hover:bg-slate-50'} transition text-left">
              <div class="flex items-center gap-3">
                <span class="w-8 h-8 rounded-lg shadow-inner shrink-0" style="background-color: ${p.hex};"></span>
                <div>
                  <div class="text-xs font-bold text-slate-800">${p.name}</div>
                  <div class="text-[11px] font-mono text-slate-400">${p.hex}</div>
                </div>
              </div>
              ${currentHex.toLowerCase() === p.hex.toLowerCase() ? '<i class="fa-solid fa-circle-check text-theme-primary"></i>' : ''}
            </button>
          `).join('')}
        </div>
      </div>

      <div class="pt-4 border-t border-slate-100">
        <label class="block text-xs font-bold text-slate-700 mb-2">2. เลือกสีอิสระ (Custom Hex Color Picker)</label>
        <div class="flex flex-wrap items-center gap-3">
          <input type="color" id="custom-color-picker" value="${currentHex}" oninput="handleThemeChange(this.value)"
            class="w-14 h-12 rounded-xl border border-slate-300 cursor-pointer p-1 bg-white" />
          <input type="text" id="custom-color-hex" value="${currentHex}" maxlength="7"
            class="border border-slate-300 rounded-xl px-3.5 py-2.5 font-mono text-sm uppercase w-32" />
          <button type="button" onclick="handleThemeChange(document.getElementById('custom-color-hex').value)"
            class="bg-theme-primary hover:bg-theme-primary-hover text-white px-4 py-2.5 rounded-xl text-xs font-semibold shadow">
            นำไปใช้และบันทึก
          </button>
        </div>
      </div>
    </div>
  `;
}

async function handleThemeChange(hex) {
  if (!/^#[0-9A-Fa-f]{6}$/.test(hex)) {
    showToast('กรุณากรอกรหัสสี Hex ให้ถูกต้อง เช่น #1d4ed8', 'error');
    return;
  }
  applyThemeColor(hex, true);
  renderSidebarMenu();
  await recordAuditLog('เปลี่ยนสีธีมเว็บไซต์', `เปลี่ยนสีหลักเป็น ${hex}`);
  renderThemeSettingsView(document.getElementById('workspace-content'));
  showToast(`อัปเดตสีธีมเว็บไซต์เป็น ${hex} เรียบร้อยแล้ว`, 'success');
}

function renderSecuritySettingsView(container) {
  container.innerHTML = `
    <div class="space-y-6">
      <div class="grid grid-cols-1 lg:grid-cols-2 gap-6">
        <div class="bg-white p-6 rounded-2xl shadow-xs border border-slate-200/80 space-y-4">
          <div class="flex items-center gap-3 border-b pb-3">
            <div class="w-10 h-10 rounded-xl bg-emerald-100 text-emerald-700 flex items-center justify-center text-lg">
              <i class="fa-solid fa-shield-halved"></i>
            </div>
            <div>
              <h2 class="font-bold text-base text-slate-800">สถานะการเข้ารหัสข้อมูล (Web Crypto API)</h2>
              <p class="text-xs text-emerald-600 font-semibold">กำลังทำงานเต็มรูปแบบ (Active &amp; Protected)</p>
            </div>
          </div>
          <div class="space-y-2.5 text-xs text-slate-600">
            <div class="flex justify-between p-2.5 bg-slate-50 rounded-xl"><span>อัลกอริทึมเข้ารหัสฐานข้อมูล LocalStorage:</span><b class="font-mono text-slate-900">AES-GCM (256-bit)</b></div>
            <div class="flex justify-between p-2.5 bg-slate-50 rounded-xl"><span>อัลกอริทึมแฮชรหัสผ่านผู้ใช้งาน:</span><b class="font-mono text-slate-900">SHA-256 + Salted</b></div>
            <div class="flex justify-between p-2.5 bg-slate-50 rounded-xl"><span>การอนุญาตสิทธิ์เข้าถึงข้อมูล (RBAC):</span><b class="text-emerald-700">แยกสิทธิ์ 4 ระดับชัดเจน</b></div>
          </div>
        </div>

        <div class="bg-white p-6 rounded-2xl shadow-xs border border-slate-200/80 space-y-4">
          <h3 class="font-bold text-base text-slate-800 border-b pb-3">ตั้งค่าล็อกหน้าจออัตโนมัติ (Session Timeout)</h3>
          <form id="sec-timeout-form" class="space-y-3 text-sm">
            <div>
              <label class="block text-xs font-semibold mb-1">ระยะเวลาล็อกหน้าจอเมื่อไม่มีการใช้งาน (นาที)</label>
              <select id="sec-timeout-min" class="w-full border rounded-xl p-2.5">
                <option value="5" ${appState.security.timeoutMinutes === 5 ? 'selected' : ''}>5 นาที</option>
                <option value="15" ${appState.security.timeoutMinutes === 15 ? 'selected' : ''}>15 นาที (แนะนำ)</option>
                <option value="30" ${appState.security.timeoutMinutes === 30 ? 'selected' : ''}>30 นาที</option>
                <option value="60" ${appState.security.timeoutMinutes === 60 ? 'selected' : ''}>60 นาที</option>
              </select>
            </div>
            <button type="submit" class="w-full bg-theme-primary hover:bg-theme-primary-hover text-white font-semibold py-2.5 rounded-xl shadow">บันทึกการตั้งค่าความปลอดภัย</button>
          </form>
        </div>
      </div>

      <div class="bg-white rounded-2xl shadow-xs border border-slate-200/80 overflow-hidden">
        <div class="p-4 sm:p-5 border-b border-slate-100">
          <h3 class="font-bold text-base text-slate-800">บันทึกประวัติการเข้าใช้งานและเหตุการณ์ความปลอดภัย (Audit Log)</h3>
        </div>
        <div class="overflow-x-auto">
          <table class="w-full text-left border-collapse text-xs sm:text-sm">
            <thead>
              <tr class="bg-slate-50 border-b text-slate-600">
                <th class="p-3">วัน-เวลา</th>
                <th class="p-3">ผู้ดำเนินการ</th>
                <th class="p-3">กิจกรรม</th>
                <th class="p-3">รายละเอียด</th>
                <th class="p-3">ผลลัพธ์</th>
              </tr>
            </thead>
            <tbody class="divide-y divide-slate-100">
              ${appState.auditLogs.slice(0, 25).map((log) => `
                <tr class="hover:bg-slate-50">
                  <td class="p-3 font-mono text-[11px] text-slate-500 whitespace-nowrap">${log.timestamp}</td>
                  <td class="p-3 font-medium text-slate-800">${log.actor}</td>
                  <td class="p-3 font-semibold text-theme-primary">${log.action}</td>
                  <td class="p-3 text-xs text-slate-600">${log.detail}</td>
                  <td class="p-3"><span class="px-2 py-0.5 rounded-full text-[11px] font-semibold ${log.status === 'สำเร็จ' ? 'bg-emerald-100 text-emerald-700' : 'bg-red-100 text-red-700'}">${log.status}</span></td>
                </tr>
              `).join('')}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  `;

  document.getElementById('sec-timeout-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    const mins = parseInt(document.getElementById('sec-timeout-min').value, 10);
    appState.security.timeoutMinutes = mins;
    sessionTimeoutSeconds = mins * 60;
    resetSessionTimer();
    await recordAuditLog('เปลี่ยนเวลา Session Timeout', `กำหนดเป็น ${mins} นาที`);
    showToast('บันทึกการตั้งค่าความปลอดภัยเรียบร้อยแล้ว', 'success');
  });
}

function renderVillageSettingsView(container) {
  container.innerHTML = `
    <div class="max-w-2xl bg-white p-6 rounded-2xl shadow-xs border border-slate-200/80 space-y-4">
      <h2 class="font-bold text-base text-slate-800 border-b pb-3">ตั้งค่าข้อมูลหมู่บ้าน หัวใบเสร็จ และบัญชีธนาคารรับชำระ</h2>
      <form id="village-form" class="space-y-3.5 text-sm">
        <div><label class="block text-xs font-semibold mb-1">ชื่อหน่วยงาน / การประปาหมู่บ้าน</label><input type="text" id="vil-name" value="${appState.village.name}" required class="w-full border rounded-xl p-2.5" /></div>
        <div><label class="block text-xs font-semibold mb-1">ที่อยู่สำนักงาน</label><input type="text" id="vil-addr" value="${appState.village.address}" required class="w-full border rounded-xl p-2.5" /></div>
        <div><label class="block text-xs font-semibold mb-1">เบอร์โทรศัพท์ติดต่อ</label><input type="text" id="vil-phone" value="${appState.village.phone}" class="w-full border rounded-xl p-2.5" /></div>
        <div class="grid grid-cols-1 sm:grid-cols-3 gap-3 pt-2 border-t">
          <div><label class="block text-xs font-semibold mb-1">ธนาคารรับโอน</label><input type="text" id="vil-bank" value="${appState.bank.bankName}" class="w-full border rounded-xl p-2.5" /></div>
          <div><label class="block text-xs font-semibold mb-1">เลขที่บัญชี</label><input type="text" id="vil-accno" value="${appState.bank.accountNo}" class="w-full border rounded-xl p-2.5" /></div>
          <div><label class="block text-xs font-semibold mb-1">ชื่อบัญชี</label><input type="text" id="vil-accname" value="${appState.bank.accountName}" class="w-full border rounded-xl p-2.5" /></div>
        </div>
        <div><label class="block text-xs font-semibold mb-1">หมายเหตุท้ายบิล</label><textarea id="vil-footer" rows="2" class="w-full border rounded-xl p-2.5">${appState.village.billFooter}</textarea></div>
        <button type="submit" class="w-full bg-theme-primary hover:bg-theme-primary-hover text-white font-semibold py-3 rounded-xl shadow">บันทึกข้อมูลหมู่บ้านและหัวบิล</button>
      </form>
    </div>
  `;

  document.getElementById('village-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    appState.village.name = document.getElementById('vil-name').value.trim();
    appState.village.address = document.getElementById('vil-addr').value.trim();
    appState.village.phone = document.getElementById('vil-phone').value.trim();
    appState.village.billFooter = document.getElementById('vil-footer').value.trim();
    appState.bank.bankName = document.getElementById('vil-bank').value.trim();
    appState.bank.accountNo = document.getElementById('vil-accno').value.trim();
    appState.bank.accountName = document.getElementById('vil-accname').value.trim();
    document.getElementById('sidebar-village-name').innerText = appState.village.name;
    await recordAuditLog('แก้ไขข้อมูลหมู่บ้านและหัวบิล', appState.village.name);
    showToast('บันทึกข้อมูลหมู่บ้านเรียบร้อยแล้ว', 'success');
  });
}

function openReceiptModal(billId) {
  const b = appState.bills.find((x) => x.billId === billId);
  if (!b) return;
  const isPaid = b.status === 'ชำระแล้ว';

  openModal(`
    <div class="bg-slate-800 text-white px-5 py-3 flex justify-between items-center no-print">
      <span class="text-xs font-semibold">เอกสาร${isPaid ? 'ใบเสร็จรับเงิน' : 'ใบแจ้งหนี้ค่าน้ำประปา'}</span>
      <div class="flex gap-2">
        <button onclick="window.print()" class="bg-theme-primary text-white px-3.5 py-1.5 rounded-lg text-xs font-semibold">
          <i class="fa-solid fa-print"></i> พิมพ์ / PDF
        </button>
        <button onclick="closeModal()" class="bg-slate-700 px-3 py-1.5 rounded-lg text-xs">ปิด</button>
      </div>
    </div>
    <div id="receipt-printable" class="p-6 sm:p-8 bg-white text-slate-800 space-y-5">
      <div class="flex justify-between items-start border-b-2 border-slate-800 pb-4">
        <div>
          <h2 class="text-lg font-bold text-slate-900">${appState.village.name}</h2>
          <p class="text-xs text-slate-500">${appState.village.address}</p>
          <p class="text-xs text-slate-500">โทร. ${appState.village.phone}</p>
        </div>
        <div class="text-right">
          <span class="px-3 py-1 rounded-lg text-xs font-bold ${isPaid ? 'bg-emerald-100 text-emerald-800' : 'bg-amber-100 text-amber-800'}">
            ${isPaid ? 'ใบเสร็จรับเงิน / RECEIPT' : 'ใบแจ้งหนี้ / INVOICE'}
          </span>
          <p class="text-xs mt-2">เลขที่: <b>${b.billId}</b></p>
          <p class="text-xs">รอบบิล: <b>${b.billingMonth}</b></p>
        </div>
      </div>

      <div class="grid grid-cols-2 gap-4 bg-slate-50 p-4 rounded-xl text-xs">
        <div>
          <p class="text-slate-400">ผู้ใช้น้ำ</p>
          <p class="font-bold text-sm">บ้านเลขที่ ${b.houseNo}</p>
          <p>${b.memberName}</p>
        </div>
        <div class="text-right">
          <p class="text-slate-400">ข้อมูลมิเตอร์</p>
          <p>ครั้งก่อน: <b>${b.prevMeter}</b> | ครั้งนี้: <b>${b.currMeter}</b></p>
          <p class="text-theme-primary font-bold">ใช้ไปสุทธิ: ${b.units} หน่วย</p>
        </div>
      </div>

      <table class="w-full text-left border-collapse text-xs sm:text-sm border">
        <thead>
          <tr class="bg-slate-800 text-white">
            <th class="p-2.5">รายการ</th>
            <th class="p-2.5 text-right">จำนวนเงิน (บาท)</th>
          </tr>
        </thead>
        <tbody class="divide-y">
          <tr><td class="p-2.5">ค่าน้ำประปา (${b.units} หน่วย)</td><td class="p-2.5 text-right">${formatMoney(b.waterCost)}</td></tr>
          <tr><td class="p-2.5">ค่าบริการรายเดือนและค่ารักษามิเตอร์</td><td class="p-2.5 text-right">${formatMoney(b.serviceFee)}</td></tr>
          <tr><td class="p-2.5">ภาษีมูลค่าเพิ่ม (VAT)</td><td class="p-2.5 text-right">${formatMoney(b.vat)}</td></tr>
          <tr class="bg-slate-100 font-bold text-base"><td class="p-3">ยอดรวมสุทธิ</td><td class="p-3 text-right">${formatMoney(b.totalAmount)} บาท</td></tr>
        </tbody>
      </table>

      <div class="text-xs text-slate-500 flex justify-between pt-2">
        <div>
          <p>สถานะ: <b>${b.status}</b> ${b.paidDate ? `(${b.paidDate})` : ''}</p>
          <p>${appState.village.billFooter}</p>
        </div>
        <div class="text-right">
          <p>ผู้ออกบิล: ${b.issuedBy}</p>
          ${b.verifiedBy ? `<p>ผู้รับรองยอด: ${b.verifiedBy}</p>` : ''}
        </div>
      </div>
    </div>
  `);
}

function openMemberPayModal(billId) {
  const b = appState.bills.find((x) => x.billId === billId);
  if (!b) return;

  openModal(`
    <div class="p-6 space-y-4">
      <div class="flex justify-between items-center border-b pb-3">
        <h3 class="font-bold text-base">บันทึก / แจ้งชำระเงินค่าน้ำ (${b.billId})</h3>
        <button onclick="closeModal()" class="text-slate-400"><i class="fa-solid fa-xmark"></i></button>
      </div>
      <div class="bg-theme-light border border-theme-light p-3.5 rounded-xl text-xs space-y-1">
        <p class="font-bold text-theme-primary">${appState.bank.bankName}</p>
        <p>เลขบัญชี: <b>${appState.bank.accountNo}</b> (${appState.bank.accountName})</p>
        <p class="text-sm font-bold text-slate-900 pt-1">ยอดที่ต้องชำระ: ${formatMoney(b.totalAmount)} บาท</p>
      </div>
      <form id="pay-submit-form" class="space-y-3 text-sm">
        <div>
          <label class="block text-xs font-semibold mb-1">ช่องทางการชำระเงิน</label>
          <select id="pay-method-sel" class="w-full border rounded-xl p-2.5">
            <option value="โอนเงิน">โอนเงินผ่านธนาคาร (ส่งให้เหรัญญิกตรวจสอบ)</option>
            ${['admin', 'staff', 'treasurer'].includes(currentUser.role) ? '<option value="เงินสด">รับชำระด้วยเงินสดหน้างาน</option>' : ''}
          </select>
        </div>
        <div>
          <label class="block text-xs font-semibold mb-1">เลขที่อ้างอิงสลิป / หมายเหตุ</label>
          <input type="text" id="pay-slip-ref" required class="w-full border rounded-xl p-2.5" placeholder="เช่น REF-123456 หรือ รับเงินสดเรียบร้อย" />
        </div>
        <div class="flex justify-end gap-2 pt-2">
          <button type="button" onclick="closeModal()" class="px-4 py-2 border rounded-xl text-xs">ยกเลิก</button>
          <button type="submit" class="px-4 py-2 bg-emerald-600 text-white rounded-xl text-xs font-semibold">ยืนยันการชำระเงิน</button>
        </div>
      </form>
    </div>
  `, 'max-w-md');

  document.getElementById('pay-submit-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    const method = document.getElementById('pay-method-sel').value;
    const ref = document.getElementById('pay-slip-ref').value.trim();
    const now = new Date();
    b.paidDate = now.toLocaleDateString('th-TH') + ' ' + now.toLocaleTimeString('th-TH', { hour: '2-digit', minute: '2-digit' });
    b.paymentMethod = method;
    b.slipRef = ref;

    if (method === 'เงินสด') {
      b.status = 'ชำระแล้ว';
      b.collectedBy = currentUser.fullName;
      b.verifiedBy = currentUser.role === 'treasurer' ? currentUser.fullName : 'รอเหรัญญิกรับยอดนำส่ง';
      await recordAuditLog('รับชำระค่าน้ำด้วยเงินสด', `บิล ${b.billId} บ้าน ${b.houseNo} ยอด ${formatMoney(b.totalAmount)} บาท`);
      showToast('บันทึกการรับชำระเงินสดเรียบร้อยแล้ว', 'success');
    } else {
      b.status = 'รอตรวจสอบ';
      b.collectedBy = 'โอนเข้าบัญชีหมู่บ้าน';
      await recordAuditLog('แจ้งโอนเงินชำระค่าน้ำ', `บิล ${b.billId} บ้าน ${b.houseNo} เลขอ้างอิง ${ref}`);
      showToast('ส่งหลักฐานการโอนเงินให้เหรัญญิกตรวจสอบแล้ว', 'success');
    }

    closeModal();
    renderWorkspaceView(activeRoute);

    // ส่งสถานะการชำระเงินไปยัง Google Sheet
    if (typeof apiCall === 'function') {
      try {
        await apiCall('payBill', {
          bill_id: b.billId,
          payment_method: method,
          slip_base64: ''
        }, { showLoader: false, silent: true });
      } catch (e) {
        console.warn('ไม่สามารถส่งข้อมูลการชำระเงินไปยัง Google Sheet:', e);
      }
    }
  });
}

function openSlipPreviewModal(billId) {
  const b = appState.bills.find((x) => x.billId === billId);
  if (!b) return;
  openModal(`
    <div class="p-6 text-center space-y-4">
      <div class="flex justify-between items-center border-b pb-3">
        <h3 class="font-bold text-base">หลักฐานการโอนเงิน (${b.billId})</h3>
        <button onclick="closeModal()" class="text-slate-400"><i class="fa-solid fa-xmark"></i></button>
      </div>
      <div class="bg-slate-50 border-2 border-dashed border-slate-300 rounded-2xl p-6 space-y-2">
        <div class="w-12 h-12 rounded-full bg-emerald-100 text-emerald-600 flex items-center justify-center mx-auto text-xl">
          <i class="fa-solid fa-receipt"></i>
        </div>
        <div class="font-bold text-slate-800">สลิปโอนเงินอิเล็กทรอนิกส์ (E-Slip Verified)</div>
        <div class="text-xs text-slate-500">ผู้โอน: บ้านเลขที่ ${b.houseNo} (${b.memberName})</div>
        <div class="text-lg font-bold text-blue-700">${formatMoney(b.totalAmount)} บาท</div>
        <div class="text-xs font-mono text-slate-600">เลขอ้างอิง: ${b.slipRef || '-'}</div>
        <div class="text-[11px] text-slate-400">วัน-เวลา: ${b.paidDate}</div>
      </div>
      <div class="flex justify-center gap-2">
        <button onclick="closeModal()" class="px-4 py-2 border rounded-xl text-xs">ปิด</button>
        <button onclick="closeModal(); verifyPayerBill('${b.billId}', true)" class="px-4 py-2 bg-emerald-600 text-white rounded-xl text-xs font-semibold">อนุมัติยอดนี้ทันที</button>
      </div>
    </div>
  `, 'max-w-sm');
}

function toSnakeCase(obj) {
  const result = {};
  for (const [key, val] of Object.entries(obj)) {
    const snakeKey = key.replace(/[A-Z]/g, (m) => '_' + m.toLowerCase());
    result[snakeKey] = val;
  }
  return result;
}

function renderProfileView(container) {
  const user = currentUser;
  const member = appState.members.find((m) => m.houseNo === user.houseNo || m.id === user.id);
  const myBills = getVisibleBills();
  const unpaidBills = myBills.filter((b) => b.status !== 'ชำระแล้ว');
  const totalUnpaid = unpaidBills.reduce((s, b) => s + Number(b.totalAmount), 0);

  container.innerHTML = `
    <div class="space-y-6">
      <div class="bg-white p-5 sm:p-6 rounded-2xl shadow-xs border border-slate-200/80">
        <div class="flex flex-col sm:flex-row justify-between items-start sm:items-center gap-4 border-b sm:border-b-0 border-r-0 sm:border-r border-slate-200 pb-4 sm:pb-0 pr-4 sm:pr-0">
          <div>
            <h2 class="font-bold text-lg text-slate-800">ข้อมูลโปรไฟล์ผู้ใช้งาน</h2>
            <p class="text-xs text-slate-500 mt-1">${getRoleLabel(user.role)} • รหัสผู้ใช้: ${user.id}</p>
          </div>
          <div class="w-16 h-16 rounded-full bg-theme-primary text-white flex items-center justify-center font-bold text-xl shadow-lg">
            ${(user.fullName || 'ผู้ใช้').charAt(0)}
          </div>
        </div>
        <div class="grid grid-cols-1 md:grid-cols-2 gap-4 mt-5">
          <div class="bg-slate-50 p-4 rounded-xl border border-slate-200">
            <p class="text-[11px] uppercase tracking-wider text-slate-400 font-semibold mb-2">ชื่อผู้ใช้งาน</p>
            <p class="font-medium text-slate-800">${user.username || '-'}</p>
          </div>
          <div class="bg-slate-50 p-4 rounded-xl border border-slate-200">
            <p class="text-[11px] uppercase tracking-wider text-slate-400 font-semibold mb-2">ชื่อ-นามสกุล</p>
            <p class="font-medium text-slate-800">${user.fullName || '-'}</p>
          </div>
          <div class="bg-slate-50 p-4 rounded-xl border border-slate-200">
            <p class="text-[11px] uppercase tracking-wider text-slate-400 font-semibold mb-2">บทบาทในระบบ</p>
            <p class="font-medium text-slate-800 capitalize">${getRoleLabel(user.role)}</p>
          </div>
          <div class="bg-slate-50 p-4 rounded-xl border border-slate-200">
            <p class="text-[11px] uppercase tracking-wider text-slate-400 font-semibold mb-2">ตำแหน่ง</p>
            <p class="font-medium text-slate-800">${user.position || '-'}</p>
          </div>
          ${member ? `
          <div class="bg-slate-50 p-4 rounded-xl border border-slate-200">
            <p class="text-[11px] uppercase tracking-wider text-slate-400 font-semibold mb-2">บ้านเลขที่</p>
            <p class="font-bold text-theme-primary text-lg">${member.houseNo}</p>
          </div>
          <div class="bg-slate-50 p-4 rounded-xl border border-slate-200">
            <p class="text-[11px] uppercase tracking-wider text-slate-400 font-semibold mb-2">เลขมิเตอร์ล่าสุด</p>
            <p class="font-medium text-slate-800">${member.lastMeter || 0} หน่วย</p>
          </div>
          ` : ''}
          <div class="bg-amber-50 p-4 rounded-xl border border-amber-200">
            <p class="text-[11px] uppercase tracking-wider text-amber-600 font-semibold mb-2">ยอดค้างชำระรวม</p>
            <p class="font-bold text-amber-700 text-lg">${formatMoney(totalUnpaid)} บาท</p>
          </div>
        </div>
      </div>

      <div class="bg-white p-5 sm:p-6 rounded-2xl shadow-xs border border-slate-200/80">
        <h3 class="font-bold text-sm text-slate-800 mb-4 flex items-center gap-2">
          <i class="fa-solid fa-file-invoice text-theme-primary"></i>
          <span>ประวัติบิลค่าน้ำของฉัน</span>
        </h3>
        <div class="overflow-x-auto">
          <table class="w-full text-left border-collapse text-xs sm:text-sm">
            <thead>
              <tr class="bg-slate-50 text-slate-600 border-b">
                <th class="p-3">เลขที่บิล</th>
                <th class="p-3">รอบบิล</th>
                <th class="p-3 text-right">หน่วย</th>
                <th class="p-3 text-right">ยอดรวม</th>
                <th class="p-3">สถานะ</th>
              </tr>
            </thead>
            <tbody class="divide-y divide-slate-100">
              ${myBills.slice(0, 10).map((b) => `
                <tr class="hover:bg-slate-50">
                  <td class="p-3 font-mono text-xs font-bold text-slate-800">${b.billId}</td>
                  <td class="p-3 text-xs text-slate-600">${b.billingMonth}</td>
                  <td class="p-3 text-right">${b.units}</td>
                  <td class="p-3 text-right font-bold">${formatMoney(b.totalAmount)} ฿</td>
                  <td class="p-3"><span class="px-2.5 py-1 rounded-full text-[11px] font-semibold ${b.status === 'ชำระแล้ว' ? 'bg-emerald-100 text-emerald-700' : 'bg-amber-100 text-amber-700'}">${b.status}</span></td>
                </tr>
              `).join('')}
            </tbody>
          </table>
        </div>
        ${myBills.length === 0 ? '<div class="text-center py-6 text-sm text-slate-400">ยังไม่มีประวัติบิลค่าน้ำในระบบ</div>' : ''}
      </div>
    </div>
  `;
}

window.addEventListener('DOMContentLoaded', async () => {
  loadSavedTheme();
  await initializeSystemData();
  if (typeof syncFromCloudIfAvailable === 'function') syncFromCloudIfAvailable();
  const savedSession = await loadEncryptedSession();
  if (savedSession) {
    enterApplication();
  }
});
