// Nutrition plan (05). Read saved targets through services/nutrition.service.js.
import {$, esc} from '../core/utils.js';
import {setRequestBusy} from '../components/loading.js';
import {planGeneration, setGenerationState, savedPlanDraft} from '../components/plan-generation.js';
import {requireAuth, getSession} from '../core/auth.js';
import {mountSidebar} from '../components/sidebar.js';
import {openPdfModal} from '../components/pdf-modal.js';
import {getNutritionPlan, generateNutritionPlan} from '../services/nutrition.service.js';
import {downloadPlanPdf} from '../services/plan.service.js';
import {USE_MOCK} from '../core/config.js';
import {getSavedPlanPair} from '../services/plan-draft.service.js';

requireAuth(); // TODO: backend: also enforce this on the server

mountSidebar('nutrition', {user: {name: getSession()?.name || 'Alex Morgan'}});

const whole = (n) => Number(n).toLocaleString('en-US', {
  maximumFractionDigits: 0
});
const kcal = (n) => `${whole(n)} kcal`;
const BALANCES = ['Deficit', 'Maintenance', 'Surplus'];
const MACRO_GUIDE = {
  protein: {purpose: 'Helps repair and build muscle.', foods: 'Eggs, chicken, fish, tofu, or beans.'},
  carbs: {purpose: 'Provide energy for exercise and everyday activity.', foods: 'Rice, oats, bread, potatoes, or fruit.'},
  fats: {purpose: 'Provide energy and help your body absorb certain vitamins.', foods: 'Nuts, olive oil, avocado, or fish.'},
};

let plan = null;
let activeForExport = false;

function statValue(value) {
  return `<p class="stat__value">${whole(value)} <span class="stat__unit">kcal/day</span></p>`;
}

function stat(id, label, term, value, note) {
  return `
    <section class="card stat" aria-labelledby="${id}">
      <h2 class="stat__label" id="${id}">${esc(label)}</h2>
      <p class="stat__term">${esc(term)}</p>
      ${statValue(value)}
      <p class="stat__note">${esc(note)}</p>
    </section>`;
}

function renderStats(p) {
  const {balance, difference} = p.targetGuide;
  const magnitude = Math.abs(difference);
  const amount = magnitude < 1 ? 'Less than 1' : whole(magnitude);
  const comparison = difference === 0
    ? '0 kcal/day difference — matches your estimated daily energy use.'
    : `${amount} kcal/day ${difference < 0 ? 'below' : 'above'} your estimated daily energy use.`;
  $('#nutri-stats').innerHTML =
    stat('stat-bmr', 'Resting energy', 'BMR · Basal metabolic rate', p.bmr, 'The estimated energy your body uses at rest to keep basic functions going.') +
    stat('stat-tdee', 'Daily energy use', 'TDEE · Total daily energy expenditure', p.tdee, 'The estimated energy your body uses in a day, including movement and exercise.') +
    `<section class="card card--red stat stat--target" aria-labelledby="stat-target">
      <div class="stat__heading">
        <h2 class="stat__label" id="stat-target">Your daily calorie target</h2>
        <span class="stat__balance">${esc(balance)}</span>
      </div>
      ${statValue(p.calories)}
      <ul class="stat__scale" role="list" aria-label="Calorie balance">
        ${BALANCES.map(label => `<li${label === balance ? ' aria-current="true"' : ''}>${label}</li>`).join('')}
      </ul>
      <p class="stat__note">${esc(comparison)}</p>
    </section>`;
}

function renderBalance(p) {
  $('#card-balance').innerHTML = `
    <h2 class="card__title" id="balance-title">Your daily nutrition targets</h2>
    <p class="card__sub">Your ${kcal(p.calories)} target is split across three nutrients called macros.</p>
    <div class="macros">${p.macros.map((m) => `
      <div class="macro macro--${esc(m.key)}">
        <div class="macro__top"><span>${esc(m.label)}</span><span>${Math.round(Number(m.grams))} g · ${kcal(m.kcal)} · ${Number(m.percent)}%</span></div>
        <div class="progress" role="img" aria-label="${esc(m.label)} is ${Number(m.percent)}% of your daily calories"><div class="progress__bar" style="width:${Math.min(100, Math.max(0, Number(m.percent)))}%"></div></div>
        <p class="macro__purpose">${esc(MACRO_GUIDE[m.key].purpose)}</p>
        <p class="macro__examples"><strong>Food examples:</strong> ${esc(MACRO_GUIDE[m.key].foods)}</p>
      </div>`).join('')}
    </div>`;
}

