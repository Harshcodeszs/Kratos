// Supplement guide (08). UI only: data comes from services/supplement.service.js (mock for now).
import {$, esc} from '../core/utils.js';
import {requireAuth, getSession} from '../core/auth.js';
import {mountSidebar} from '../components/sidebar.js';
import {getSupplementGuide} from '../services/supplement.service.js';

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

function render(g) {
  $('#sup').innerHTML = `
    <p class="sup-banner" role="note">${esc(g.banner)}</p>
    <p class="sup-goal"><span class="sup-goal__badge">For your goal: ${esc(g.goal)}</span><span class="muted">Picked from your assessment.</span></p>
    <div class="sup-grid">${g.items.map(card).join('')}</div>
    <section class="card sup-check" aria-labelledby="check-title">
      <h2 class="sup-check__title" id="check-title">Before adding anything new</h2>
      <ol class="sup-check__list">${g.checklist.map((t, i) => `
        <li><span class="sup-num" aria-hidden="true">${i + 1}</span><span>${esc(t)}</span></li>`).join('')}
      </ol>
    </section>`;
  $('#sup').setAttribute('aria-busy', 'false');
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