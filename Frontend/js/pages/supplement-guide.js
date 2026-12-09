// Supplement guide (08). UI only: data comes from services/supplement.service.js (mock for now).
import {$, esc} from '../core/utils.js';
import {requireAuth, getSession} from '../core/auth.js';
import {mountSidebar} from '../components/sidebar.js';
import {
  getSupplementGuide,
  refreshSupplementRecommendations,
} from '../services/supplement.service.js';

requireAuth(); // TODO: backend: also enforce this on the server

mountSidebar('supplements', {user: {name: getSession()?.name || 'Alex Morgan'}});

function card(s, i) {
  return `
    <article class="card sup-card" aria-labelledby="sup-${i}">
      <span class="sup-tag">${esc(s.tag)}</span>
      <h2 class="sup-card__name" id="sup-${i}">${esc(s.name)}</h2>
      <h3 class="sup-label">Why people use it</h3>
      <p class="sup-card__text">${esc(s.why)}</p>
      <h3 class="sup-label sup-label--safe">Safety first</h3>
      <p class="sup-card__text">${esc(s.safety)}</p>
      <a class="btn sup-card__btn" href="supplement-detail.html?id=${encodeURIComponent(s.id)}" aria-label="Read full guide: ${esc(s.name)}">Read full guide</a>
    </article>`;
}


function eligibilityForm(g) {
  if (!g.eligible) return '';

  return `
    <section class="card sup-check">
      <h2>Personalize your guidance</h2>
      <p class="muted">
        Confirm only what applies to you.
        Supplements are optional.
      </p>

      <form id="supplement-confirmation">
        <p>
          <label>
            <input type="checkbox" id="protein-gap">
            I have identified a protein gap in my diet.
          </label>
        </p>

        <p>
          <label>
            <input type="checkbox" id="creatine-relevant">
            I regularly perform strength or repeated
            high-intensity training.
          </label>
        </p>

        <button class="btn btn--primary" type="submit">
          Refresh Recommendations
        </button>

        <p id="sup-feedback" role="status"></p>
      </form>
    </section>`;
}

function render(g) {
  $('#sup').innerHTML = `
   <p class="sup-goal">
  <span class="sup-goal__badge">Your goal: ${esc(g.goal)}</span>
</p>

${eligibilityForm(g)}

<div class="sup-grid">${g.items.map(card).join('')}</div>
    <section class="card sup-check" aria-labelledby="check-title">
      <h2 class="sup-check__title" id="check-title">Before adding anything new</h2>
      <ol class="sup-check__list">${g.checklist.map((t, i) => `
        <li><span class="sup-num" aria-hidden="true">${i + 1}</span><span>${esc(t)}</span></li>`).join('')}
      </ol>
    </section>`;
  $('#sup').setAttribute('aria-busy', 'false');

  $('#supplement-confirmation')?.addEventListener(
    'submit',
    async (event) => {
      event.preventDefault();

      const button = event.currentTarget.querySelector('button');
      const feedback = $('#sup-feedback');

      button.disabled = true;
      feedback.textContent = 'Updating guidance...';

      try {
        const updated = await refreshSupplementRecommendations({
          proteinGapVerified: $('#protein-gap').checked,
          creatineRelevantVerified: $('#creatine-relevant').checked,
        });

        render(updated);

        const status = $('#sup-feedback');
        if (status) status.textContent = 'Guidance updated.';
      } catch (error) {
        feedback.textContent = error.message || 'Unable to update guidance.';
      } finally {
        button.disabled = false;
      }
    }
  );
}

function renderError() {
  $('#sup').setAttribute('aria-busy', 'false');
  $('#sup').innerHTML = `
    <section class="card sup-error" role="alert">
      <h2 class="sup-error__title">We couldn’t load the supplement guide</h2>
      <p class="muted">Check your connection and try again.</p>
      <button class="btn btn--primary" type="button" id="retry">Try again</button>
    </section>`;
  $('#retry').addEventListener('click', () => location.reload());
}

try {
  render(await getSupplementGuide());
} catch {
  renderError();
}