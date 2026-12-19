import {$, esc} from '../core/utils.js';
import {requireAuth, getSession} from '../core/auth.js';
import {mountSidebar} from '../components/sidebar.js';
import {getSupplementGuide, refreshSupplementRecommendations} from '../services/supplement.service.js';

requireAuth();
mountSidebar('supplements', {user: {name: getSession()?.name || 'Alex Morgan'}});
let leaving = false;
window.addEventListener('pagehide', event => {
  leaving = true;
  $('#supplement-confirmation')?.reset();
  if (event?.persisted) $('#sup').hidden = true;
});
window.addEventListener('pageshow', event => {
  if (event.persisted) location.reload();
});

const QUESTIONS = [
  ['protein', 'Protein Powder', 'Have you identified a protein gap that meals aren’t meeting?',
    'Any relevant food allergy, ingredient concern, or kidney concern?'],
  ['creatine', 'Creatine', 'Do you regularly do resistance training or repeated high-intensity efforts?',
    'Any kidney concern or advice to avoid creatine?'],
  ['electrolytes', 'Electrolytes', 'Do you have prolonged, hot, or very sweaty sessions where replacing sweat losses is a concern?',
    'Any heart, kidney, blood pressure, sodium, or fluid restriction concern?'],
];
const LEVELS = {beginner: 'Beginner', some: 'Some experience', experienced: 'Experienced'};
const SAVED_REASONS = new Set(['confirmed_need', 'no_confirmed_need', 'need_unconfirmed', 'consult_professional']);

function card(item, {compact = false} = {}) {
  return `
    <article class="${compact ? 'sup-summary' : 'card sup-card'}">
      <div>
        <span class="sup-tag" data-status="${esc(item.status)}">${esc(item.tag)}</span>
        <h3 class="sup-card__name">${esc(item.name)}</h3>
        <p class="sup-card__text">${esc(compact ? item.guidance : item.why)}</p>
        ${compact ? '' : `<h4 class="sup-label sup-label--safe">Safety first</h4><p class="sup-card__text">${esc(item.safety)}</p>`}
      </div>
      <a class="btn sup-card__btn" href="supplement-detail.html?id=${encodeURIComponent(item.id)}"
         aria-label="Read full guide: ${esc(item.name)}">Read full guide</a>
    </article>`;
}

function choice(name, label) {
  return `<label class="sup-choice" for="${name}">${esc(label)}
    <select class="input" id="${name}" name="${name}">
      <option value="">Not answered</option>
      <option value="yes">Yes</option>
      <option value="no">No</option>
      <option value="unsure">Not sure</option>
    </select>
  </label>`;
}

function screeningPanel(guide) {
  if (!guide.eligible) return '';
  return `
    <section class="card sup-screen" aria-label="Personalize your guidance">
      <div class="sup-saved" id="sup-saved" hidden>
        <span class="sup-saved__icon" aria-hidden="true">✓</span>
        <div class="sup-saved__copy">
          <strong>Your guidance is saved.</strong>
          <p>Screening answers are not retained for your privacy.</p>
        </div>
        <button class="btn sup-secondary" type="button" id="sup-update"
          aria-controls="supplement-confirmation" aria-expanded="false">Update My Guidance</button>
      </div>
      <form id="supplement-confirmation" autocomplete="off">
        <div>
          <div class="sup-form-heading">
            <h2 class="sup-screen__title" id="screen-title" tabindex="-1">Personalize your guidance</h2>
            <span class="pill">Supplements are optional</span>
          </div>
          <p class="sup-screen__intro">Your goal changes the order of the guides; your experience changes the level of detail.
            Only your answers affect conditional guidance. This check does not establish medical suitability.</p>
        </div>
        <p class="sup-privacy">Kratos saves the guidance results only. Screening answers are not retained for your privacy.
          The questions start blank each time you open them.</p>
        <fieldset class="sup-fields" id="sup-fields" aria-label="Screening questions">
          ${choice('general-safety', 'Are you pregnant, breastfeeding, taking medication, or managing a medical condition?')}
          <div class="sup-questions">
            ${QUESTIONS.map(([key, name, need, safety]) => `<fieldset class="sup-question">
              <legend>${name}</legend>
              ${choice(`${key}-need`, need)}
              ${choice(`${key}-safety`, safety)}
            </fieldset>`).join('')}
          </div>
        </fieldset>
        <p class="sup-save-error" id="sup-error" role="alert"></p>
        <div class="sup-screen__actions">
          <button class="btn btn--primary" type="submit" id="sup-submit">Save guidance</button>
          <button class="btn sup-secondary" type="button" id="sup-cancel" hidden>Cancel</button>
        </div>
      </form>
      <p id="sup-feedback" role="status"></p>
    </section>`;
}

