// Nutrition plan (05). UI only: data comes from services/nutrition.service.js (mock for now).
import {$, esc} from '../core/utils.js';
import {requireAuth, getSession} from '../core/auth.js';
import {mountSidebar} from '../components/sidebar.js';
import {openPdfModal} from '../components/pdf-modal.js';
import {getNutritionPlan} from '../services/nutrition.service.js';
import {downloadPlanPdf} from '../services/plan.service.js';

requireAuth(); // TODO: backend: also enforce this on the server

mountSidebar('nutrition', {user: {name: getSession()?.name || 'Alex Morgan'}});

const kcal = (n) => `${Number(n).toLocaleString('en-US')} kcal`;
// The bars are drawn on a 0-60% scale (so a macro with 54% of the calories nearly fills its bar and the three are easy to compare).
const BAR_SCALE = 60;

let plan = null;

function stat(id, label, value, note, extra = '') {
  return `
    <section class="card stat ${extra}" aria-labelledby="${id}">
      <h2 class="stat__label" id="${id}">${esc(label)}</h2>
      <p class="stat__value">${kcal(value)}</p>
      <p class="stat__note">${esc(note)}</p>
    </section>`;
}

function renderStats(p) {
  $('#nutri-stats').innerHTML =
    stat('stat-bmr', 'BMR', p.bmr, 'Energy needed at rest') +
    stat('stat-tdee', 'TDEE', p.tdee, 'Estimated daily energy use') +
    stat('stat-target', 'Daily target', p.calories, p.targetNote, 'card--red stat--target');
}

function renderBalance(p) {
  $('#card-balance').innerHTML = `
    <h2 class="card__title" id="balance-title">Your daily balance</h2>
    <p class="muted card__sub">${kcal(p.calories)} split across three macros.</p>
    <div class="macros">${p.macros.map((m) => `
      <div class="macro macro--${esc(m.key)}">
        <div class="macro__top"><span>${esc(m.label)}</span><span>${Number(m.grams)} g · ${kcal(m.kcal)} · ${Number(m.percent)}%</span></div>
        <div class="progress" role="img" aria-label="${esc(m.label)} is ${Number(m.percent)}% of your daily calories"><div class="progress__bar" style="width:${Math.min(100, (Number(m.percent) / BAR_SCALE) * 100).toFixed(1)}%"></div></div>
      </div>`).join('')}
    </div>`;
}

function renderMean(p) {
  const g = p.guidance;
  $('#card-mean').innerHTML = `
    <h2 class="card__title" id="mean-title">What these numbers mean</h2>
    <div class="mean__copy">
      <p>${esc(g.lead)}</p>
      <p>${esc(g.body)}</p>
      <p>${esc(g.note)}</p>
    </div>
    <p class="mean__disclaimer">${esc(p.disclaimer)}</p>`;
}

function renderMeals(p) {
  $('#card-meals').innerHTML = `
    <div class="meals__head"><h2 class="card__title" id="meals-title">An easy day of eating</h2><span class="muted meals__note">${esc(p.mealsNote)}</span></div>
    <ul class="meals__list">${p.meals.map((m) => `
      <li class="meal"><strong class="meal__name">${esc(m.name)}</strong><span class="meal__desc">${esc(m.desc)}</span><span class="meal__kcal">${kcal(m.kcal)}</span></li>`).join('')}
    </ul>`;
}

function render(p) {
  const pill = $('#goal-pill');
  pill.textContent = `${p.goal.label} · ${p.goal.level}`;
  pill.hidden = false;
  renderStats(p);
  renderBalance(p);
  renderMean(p);
  renderMeals(p);
  $('#nutri').setAttribute('aria-busy', 'false');
}

function renderError() {
  $('#nutri').setAttribute('aria-busy', 'false');
  $('#nutri').innerHTML = `
    <section class="card nutri-error" role="alert">
      <h2 class="card__title">We couldn’t load your nutrition plan</h2>
      <p class="muted">Check your connection and try again.</p>
      <button class="btn btn--primary" type="button" id="retry">Try again</button>
    </section>`;
  $('#retry').addEventListener('click', () => location.reload());
}

// ---- Download PDF (06e dialog, 06f preparing state) ----
$('#pdf-btn').addEventListener('click', (e) => {
  openPdfModal({trigger: e.currentTarget, workoutSummary: plan?.pdf?.workoutSummary ?? '', download: downloadPlanPdf});
});

// ---- start ----
try {
  plan = await getNutritionPlan();
  render(plan);
} catch {
  renderError();
}