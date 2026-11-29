export const initToggles=()=>document.querySelectorAll('.toggle').forEach(t=>t.addEventListener('click',()=>t.classList.toggle('is-on')));
