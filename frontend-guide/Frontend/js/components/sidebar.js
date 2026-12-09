import {clearSession,getSession} from '../core/auth.js';
import {USE_MOCK} from '../core/config.js';
import {logout} from '../services/auth.service.js';

// [key, label, page, icon]
const USER=[['dashboard','Dashboard','dashboard.html','dashboard'],['nutrition','Nutrition plan','nutrition-plan.html','nutrition'],['workout','Workout plan','workout-plan.html','workout'],['schedule','Workout schedule','workout-schedule.html','schedule'],['supplements','Supplement guide','supplement-guide.html','supplements']];
const COMMUNITY=['community','Community','community.html','community'];
const PROFILE=['profile','Profile settings','profile-settings.html','profile'];
const ADMIN=[['overview','Overview','overview.html'],['users','Users','users.html'],['exercises','Exercises','exercises.html'],['supplements','Supplements','supplements.html'],['reports','Reported posts','reported-posts.html']];
// items shown in the workspace list while setting up (locked) and after setup is complete (links)
const WORKSPACE=[...USER.map(([,t,h])=>[t,h]),['Community','community.html'],['Profile settings','profile-settings.html']];
const LOCK='<svg class="nav-item__lock" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="4" y="11" width="16" height="10" rx="2.5"/><path d="M8 11V8a4 4 0 0 1 8 0v3"/></svg>';
const ICONS={
  dashboard:'<rect x="3" y="3" width="7" height="9" rx="1.5"/><rect x="14" y="3" width="7" height="5" rx="1.5"/><rect x="14" y="12" width="7" height="9" rx="1.5"/><rect x="3" y="16" width="7" height="5" rx="1.5"/>',
  nutrition:'<path d="M12 7.5c-2-2.2-6-1.2-6 3.5 0 4 2.5 9 6 9s6-5 6-9c0-4.7-4-5.7-6-3.5Z"/><path d="M12 7.5c0-2 1-3.5 3-4.5"/>',
  workout:'<path d="M6.5 6.5v11M17.5 6.5v11M3.5 9v6M20.5 9v6M6.5 12h11"/>',
  schedule:'<rect x="3.5" y="5" width="17" height="15" rx="2.5"/><path d="M3.5 10h17M8 3v4M16 3v4"/>',
  supplements:'<rect x="8" y="3" width="8" height="4" rx="1"/><path d="M7 7h10v12a2 2 0 0 1-2 2H9a2 2 0 0 1-2-2Z"/><path d="M7 12h10"/>',
  community:'<circle cx="9" cy="8" r="3.2"/><path d="M3 20c0-3.3 2.7-6 6-6s6 2.7 6 6"/><path d="M16 5a3 3 0 0 1 0 6M18 14.5c2 .8 3 2.6 3 5.5"/>',
  profile:'<circle cx="12" cy="8" r="3.5"/><path d="M5 20c0-3.9 3.1-7 7-7s7 3.1 7 7"/>',
  logout:'<path d="M9 4H6a2 2 0 0 0-2 2v12a2 2 0 0 0 2 2h3M15 8l4 4-4 4M19 12H9"/>',
  default:'<rect x="4" y="4" width="16" height="16" rx="4"/>',
};
const icon=k=>`<svg class="nav-item__icon" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${ICONS[k]||ICONS.default}</svg>`;
const badge=k=>k==='reports'?'<span class="adm-side-badge" data-report-badge hidden></span>':''; // admin only: filled by refreshReportBadge()
const link=(a,[k,t,h,i],base)=>`<a class="nav-item ${a===k?'is-active':''}" href="${base}${h}"${a===k?' aria-current="page"':''}>${icon(i)}${t}${badge(k)}</a>`;
const brand='<div class="brand"><img src="../../assets/images/kratos-k-logo.png" alt="" height="26"><span class="brand__text"><b>KRATOS</b><small>ATHLETA</small></span></div>';
const esc=s=>String(s??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));

/**
 * mountSidebar(active, options)
 *  admin  - show the admin menu
 *  locked - setup mode: workspace items are visible but cannot be opened (no links, not focusable)
 *  setup  - 'complete': same setup layout, but "Setup complete" and the workspace items are real links
 *  base   - prefix for the links, e.g. '../app/' when mounted from pages/onboarding/
 *  lockPlan - (workspace sidebar) before the assessment is done: the plan pages show a lock and are not links, and a "Finish setup" prompt appears. Dashboard, Community and Profile stay open
 *  assessmentHref - where the prompt's link goes (default: from an app page)
 *  total  - (setup modes) number of assessment steps, shown next to "Fitness assessment"
 *  user   - {name} shown under the logo (setup modes and the workspace sidebar)
 *  admin  - also shows the ADMIN pill, the signed-in name with "Administrator", the "Manage" label and a live open-report count on "Reported posts".
 *           Call refreshReportBadge() after a page changes the number of open reports.
 */
