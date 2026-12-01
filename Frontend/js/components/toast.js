// toast(message, ms = 3500, action)
//   action (optional) - {label, onClick}: adds a button to the toast, e.g. {label: 'Undo', onClick: () => ...}
let timer = null;
export function toast(msg, ms = 3500, action) {
  const root = document.getElementById('toast-root');
  const el = document.createElement('div');
  el.className = 'toast';
  el.setAttribute('role', 'status');
  el.append(document.createTextNode(`✓ ${msg}`)); // plain text, never HTML
  if (action) {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'toast__action';
    btn.textContent = action.label;
    btn.addEventListener('click', () => { clearTimeout(timer); root.replaceChildren(); action.onClick(); });
    el.append(btn);
  }
  root.replaceChildren(el);
  clearTimeout(timer); // a newer toast must not be removed by an older toast's timer
  timer = setTimeout(() => root.replaceChildren(), ms);
}