function renderMean(p) {
  const g = p.guidance;
  $('#card-mean').innerHTML = `
    <h2 class="card__title" id="mean-title">What these numbers mean</h2>
    <div class="mean__copy">
      <div><h3>Calorie target</h3><p>A suggested amount of energy to get from food and drinks each day.</p></div>
      <div><h3>Resting energy vs. daily energy use</h3><p>Resting energy covers basic body functions. Daily energy use also includes movement and exercise.</p></div>
      <div><h3>For ${esc(p.goal.label.toLowerCase())}</h3><p>${esc(p.targetGuide.goalExplanation)}</p></div>
    </div>
    ${g.lead || g.body || g.note ? `
      <div class="mean__notes">
        <h3>Plan notes</h3>
        <div class="mean__copy">${[g.lead, g.body, g.note].filter(Boolean).map(text => `<p>${esc(text)}</p>`).join('')}</div>
      </div>` : ''}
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
  activeForExport = true;
  $('#pdf-btn').hidden = false;
  $('#pdf-btn').disabled = false;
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
  activeForExport = false;
  $('#pdf-btn').hidden = true;
  $('#pdf-btn').disabled = true;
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
$('#pdf-btn').hidden = true;
$('#pdf-btn').disabled = true;
$('#pdf-btn').addEventListener('click', e => {
  if (!activeForExport || !plan) return;
  openPdfModal({trigger: e.currentTarget, workoutSummary: plan?.pdf?.workoutSummary ?? '',
    origin: 'nutrition', verify: USE_MOCK ? undefined : getSavedPlanPair, download: downloadPlanPdf});
});
if (USE_MOCK) {
  $('#card-meals').hidden = false;
} else {
  $('#card-meals').remove();
}


// Keep the original active layout available when a manual draft check confirms activation.
const nutritionLayout = $('#nutri').innerHTML;
let checkingSavedNutrition = false;

async function checkSavedNutrition({focus = false} = {}) {
  if (checkingSavedNutrition) return;
  checkingSavedNutrition = true;
  const root = $('#nutri');
  activeForExport = false;
  $('#pdf-btn').hidden = true;
  $('#pdf-btn').disabled = true;
  plan = null;
  $('#goal-pill').hidden = true;
  root.setAttribute('aria-busy', 'true');
  root.innerHTML = savedPlanDraft({kind: 'nutrition'});
  try {
    const context = await getSavedPlanPair();
    if (context.assessment === 'missing' || context.nutrition.state === 'missing') {
      await showNutritionResult({plan: null, status: null});
    } else if (context.nutrition.state === 'active') {
      root.innerHTML = nutritionLayout;
      await showNutritionResult({plan: context.nutrition.plan, status: 'active'});
    } else {
      plan = context.nutrition.plan;
      root.innerHTML = savedPlanDraft({kind: 'nutrition', context});
    }
    if (focus) {
      const target = $('#plan-draft-title') ?? $('.nutri-header h1');
      target.setAttribute('tabindex', '-1');
      target.focus({preventScroll: true});
    }
  } catch (error) {
    renderError(error);
    if (focus) $('#retry').focus({preventScroll: true});
  } finally {
    root.setAttribute('aria-busy', 'false');
    checkingSavedNutrition = false;
  }
}

document.addEventListener('click', event => {
  if (event.target.closest('#plan-draft-check')) void checkSavedNutrition({focus: true});
});

async function showNutritionResult(result) {
  activeForExport = false;
  $('#pdf-btn').hidden = true;
  $('#pdf-btn').disabled = true;
  plan = result.plan;

  if (plan && result.status === 'active') {
    render(plan);
  } else if (plan && result.status === 'draft') {
    await checkSavedNutrition();
  } else {
    $('#nutri').setAttribute('aria-busy', 'false');
    $('#nutri').innerHTML = planGeneration({
      kind: 'nutrition', statusId: 'generation-status',
      actions: `<a class="btn btn--ghost"
             href="../onboarding/assessment.html">
            View assessment
          </a>
          <button class="btn btn--primary"
                  type="button" id="generate">
            Generate targets
          </button>`,
    });

    $('#generate').addEventListener('click', async () => {
      const button = $('#generate');
      const status = $('#generation-status');

      button.disabled = true;
      button.textContent = 'Generating...';
      setRequestBusy(button, true);
      status.hidden = false;
      status.textContent = 'Preparing your personalized nutrition targets...';
      setGenerationState($('#nutri .plan-build'), {busy: true, message: status.textContent});

      $('#nutri').setAttribute('aria-busy', 'true');

      try {
        await generateNutritionPlan();
        location.reload();
      } catch (error) {
        setRequestBusy(button, false);
        renderError(error);
      }
    });
  }
}

// ---- start ----
try {
  await showNutritionResult(await getNutritionPlan());
} catch (error) {
  renderError(error);
}
