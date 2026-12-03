/* ============================================================================
   ดึงลงเพื่อรีเฟรช (มือถือ / แท็บเล็ต / แอปที่ติดตั้งบนหน้าจอหลัก)
   - ทำงานเฉพาะจอสัมผัส เมื่อหน้าเลื่อนอยู่บนสุด และไม่มีหน้าต่าง/เมนูเปิดอยู่
   - ดึงเกินระยะแล้วปล่อย → โหลดข้อมูลใหม่จากเซิร์ฟเวอร์ (loadAppData) ไม่ต้องโหลดหน้าเว็บใหม่/ไม่ต้องเข้าสู่ระบบใหม่
   - ปิดการรีเฟรชของเบราว์เซอร์เอง (overscroll-behavior ใน style.css) เพื่อไม่ให้ซ้อนกัน
   ========================================================================== */
(function () {
  if (!('ontouchstart' in window) && !(navigator.maxTouchPoints > 0)) return;
  const TRIGGER = 72, MAX = 110;
  let startY = 0, startX = 0, pull = 0, tracking = false, busy = false;
  const el = document.createElement('div');
  el.id = 'ptr';
  el.setAttribute('aria-hidden', 'true');
  el.innerHTML = '<span class="ptr-ball"><i class="fa-solid fa-arrow-down"></i></span>';
  document.addEventListener('DOMContentLoaded', () => document.body.appendChild(el));
  document.documentElement.classList.add('has-ptr');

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
  const paint = () => {
    const y = Math.min(pull, MAX);
    el.style.transform = `translate(-50%, ${y - 56}px)`;
    el.style.opacity = String(Math.min(1, y / TRIGGER));
    el.classList.toggle('is-ready', pull >= TRIGGER);
    el.querySelector('i').style.transform = `rotate(${pull >= TRIGGER ? 180 : 0}deg)`;
  };
  const reset = () => { pull = 0; tracking = false; el.classList.remove('is-dragging'); el.style.transform = ''; el.style.opacity = ''; el.classList.remove('is-ready'); };

  window.addEventListener('touchstart', (e) => {
    if (e.touches.length !== 1 || blocked()) return;
    startY = e.touches[0].clientY; startX = e.touches[0].clientX; pull = 0; tracking = true;
  }, { passive: true });
  window.addEventListener('touchmove', (e) => {
    if (!tracking) return;
    const dy = e.touches[0].clientY - startY, dx = e.touches[0].clientX - startX;
    if (dy <= 0 || Math.abs(dx) > Math.abs(dy) || (window.scrollY || 0) > 0) { if (pull) reset(); else tracking = false; return; }
    pull = dy * 0.5;                                  // แรงต้านให้รู้สึกเหมือนแอป
    el.classList.add('is-dragging');
    paint();
  }, { passive: true });
  window.addEventListener('touchend', async () => {
    if (!tracking) return;
    const go = pull >= TRIGGER;
    tracking = false;
    el.classList.remove('is-dragging');
    if (!go) { reset(); return; }
    busy = true;
    el.classList.add('is-loading');
    el.style.transform = 'translate(-50%, 16px)'; el.style.opacity = '1';
    el.querySelector('i').className = 'fa-solid fa-rotate';
    if (navigator.vibrate) try { navigator.vibrate(10); } catch (_) { /* ไม่รองรับ */ }
    try { await (typeof refreshDataNow === 'function' ? refreshDataNow() : loadAppData({ manual: true })); }
    catch (_) { /* loadAppData แจ้งข้อผิดพลาดเอง */ }
    finally {
      busy = false;
      el.classList.remove('is-loading');
      el.querySelector('i').className = 'fa-solid fa-arrow-down';
      reset();
    }
  });
  window.addEventListener('touchcancel', reset);
})();