export function mountSidebar(active,{admin=false,locked=false,setup=null,base='',total=0,user={},lockPlan=false,assessmentHref='../onboarding/assessment.html'}={}){
  const el=document.getElementById('sidebar');
  if (!USE_MOCK) {
    el.classList.add('sidebar--app');
    el.innerHTML=`${brand}<div class="side-user"><p class="side-user__name">${esc(user?.name||'Your account')}</p><p class="side-user__sub">Your account</p></div><nav class="side-nav" aria-label="Main"><ul class="nav-list">
      <li><a class="nav-item${active==='profile'?' is-active':''}" href="../app/profile-settings.html"${active==='profile'?' aria-current="page"':''}>Profile settings</a></li>
      <li><a class="nav-item${active==='assessment'?' is-active':''}" href="../onboarding/assessment.html"${active==='assessment'?' aria-current="page"':''}>Fitness assessment</a></li>
      <li><a class="nav-item${active==='nutrition'?' is-active':''}" href="../app/nutrition-plan.html"${active==='nutrition'?' aria-current="page"':''}>Nutrition targets</a></li>
      <li><a class="nav-item${active==='workout'?' is-active':''}" href="../app/workout-plan.html"${active==='workout'?' aria-current="page"':''}>Workout routine</a></li>
      <li><a class="nav-item${active==='schedule'?' is-active':''}" href="../app/workout-schedule.html"${active==='schedule'?' aria-current="page"':''}>Workout schedule</a></li>
    </ul></nav><div class="sidebar__bottom"><a class="nav-item" href="../auth/login.html" data-logout>Log out</a></div>`;
    el.querySelector('[data-logout]').addEventListener('click', async e => {
      e.preventDefault();
      await logout();
      location.href = '../auth/login.html';
    });
    return;
  }
  const setupMode=locked||setup==='complete';
  el.classList.toggle('sidebar--app',!setupMode); // the workspace look (dashboard and other app pages) is scoped to this class
  if(setupMode){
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
    const gated=i=>lockPlan&&USER.includes(i)&&i[0]!=='dashboard';
    const lockedItem=([,t,,ic])=>`<span class="nav-item is-locked" aria-disabled="true" title="Finish the assessment to unlock">${icon(ic)}${t}${LOCK}</span>`;
    const list=items=>`<ul class="nav-list">${items.map(i=>`<li>${gated(i)?lockedItem(i):link(active,i,base)}</li>`).join('')}</ul>`;
    const prompt=lockPlan&&!admin?`<div class="side-callout"><p class="side-callout__title">Finish setup to unlock</p><p class="side-callout__text">Your plan pages open once the assessment is done.</p><a class="side-callout__link" href="${esc(assessmentHref)}">Start assessment →</a></div>`:'';
    el.innerHTML=`${brand}
  ${admin
    ?`<div class="side-user side-user--admin"><span class="adm-side-pill">Admin</span><p class="side-user__name">${esc(user?.name||getSession()?.name||'Gym Bai Admin')}</p><p class="side-user__sub">Administrator</p></div>`
    :`<div class="side-user"><p class="side-user__name">${esc(user?.name||'Your account')}</p><p class="side-user__sub">Your personal workspace</p></div>`}
  <nav class="side-nav" aria-label="Main">${admin
    ?`<p class="eyebrow sidebar__label">Manage</p>${list(ADMIN)}`
    :`<p class="eyebrow sidebar__label">My plan</p>${list(USER)}<p class="eyebrow sidebar__label">Connect</p>${list([COMMUNITY])}${prompt}`}</nav>
  <div class="sidebar__bottom">${admin?'':link(active,PROFILE,base)}<a class="nav-item" href="../auth/login.html" data-logout>${icon('logout')}Log out</a></div>`;
  }
  el.querySelector('[data-logout]')?.addEventListener('click',()=>clearSession());
  if(admin&&!setupMode) refreshReportBadge();
}

/**
 * Admin sidebar: ask for the number of open reports and show it next to "Reported posts" (hidden at 0).
 * Safe to call any time. The service is loaded on demand, so user pages never download admin code. If the count cannot be loaded the badge stays hidden.
 */
export async function refreshReportBadge(){
  const el=document.querySelector('[data-report-badge]');
  if(!el) return;
  try{
    const {getOpenReportCount}=await import('../services/admin.service.js');
    const {open}=await getOpenReportCount(); // TODO: backend: GET /admin/reports/count (see services/admin.service.js)
    el.textContent=open>99?'99+':String(open);
    el.setAttribute('aria-label',`${open} open report${open===1?'':'s'}`);
    el.hidden=open===0;
  }catch{ el.hidden=true; }
}
