export function toast(msg,ms=3500){
  const r=document.getElementById('toast-root'); r.innerHTML=`<div class="toast">✓ ${msg}</div>`; setTimeout(()=>r.innerHTML='',ms);
}
