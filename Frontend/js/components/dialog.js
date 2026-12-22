// Reusable pop-up window with the basics done right: role="dialog", Esc to close, click outside to close,
// keyboard focus stays inside, focus goes back to the button that opened it.
//
//   const dlg = openDialog({trigger});          trigger = the button that opened it
//   dlg.set(html, {focus})                      show a screen. Give the heading id="dlg-title". focus: 'self' for waiting screens
//   dlg.lock(true)                              while working: Esc and click-outside do nothing
//   dlg.close()
// Put a data-close attribute on any button that should close the window.
export function openDialog({trigger, onClose} = {}) {
  const root = document.getElementById('modal-root');
  root.innerHTML = '<div class="modal-backdrop"><div class="modal dlg" role="dialog" aria-modal="true" tabindex="-1"></div></div>';
  const backdrop = root.firstElementChild;
  const el = backdrop.firstElementChild;
  let locked = false;
  let closed = false;

  const close = () => {
    if (closed) return;
    closed = true;
    onClose?.();
    document.removeEventListener('keydown', onKey);
    root.innerHTML = '';
    trigger?.focus?.();
  };
  const focusables = () => [...el.querySelectorAll('button:not(:disabled), input:not(:disabled), select:not(:disabled), a[href], textarea:not(:disabled)')];
  function onKey(e) {
    if (e.key === 'Escape') { if (!locked) close(); return; }
    if (e.key !== 'Tab') return;
    const f = focusables();
    if (!f.length) { e.preventDefault(); el.focus(); return; }
    const first = f[0], last = f[f.length - 1];
    if (e.shiftKey && (document.activeElement === first || document.activeElement === el)) { e.preventDefault(); last.focus(); }
    else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first.focus(); }
  }
  document.addEventListener('keydown', onKey);
  backdrop.addEventListener('click', (e) => { if (e.target === backdrop && !locked) close(); });

  return {
    el,
    close,
    get closed() { return closed; },
    lock(value = true) { locked = value; },
    set(html, {focus} = {}) {
      if (closed) return;
      el.innerHTML = html;
      el.classList.toggle('dlg--status', focus === 'self');
      if (el.querySelector('#dlg-title')) el.setAttribute('aria-labelledby', 'dlg-title');
      el.querySelectorAll('[data-close]').forEach((b) => b.addEventListener('click', () => { if (!locked) close(); }));
      const target = focus === 'self' ? el : (el.querySelector('input:checked') ?? el.querySelector('input, button'));
      target?.focus();
    },
  };
}
