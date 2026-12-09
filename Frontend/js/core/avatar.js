// Shared avatar helper: a round picture with an initials fallback. Used by Profile settings and Community.
// Use: avatarHtml({name: 'Alex Morgan', src: url | null, className: 'cm-ava', max: 1}). The class sets the size and colours (see css/components/avatar.css).
import {esc} from './utils.js';

/** 'Alex Morgan' -> 'AM'. `max` 1 gives only the first letter. Empty names give '?'. */
export function initialsOf(name, max = 2) {
  const words = String(name ?? '').trim().split(/\s+/).filter(Boolean);
  if (!words.length) return '?';
  const first = words[0][0];
  const last = max > 1 && words.length > 1 ? words[words.length - 1][0] : '';
  return (first + last).toUpperCase();
}

/** The avatar as a decorative element (put the person's name in text next to it). */
export function avatarHtml({name, src = null, className = '', max = 2} = {}) {
  const ini = initialsOf(name, max);
  const inner = src ? `<img src="${esc(src)}" alt="" loading="lazy" decoding="async">` : esc(ini);
  return `<span class="ava ${esc(className)}" data-initials="${esc(ini)}" aria-hidden="true">${inner}</span>`;
}

// A picture that fails to load (deleted file, bad link) falls back to the initials instead of a broken-image icon.
document.addEventListener('error', (e) => {
  const img = e.target;
  if (!(img instanceof HTMLImageElement)) return;
  const box = img.closest('.ava');
  if (box) box.textContent = box.dataset.initials || '?';
}, true);