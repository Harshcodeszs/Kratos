// Supplement detail (08b), linked by catalog ID from the guide.
import {$, esc} from '../core/utils.js';
import {requireAuth, getSession} from '../core/auth.js';
import {mountSidebar} from '../components/sidebar.js';
import {getSupplement} from '../services/supplement.service.js';

requireAuth(); // TODO: backend: also enforce this on the server

mountSidebar('supplements', {user: {name: getSession()?.name || 'Alex Morgan'}});

const BACK = 'supplement-guide.html';
const id = new URLSearchParams(location.search).get('id');

const bullets = (list) => `<ul class="sup-bullets">${list.map((t) => `<li>${esc(t)}</li>`).join('')}</ul>`;
const section = (title, body) => `<section class="sup-sec"><h2 class="sup-label">${esc(title)}</h2>${body}</section>`;

function render(s) {
  document.title = `${s.name} · Kratos`;
  $('#sup').innerHTML = `
    <header class="page-header sup-head">
      <div><h1>${esc(s.name)}</h1><span class="sup-tag" data-status="${esc(s.status)}">${esc(s.tag)}</span></div>
      <a class="sup-back" href="${BACK}">← Back to supplement guide</a>
    </header>
    <div class="sup-detail">
      <article class="card sup-doc" aria-label="${esc(s.name)} guide">
        ${s.guidance ? `<p class="sup-p">${esc(s.guidance)}</p>` : ''}
        ${section('What it is', `<p class="sup-p">${s.whatItIs.map(esc).join('<br>')}</p>`)}
        ${section('Why people use it', bullets(s.why))}
        ${s.how?.some(Boolean) ? section('Typical context', bullets(s.how)) : ''}
        <section class="sup-sec sup-sec--safe"><h2 class="sup-label sup-label--safe">Safety first</h2>${bullets(s.safety)}</section>
        ${s.source?.url?.startsWith('https://') ? section('Reference',
          `<a class="sup-source" href="${esc(s.source.url)}" rel="noreferrer">${esc(s.source.title)}</a>
          ${s.evidenceNote ? `<p class="sup-p">${esc(s.evidenceNote)}</p>` : ''}`) : ''}
        <p class="sup-doc__foot">${esc(s.disclaimer)}</p>
      </article>
      <div class="sup-aside">
        <section class="card sup-ask" aria-labelledby="ask-title">
          <h2 class="sup-aside__title" id="ask-title">Ask a clinician first if</h2>
          <ul class="sup-ask__list">${s.clinician.map((t) => `<li>${esc(t)}</li>`).join('')}</ul>
          <p class="sup-ask__fine">Not sure? Ask before you start.</p>
        </section>
        <section class="card sup-opt" aria-labelledby="opt-title">
          <h2 class="sup-aside__title" id="opt-title">Optional only</h2>
          <p class="sup-opt__text">${s.optionalNote.map(esc).join('<br>')}</p>
          <span class="sup-goal__badge sup-goal__badge--sm">For your goal: ${esc(s.goal)}</span>
        </section>
        <a class="btn sup-backbtn" href="${BACK}">Back to supplement guide</a>
      </div>
    </div>`;
  $('#sup').setAttribute('aria-busy', 'false');
}

function renderError(notFound) {
  $('#sup').setAttribute('aria-busy', 'false');
  $('#sup').innerHTML = `
    <section class="card sup-error" role="alert">
      <h1 class="sup-error__title">${notFound ? 'We couldn’t find that guide' : 'We couldn’t load this guide'}</h1>
      <p class="muted">${notFound ? 'It may have been removed. Go back to the full list.' : 'Check your connection and try again.'}</p>
      <div class="sup-error__row">${notFound ? '' : '<button class="btn btn--primary" type="button" id="retry">Try again</button>'}<a class="btn ${notFound ? 'btn--primary' : ''}" href="${BACK}">Back to supplement guide</a></div>
    </section>`;
  $('#retry')?.addEventListener('click', () => location.reload());
}

if (!id) {
  renderError(true);
} else {
  try {
    render(await getSupplement({id}));
  } catch (err) {
    renderError(err?.status === 404 || err?.message === 'NOT_FOUND');
  }
}