function goalBadges(guide) {
  const level = LEVELS[guide.experience];
  return `<span class="sup-goal__badge">Your goal: ${esc(guide.goal)}</span>
    ${level ? `<span class="pill">${level}</span>` : ''}`;
}

function educationalCards(guide) {
  return guide.items.filter(item => item.status === 'educational_only').map(item => card(item)).join('');
}

function render(guide) {
  const personal = guide.items.filter(item => item.status !== 'educational_only');
  // The list response uses the same reason for missing rows and saved incomplete checks.
  let saved = guide.eligible && personal.some(item => SAVED_REASONS.has(item.reason));
  $('#sup').innerHTML = `
    <div class="sup-goal" id="sup-goal">${goalBadges(guide)}</div>
    <p class="sup-banner">${esc(guide.banner)}</p>
    ${screeningPanel(guide)}
    ${personal.length ? `<section class="card sup-screen" aria-labelledby="guidance-title">
      <div class="sup-guidance-heading">
        <h2 class="sup-screen__title" id="guidance-title" tabindex="-1">Your supplement guidance</h2>
        <span class="sup-reconfirm-badge" id="sup-reconfirm-badge" hidden>Needs reconfirmation</span>
      </div>
      <p class="sup-reconfirm" id="sup-reconfirm" role="status"></p>
      <div id="sup-results" class="sup-summaries"></div>
      <p class="sup-guidance-note" id="sup-guidance-note" hidden>Update your guidance when your dietary needs, training demands, or health circumstances change.</p>
      <p class="sup-guidance-note">A completed check does not establish medical suitability.</p>
    </section>` : ''}
    <section class="sup-explore" aria-labelledby="explore-title">
      <h2 id="explore-title">Explore supplements</h2>
      <p>These guides are educational only and don’t recommend taking a supplement.</p>
      <div class="sup-grid" id="sup-education">${educationalCards(guide)}</div>
    </section>
    <section class="card sup-check" aria-labelledby="check-title">
      <h2 class="sup-check__title" id="check-title">Before adding anything new</h2>
      <ol class="sup-check__list">${guide.checklist.map((text, index) => `
        <li><span class="sup-num" aria-hidden="true">${index + 1}</span><span>${esc(text)}</span></li>
      `).join('')}</ol>
    </section>`;
  $('#sup').setAttribute('aria-busy', 'false');
  if (personal.length) showResults();
  if (!guide.eligible) return;

  const form = $('#supplement-confirmation');
  const fields = $('#sup-fields');
  const button = $('#sup-submit');
  const update = $('#sup-update');
  const cancel = $('#sup-cancel');
  const feedback = $('#sup-feedback');
  const errorMessage = $('#sup-error');
  let needsLatest = false;
  setFormOpen(!saved);

  function showResults() {
    $('#sup-results').innerHTML = guide.items
      .filter(item => item.status !== 'educational_only')
      .map(item => card(item, {compact: true})).join('');
    $('#sup-guidance-note').hidden = !saved;
  }

  function setFormOpen(open, moveFocus = false) {
    form.reset();
    form.hidden = !open;
    $('#sup-saved').hidden = !saved;
    cancel.hidden = !saved;
    update.setAttribute('aria-expanded', String(open));
    update.textContent = open ? 'Close questions' : 'Update My Guidance';
    $('#screen-title').textContent = saved ? 'Update your guidance' : 'Personalize your guidance';
    button.textContent = 'Save guidance';
    errorMessage.textContent = '';
    feedback.textContent = '';
    if (moveFocus) (open ? $('#screen-title') : update).focus();
  }

  update.addEventListener('click', () => setFormOpen(form.hidden, true));
  cancel.addEventListener('click', () => setFormOpen(false, true));

  async function loadLatestAssessment() {
    feedback.textContent = 'Loading your latest assessment…';
    try {
      const latest = await getSupplementGuide();
      if (leaving) return;
      if (!latest.eligible) {
        form.reset();
        render(latest);
        $('#guidance-title')?.focus();
        return;
      }
      guide = latest;
      needsLatest = false;
      $('#sup-goal').innerHTML = goalBadges(guide);
      $('#sup-education').innerHTML = educationalCards(guide);
      button.textContent = 'Reconfirm guidance';
    } catch {
      if (leaving) return;
      errorMessage.textContent = 'We couldn’t load your latest assessment. Your answers are still here. Try again.';
      button.textContent = 'Load latest assessment';
    } finally {
      feedback.textContent = '';
    }
  }

  form.addEventListener('submit', async event => {
    event.preventDefault();
    if (leaving || button.disabled || form.hidden) return;
    button.disabled = true;
    update.disabled = true;
    cancel.disabled = true;
    errorMessage.textContent = '';
    try {
      if (needsLatest) {
        await loadLatestAssessment();
        return;
      }
      const data = new FormData(form);
      fields.disabled = true;
      const answers = suffix => Object.fromEntries(QUESTIONS.map(([key]) => [key, data.get(`${key}-${suffix}`) || null]));
      feedback.textContent = 'Saving guidance…';
      const refreshed = await refreshSupplementRecommendations({
        expectedRevision: guide.assessmentRevision, needs: answers('need'),
        safety: {general: data.get('general-safety') || null, ...answers('safety')},
      });
      if (leaving) return;
      guide = refreshed;
      saved = true;
      $('#sup-reconfirm-badge').hidden = true;
      $('#sup-reconfirm').textContent = '';
      showResults();
      update.disabled = false;
      setFormOpen(false, true);
      feedback.textContent = 'Guidance saved. Screening answers cleared.';
    } catch (error) {
      if (leaving) return;
      feedback.textContent = '';
      if (error.code !== 'STALE_ASSESSMENT') {
        errorMessage.textContent = 'We couldn’t confirm the save. Your answers are still here so you can try again.';
        return;
      }
      saved = false;
      needsLatest = true;
      $('#sup-saved').hidden = true;
      cancel.hidden = true;
      $('#screen-title').textContent = 'Reconfirm your guidance';
      $('#sup-results').innerHTML = '';
      $('#sup-guidance-note').hidden = true;
      $('#sup-reconfirm-badge').hidden = false;
      $('#sup-reconfirm').textContent = 'Your fitness assessment changed. Review your answers and reconfirm to see current guidance.';
      $('#screen-title').focus();
      await loadLatestAssessment();
    } finally {
      button.disabled = false;
      fields.disabled = false;
      update.disabled = false;
      cancel.disabled = false;
    }
  });
}

try {
  render(await getSupplementGuide());
} catch (error) {
  const needsAssessment = error.code === 'ASSESSMENT_REQUIRED';
  $('#sup').setAttribute('aria-busy', 'false');
  $('#sup').innerHTML = `
    <section class="card sup-error" role="alert">
      <h2 class="sup-error__title">${needsAssessment ? 'Save your assessment first' : 'We couldn’t load the supplement guide'}</h2>
      <p class="muted">${needsAssessment ? 'Your saved goal helps order the guide.' : 'Check your connection and try again.'}</p>
      ${needsAssessment ? '<a class="btn btn--primary" href="../onboarding/assessment.html">Open assessment</a>'
        : '<button class="btn btn--primary" type="button" id="retry">Try again</button>'}
    </section>`;
  $('#retry')?.addEventListener('click', () => location.reload());
}
