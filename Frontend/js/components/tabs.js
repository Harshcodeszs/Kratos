export function initTabs(root,onChange){
  root.querySelectorAll('.tab').forEach(b=>b.addEventListener('click',()=>{root.querySelectorAll('.tab').forEach(x=>x.classList.remove('is-active'));b.classList.add('is-active');onChange&&onChange(b.dataset.tab)}));
}
