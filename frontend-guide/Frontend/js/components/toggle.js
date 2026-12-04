// Makes every .toggle inside `root` a working switch: flips .is-on and aria-checked, then calls onChange(button, isOn).
// Works with no arguments too (initToggles() wires every toggle on the page).
export function initToggles(root = document, onChange) {
  root.querySelectorAll('.toggle').forEach((t) => {
    if (t.dataset.bound) return; // never wire the same switch twice
    t.dataset.bound = '1';
    t.addEventListener('click', () => {
      const on = !t.classList.contains('is-on');
      t.classList.toggle('is-on', on);
      t.setAttribute('aria-checked', String(on));
      onChange?.(t, on);
    });
  });
}