import {clearSession} from '../core/auth.js';

const USER=[['dashboard','Dashboard','dashboard.html'],['nutrition','Nutrition plan','nutrition-plan.html'],['workout','Workout plan','workout-plan.html'],['schedule','Workout schedule','workout-schedule.html'],['supplements','Supplement guide','supplement-guide.html']];
const ADMIN=[['overview','Overview','overview.html'],['users','Users','users.html'],['exercises','Exercises','exercises.html'],['nutrition-info','Nutrition info','nutrition-info.html'],['supplements','Supplements','supplements.html'],['reports','Reported posts','reported-posts.html']];
// items shown in the workspace list while setting up (locked) and after setup is complete (links)
const WORKSPACE=[...USER.map(([,t,h])=>[t,h]),['Community','community.html'],['Profile settings','profile-settings.html']];
const LOCK='<svg class="nav-item__lock" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="4" y="11" width="16" height="10" rx="2.5"/><path d="M8 11V8a4 4 0 0 1 8 0v3"/></svg>';
const link=(a,[k,t,h],base)=>`<a class="nav-item ${a===k?'is-active':''}" href="${base}${h}">${t}</a>`;
const brand='<div class="brand"><img src="../../assets/images/kratos-k-logo.png" alt="" height="26"><span class="brand__text"><b>KRATOS</b><small>ATHLETA</small></span></div>';
const esc=s=>String(s??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));

/**
 * mountSidebar(active, options)
 *  admin  - show the admin menu
 *  locked - setup mode: workspace items are visible but cannot be opened (no links, not focusable)
 *  setup  - 'complete': same setup layout, but "Setup complete" and the workspace items are real links
 *  base   - prefix for the links, e.g. '../app/' when mounted from pages/onboarding/
 *  total  - (setup modes) number of assessment steps, shown next to "Fitness assessment"
 *  user   - (setup modes) {name} shown under the logo
 */
export function mountSidebar(active,{admin=false,locked=false,setup=null,base='',total=0,user={}}={}){
  const el=document.getElementById('sidebar');
  if(locked||setup==='complete'){
    const done=setup==='complete';
    el.innerHTML=`${brand}
    <div class="side-user"><p class="side-user__name">${esc(user?.name||'Your account')}</p><p class="side-user__sub">Account setup</p></div>
    <p class="eyebrow sidebar__label sidebar__label--first">Get started</p>
    <a class="nav-item is-active" href="#" aria-current="page" data-assessment-link><span class="nav-item__label">Fitness assessment</span><span class="nav-item__meta" data-side-step>${total?`1/${total}`:''}</span></a>
    <div class="side-callout"><p class="side-callout__title">${done?'Setup complete':'Finish setup to unlock'}</p><p class="side-callout__text">${done?'Your dashboard and plans are now unlocked.':'Complete every answer and review your details first.'}</p></div>
    <p class="eyebrow sidebar__label" id="ws-label">${done?'Your workspace':'Your workspace · Locked'}</p>
    <ul class="nav-list" aria-labelledby="ws-label">${WORKSPACE.map(([t,h])=>done
      ?`<li><a class="nav-item" href="${base}${h}">${t}</a></li>`
      :`<li><span class="nav-item is-locked" aria-disabled="true" title="Finish the assessment to unlock">${t}${LOCK}</span></li>`).join('')}</ul>
    <div class="sidebar__bottom"><a class="nav-item" href="../auth/login.html" data-logout>Log out</a></div>`;
    // the assessment item just stays on the current screen
    el.querySelector('[data-assessment-link]').addEventListener('click',e=>e.preventDefault());
  } else {
    el.innerHTML=`${brand}
  <nav>${(admin?ADMIN:USER).map(i=>link(active,i,base)).join('')}
  ${admin?'':`<p class="eyebrow">Connect</p><a class="nav-item ${active==='community'?'is-active':''}" href="${base}community.html">Community</a>`}</nav>
  <div class="sidebar__bottom">${admin?'':`<a class="nav-item ${active==='profile'?'is-active':''}" href="${base}profile-settings.html">Profile settings</a>`}<a class="nav-item" href="../auth/login.html" data-logout>Log out</a></div>`;
  }
  el.querySelector('[data-logout]')?.addEventListener('click',()=>clearSession());
}