/* ============================================================================
   ดึงลงเพื่อรีเฟรช (มือถือ / แท็บเล็ต / แอปที่ติดตั้งบนหน้าจอหลัก) — ธีม "หยดน้ำ"
   - ดึง: เนื้อหาเลื่อนตามนิ้วแบบมีแรงต้าน หยดน้ำค่อย ๆ เติมน้ำตามระยะ ครบแล้วสั่นเบา ๆ
   - ปล่อย: น้ำกระเพื่อมเป็นคลื่น + วงน้ำแผ่ออก ระหว่างโหลดข้อมูล (loadAppData ไม่โหลดหน้าเว็บใหม่)
   - เสร็จ: หยดน้ำกลายเป็นเครื่องหมายถูก "อัปเดตแล้ว" แล้วเด้งกลับ
   - ทำงานเฉพาะจอสัมผัส เมื่ออยู่บนสุดของหน้า และไม่มีหน้าต่าง/เมนูเปิดอยู่
   - ปิดการรีเฟรชของเบราว์เซอร์เอง (overscroll-behavior ใน style.css) เพื่อไม่ให้ซ้อนกัน
   ========================================================================== */
(function () {
  if (!('ontouchstart' in window) && !(navigator.maxTouchPoints > 0)) return;
  const TRIGGER = 80, MAX = 140, HOLD = 92, LIFT = 88;       // px ที่ต้องดึง / ดึงได้สูงสุด / ระยะค้างไว้ตอนโหลด
  const reduce = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  let startY = 0, startX = 0, pull = 0, tracking = false, busy = false, armed = false;

  const el = document.createElement('div');
  el.id = 'ptr';
  el.setAttribute('role', 'status');
  el.setAttribute('aria-live', 'polite');
  el.innerHTML = `
    <div class="ptr-drop">
      <span class="ptr-ripple"></span><span class="ptr-ripple ptr-ripple-2"></span>
      <svg viewBox="0 0 48 48" aria-hidden="true">
        <defs><clipPath id="ptr-clip"><path d="M24 5C24 5 10 20.5 10 30a14 14 0 0 0 28 0C38 20.5 24 5 24 5z"/></clipPath></defs>
        <path class="ptr-shape" d="M24 5C24 5 10 20.5 10 30a14 14 0 0 0 28 0C38 20.5 24 5 24 5z"/>
        <g clip-path="url(#ptr-clip)">
          <g class="ptr-water">
            <path class="ptr-wave ptr-wave-back" d="M-48 4 q12 -5 24 0 t24 0 t24 0 t24 0 t24 0 V60 H-48z"/>
            <path class="ptr-wave" d="M-48 4 q12 5 24 0 t24 0 t24 0 t24 0 t24 0 V60 H-48z"/>
          </g>
        </g>
        <path class="ptr-shine" d="M17 29c0-3 1.5-6.5 3.5-9.5"/>
        <path class="ptr-check" d="M17 31l5 5 9-10"/>
      </svg>
    </div>
    <span class="ptr-label">ดึงลงเพื่อรีเฟรช</span>`;
  document.addEventListener('DOMContentLoaded', () => document.body.appendChild(el));
  document.documentElement.classList.add('has-ptr');

  const content = () => document.getElementById('workspace-content');
  const label = (t) => { const l = el.querySelector('.ptr-label'); if (l.textContent !== t) l.textContent = t; };
  const water = (p) => el.style.setProperty('--fill', String(Math.max(0, Math.min(1, p))));
  const blocked = () => {
    if (!currentUser || busy) return true;
    const shell = document.getElementById('app-shell');
    if (!shell || shell.classList.contains('hidden')) return true;
    const modal = document.getElementById('global-modal');
    if (modal && !modal.classList.contains('hidden')) return true;
    const more = document.getElementById('more-sheet');
    if (more && more.classList.contains('is-open')) return true;
    return (window.scrollY || document.documentElement.scrollTop) > 0;
  };
  const place = (y, animate) => {
    el.classList.toggle('is-dragging', !animate);
    const c = content();
    if (c) { c.classList.toggle('ptr-anim', !!animate); c.style.transform = y > 0 ? `translateY(${y}px)` : ''; }
    el.style.transform = `translate(-50%, ${Math.min(y, MAX) - LIFT}px)`;   // ป้ายอยู่เหนือขอบบนของเนื้อหาพอดี
    el.style.opacity = String(Math.min(1, y / (TRIGGER * 0.6)));
  };
  const rubber = (dy) => MAX * (1 - Math.exp(-dy / (MAX * 1.6)));   // ยิ่งดึงยิ่งหนืด
  const reset = () => {
    pull = 0; tracking = false; armed = false;
    el.className = '';
    place(0, true);
    water(0);
    setTimeout(() => { if (!tracking && !busy) label('ดึงลงเพื่อรีเฟรช'); }, 300);
  };
  const buzz = (ms) => { if (navigator.vibrate) try { navigator.vibrate(ms); } catch (_) { /* ไม่รองรับ */ } };

  window.addEventListener('touchstart', (e) => {
    if (e.touches.length !== 1 || blocked()) return;
    startY = e.touches[0].clientY; startX = e.touches[0].clientX; pull = 0; tracking = true; armed = false;
  }, { passive: true });

  window.addEventListener('touchmove', (e) => {
    if (!tracking) return;
    const dy = e.touches[0].clientY - startY, dx = e.touches[0].clientX - startX;
    if (dy <= 0 || Math.abs(dx) > Math.abs(dy) || (window.scrollY || 0) > 0) { if (pull) reset(); else tracking = false; return; }
    pull = rubber(dy);
    place(pull, false);
    water(pull / TRIGGER);
    const ready = pull >= TRIGGER;
    if (ready !== armed) {
      armed = ready;
      el.classList.toggle('is-ready', ready);
      label(ready ? 'ปล่อยเพื่อรีเฟรช' : 'ดึงลงเพื่อรีเฟรช');
      if (ready) buzz(8);
    }
  }, { passive: true });

  window.addEventListener('touchend', async () => {
    if (!tracking) return;
    tracking = false;
    if (!armed) { reset(); return; }
    busy = true;
    el.className = 'is-loading';
    label('กำลังอัปเดต…');
    water(0.62);
    place(HOLD, true);
    const started = Date.now();
    let ok = true;
    try { ok = (await loadAppData({ manual: true, quietOk: true })) !== false; }   // ข้อผิดพลาด: loadAppData แจ้ง toast เอง
    catch (_) { ok = false; }
    const wait = reduce ? 0 : Math.max(0, 700 - (Date.now() - started));   // ให้เห็นคลื่นอย่างน้อยครู่หนึ่ง
    await new Promise((r) => setTimeout(r, wait));
    el.className = ok ? 'is-done' : 'is-failed';
    label(ok ? 'อัปเดตแล้ว' : 'อัปเดตไม่สำเร็จ');
    water(ok ? 1 : 0.25);
    if (ok) buzz(12);
    await new Promise((r) => setTimeout(r, reduce ? 300 : 650));
    busy = false;
    reset();
  });
  window.addEventListener('touchcancel', () => { if (!busy) reset(); });
})();
