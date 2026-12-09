// Nutrition plan (05). UI only: data comes from services/nutrition.service.js (mock for now).
import {$, esc} from '../core/utils.js';
import {requireAuth, getSession} from '../core/auth.js';
import {mountSidebar} from '../components/sidebar.js';
import {openPdfModal} from '../components/pdf-modal.js';
import {getNutritionPlan} from '../services/nutrition.service.js';
import {downloadPlanPdf} from '../services/plan.service.js';
import {USE_MOCK} from '../core/config.js';
import {generateNutritionPlan} from '../services/nutrition.service.js';

requireAuth(); // TODO: backend: also enforce this on the server

mountSidebar('nutrition', {user: {name: getSession()?.name || 'Alex Morgan'}});

const kcal = (n) => `${Number(n).toLocaleString('en-US', {
  maximumFractionDigits: 0
})} kcal`;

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
        <div class="macro__top"><span>${esc(m.label)}</span><span>${Math.round(Number(m.grams))} g · ${kcal(m.kcal)} · ${Number(m.percent)}%</span></div>
        <div class="progress" role="img" aria-label="${esc(m.label)} is ${Number(m.percent)}% of your daily calories"><div class="progress__bar" style="width:${Math.min(100, Math.max(0, Number(m.percent)))}%"></div></div>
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
  if (USE_MOCK) renderMeals(p);
  $('#nutri').setAttribute('aria-busy', 'false');
}

function renderError(error) {
  $('#nutri').setAttribute('aria-busy', 'false');
  const blocked = error?.status === 422;
  const changed = error?.status === 409;
  $('#nutri').innerHTML = `
    <section class="card nutri-error" role="alert">
      <h2 class="card__title">${blocked ? 'Personalized targets are unavailable' : changed ? 'Assessment changed' : 'We couldn’t load your nutrition plan'}</h2>
      <p class="muted">${blocked ? 'For minors or unsupported results, consult a qualified dietitian instead of using automated targets.' : changed ? 'Please review your saved assessment and try again.' : 'Check your connection and try again.'}</p>
      <button class="btn btn--primary" type="button" id="retry">Try again</button>
    </section>`;
  $('#retry').addEventListener('click', () => location.reload());
}

// ---- Download PDF (06e dialog, 06f preparing state) ----
if (USE_MOCK) {
  $('#pdf-btn').hidden = false;
  $('#card-meals').hidden = false;
  $('#pdf-btn').addEventListener('click', (e) => {
    openPdfModal({trigger: e.currentTarget, workoutSummary: plan?.pdf?.workoutSummary ?? '', download: downloadPlanPdf});
  });
} else {
  $('#pdf-btn').remove();
  $('#card-meals').remove();
}


// ---- start ----
try {
  const result = await getNutritionPlan();
  plan = result.plan;

  if (plan && result.status === 'active') {
    render(plan);
  } else if (plan && result.statuss === 'draft') {
    $('#nutri').setAttribute('aria-busy', 'false');
    $('#nutri').innerHTML = `
      <section class="card nutri-empty">
        <h2 class="card__title">Nutrition plan awaiting workout</h2>
        <p class="muted">
          Your nutrition targets are saved as a draft.
          Complete workout generation to activate both plans.
        </p>
        <a class="btn btn--primary" href="workout-plan.html">
          Continue to workout plan
        </a>
      </section>`;
  } else {
    $('#nutri').setAttribute('aria-busy', 'false');
    $('#nutri').innerHTML = `
      <section class="card nutri-empty">
        <div class="nutri-empty__icon" aria-hidden="true">
          <svg viewBox="0 0 24 24" fill="none"
               stroke="currentColor" stroke-width="1.8"
               stroke-linecap="round" stroke-linejoin="round">
            <path d="M3 2v7a4 4 0 0 0 8 0V2M7 2v20"/>
            <path d="M21 2c-4 3-5 7-5 12h5M21 2v20"/>
          </svg>
        </div>

        <h2 class="card__title">Build your nutrition plan</h2>
        <p class="muted">
          Discover your personalized calorie and macronutrient
          targets based on your fitness assessment.
        </p>

        <div class="nutri-empty__actions">
          <a class="btn btn--ghost"
             href="../onboarding/assessment.html">
            View assessment
          </a>
          <button class="btn btn--primary"
                  type="button" id="generate">
            Generate targets
          </button>
        </div>

        <p class="muted" id="generation-status"
           role="status" hidden></p>
      </section>`;

    $('#generate').addEventListener('click', async () => {
      const button = $('#generate');
      const status = $('#generation-status');

      button.disabled = true;
      button.textContent = 'Generating...';
      status.hidden = false;
      status.textContent = 'Preparing your personalized nutrition targets...';

      $('#nutri').setAttribute('aria-busy', 'true');

      try {
        await generateNutritionPlan();
        location.reload();
      } catch (error) {
        renderError(error);
      }
    });
  }
} catch (error) {
  renderError(error);
}
