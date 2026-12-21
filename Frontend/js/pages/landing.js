// Landing page behaviour: marquee loop, 4-card video carousel, video autoplay safety.

const $ = (s, r = document) => r.querySelector(s);
const $$ = (s, r = document) => [...r.querySelectorAll(s)];

/* ---------- 1. Marquee (PROGRESS · CONSISTENCY · SACRIFICE · HARDWORK) ---------- */
function initMarquee() {
  const track = $('.lp-marquee__track');
  if (!track) return;
  const group = track.firstElementChild;
  const original = group.cloneNode(true);
  // reset (supports resize re-run)
  track.innerHTML = '';
  track.appendChild(original);
  const groupWidth = original.getBoundingClientRect().width;
  if (!groupWidth) return;
  // keep adding copies until the track is wider than screen + one group, so the loop never shows a gap
  let guard = 0;
  while (track.scrollWidth < window.innerWidth + groupWidth * 1.2 && guard++ < 12) {
    track.appendChild(original.cloneNode(true));
  }
  track.style.setProperty('--shift', groupWidth + 'px');
  track.style.setProperty('--dur', (groupWidth / 70).toFixed(2) + 's'); // ~70px per second
}

/* ---------- 2. Coverflow carousel ---------- */
function initCarousel() {
  const root = $('#carousel');
  if (!root) return;
  const cards = $$('.lp-card', root);
  const n = cards.length;
  const POS = ['center', 'right', 'back', 'left']; // d = (i - current + n) % n
  let current = 1; // AI Workout Plans starts in the middle

  const render = () => {
    cards.forEach((card, i) => {
      const d = (i - current + n) % n;
      card.dataset.pos = POS[d];
      card.setAttribute('aria-hidden', d === 0 ? 'false' : 'true');
    });
  };
  const go = (to) => { current = (to + n) % n; render(); };
  const next = () => go(current + 1);
  const prev = () => go(current - 1);
  render();

  // swipe / drag
  let startX = null, startY = null, moved = false;
  root.addEventListener('pointerdown', (e) => {
    startX = e.clientX; startY = e.clientY; moved = false;
    root.setPointerCapture?.(e.pointerId);
  });
  root.addEventListener('pointermove', (e) => {
    if (startX === null) return;
    if (Math.abs(e.clientX - startX) > 8) moved = true;
  });
  const end = (e) => {
    if (startX === null) return;
    const dx = e.clientX - startX;
    const dy = e.clientY - startY;
    startX = null;
    if (Math.abs(dx) > 45 && Math.abs(dx) > Math.abs(dy)) {
      dx < 0 ? next() : prev();          // swipe left -> next card
    } else if (!moved) {
      const card = e.target.closest?.('.lp-card');
      if (card && card.dataset.pos !== 'center') go(cards.indexOf(card)); // tap a side card
    }
  };
  root.addEventListener('pointerup', end);
  root.addEventListener('pointercancel', () => { startX = null; });

  // keyboard
  root.addEventListener('keydown', (e) => {
    if (e.key === 'ArrowRight') { e.preventDefault(); next(); }
    if (e.key === 'ArrowLeft') { e.preventDefault(); prev(); }
  });

  // trackpad horizontal scroll
  let wheelLock = false;
  root.addEventListener('wheel', (e) => {
    if (Math.abs(e.deltaX) < Math.abs(e.deltaY) || Math.abs(e.deltaX) < 20 || wheelLock) return;
    e.preventDefault();
    wheelLock = true;
    e.deltaX > 0 ? next() : prev();
    setTimeout(() => (wheelLock = false), 600);
  }, { passive: false });
}

/* ---------- 3. Keep every video playing ---------- */
function initVideos() {
  const vids = $$('video');
  const motion = window.matchMedia('(prefers-reduced-motion: reduce)');
  const play = () => vids.forEach((v) => {
    if (motion.matches || document.hidden) {
      v.removeAttribute('autoplay');
      v.pause();
      return;
    }
    v.muted = true; v.loop = true; v.play().catch(() => {});
  });
  motion.addEventListener('change', play);
  play();
  // some browsers block autoplay until first interaction
  ['pointerdown', 'keydown', 'scroll', 'touchstart'].forEach((ev) =>
    window.addEventListener(ev, play, { once: true, passive: true })
  );
  document.addEventListener('visibilitychange', play);
}

/* ---------- boot ---------- */
initCarousel();
initVideos();
(document.fonts?.ready || Promise.resolve()).then(initMarquee);
let resizeTimer;
window.addEventListener('resize', () => { clearTimeout(resizeTimer); resizeTimer = setTimeout(initMarquee, 200); });
