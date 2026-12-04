export function openModal(tplId){
  const t=document.getElementById(tplId); const root=document.getElementById('modal-root');
  root.innerHTML=`<div class="modal-backdrop"><div class="modal">${t.innerHTML}</div></div>`;
  root.querySelector('.modal-backdrop').addEventListener('click',e=>{if(e.target.classList.contains('modal-backdrop'))closeModal()});
  return root.querySelector('.modal');
}
export const closeModal=()=>{document.getElementById('modal-root').innerHTML=''};
