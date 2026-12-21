// Presentation only. Body/actions are trusted page-owned markup, never API content.
const CONTENT = {
  workout: {
    title: 'Build your workout routine', pending: 'Generating your routine',
    text: 'Personalized exercises based on your goal, experience, equipment and available time.',
    loading: 'Matching exercises to your equipment and restrictions.',
    icon: 'm6.5 6.5 11 11 M21 21l-1-1 M3 3l1 1 M18 22l4-4 M2 6l4-4 M3 10l7-7 M14 21l7-7',
    rows: [
      ['Personalized workout routine', 'Built from your assessment', 'M9 11l3 3L22 4 M21 12v7a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h11', 'lines'],
      ['Exercises, sets, reps and rest', 'Every move planned in order', 'M10 2h4 M12 14l3-3 M12 22a8 8 0 1 0 0-16 8 8 0 0 0 0 16z', 'moves'],
      ['Training split', 'Matched to your fitness goal', 'M8 2v4 M16 2v4 M3 10h18 M5 4h14a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2z', 'split'],
      ['Tailored to you', 'Fits your equipment and experience', 'M4 21v-7 M4 10V3 M12 21v-9 M12 8V3 M20 21v-5 M20 12V3 M1 14h6 M9 8h6 M17 16h6', 'fit'],
    ],
  },
  nutrition: {
    title: 'Build your nutrition plan', pending: 'Generating your targets',
    text: 'Get calorie and macro targets based on your fitness assessment.',
    loading: 'Using your saved fitness assessment.',
    icon: 'M3 2v7c0 1.1.9 2 2 2h4a2 2 0 0 0 2-2V2 M7 2v20 M21 15V2a5 5 0 0 0-5 5v6c0 1.1.9 2 2 2h3z M21 15v7',
    rows: [
      ['Daily calorie target', 'How much to eat each day', 'M8.5 14.5A2.5 2.5 0 0 0 11 12c0-1.38-.5-2-1-3-1.07-2.14-.22-4.05 2-6 .5 2.5 2 4.9 4 6.5 2 1.6 3 3.5 3 5.5a7 7 0 1 1-14 0c0-1.15.43-2.29 1-3a2.5 2.5 0 0 0 2.5 2.5z', 'cal'],
      ['Protein, carbs and fats', 'Your daily macro split', 'M21.21 15.89A10 10 0 1 1 8 2.83 M22 12A10 10 0 0 0 12 2v10z', 'macro'],
      ['Personalized guidance', 'Simple tips for your goal', 'M15 14c.2-1 .7-1.7 1.5-2.5 1-.9 1.5-2.2 1.5-3.5A6 6 0 0 0 6 8c0 1 .2 2.2 1.5 3.5.7.7 1.3 1.5 1.5 2.5 M9 18h6 M10 22h4', 'lines'],
    ],
  },
  schedule: {
    rows: [
      ['Personalized weekly workout schedule', 'Built from your workout plan', 'M8 2v4 M16 2v4 M3 10h18 M5 4h14a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2z', 'lines'],
      ['Training and rest days', 'Balanced across your week', 'M12 3a9 9 0 1 0 9 9 7 7 0 0 1-9-9z', 'lines'],
      ['Flexible workout availability', 'Choose available training days and session length', 'M12 22a10 10 0 1 0 0-20 10 10 0 0 0 0 20z M12 6v6l4 2', 'lines'],
      ['Workout shortening and rescheduling', 'Adjust a session when your day changes', 'M17 2l4 4-4 4 M3 11V9a3 3 0 0 1 3-3h15 M7 22l-4-4 4-4 M21 13v2a3 3 0 0 1-3 3H3', 'lines'],
    ],
  },
};
const icon = path => `<svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="${path}"/></svg>`;
const disclaimer = 'Estimates only. Consult a qualified professional for medical or dietary needs.';

function preview(kind) {
  return CONTENT[kind].rows.map(([title, hint, path, type]) => {
    const labels = {moves: ['Exercises', 'Sets', 'Reps', 'Rest'], fit: ['Equipment', 'Experience'],
      macro: ['Protein', 'Carbs', 'Fats']}[type];
    const sample = labels
      ? `<div class="plan-build__chips">${labels.map((label, i) => `<span class="plan-build__chip">${type === 'macro' ? `<i class="plan-build__dot plan-build__dot--${i}" aria-hidden="true"></i>` : ''}${label}</span>`).join('')}</div>`
      : `<div class="plan-build__placeholders" aria-hidden="true"><span class="plan-build__skeleton ${type === 'lines' ? '' : 'plan-build__skeleton--short'}"></span>${type === 'lines' ? '<span class="plan-build__skeleton plan-build__skeleton--second"></span>' : ''}</div>`;
    return `<div class="plan-build__feature">
      <span class="plan-build__feature-icon">${icon(path)}</span>
      <div class="plan-build__feature-copy"><h4>${title}</h4><p>${hint}</p>${sample}</div>
    </div>`;
  }).join('');
}

export function planGeneration({kind, body = '', actions, statusId}) {
  const content = CONTENT[kind];
  return `<section class="card plan-build plan-build--${kind}" data-kind="${kind}" data-state="idle" aria-label="${content.title}">
    <div class="plan-build__content">
      <span class="plan-build__icon">${icon(content.icon)}</span>
      <div class="plan-build__heading"><h2 class="plan-build__title">${content.title}</h2><p class="plan-build__description">${content.text}</p></div>
      <div class="plan-build__feedback">
        <div class="plan-build__rail" role="progressbar" aria-label="${content.pending}" hidden><span></span></div>
        <p id="${statusId}" role="status" aria-live="polite"></p>
      </div>
      ${body ? `<div class="plan-build__body">${body}</div>` : ''}
      ${kind === 'workout' ? '<p class="plan-build__note">If we cannot create a suitable routine with your equipment and restrictions, we will not save one.</p>' : ''}
      <div class="plan-build__actions">${actions}</div>
    </div>
    <aside class="plan-build__preview" aria-label="What you will get">
      <h3>What you will get</h3>${preview(kind)}
      ${kind === 'nutrition' ? `<p class="plan-build__note">${disclaimer}</p>` : ''}
    </aside>
  </section>`;
}

export function setGenerationState(root, {busy, message}) {
  const content = CONTENT[root.dataset.kind];
  root.dataset.state = busy ? 'loading' : 'idle';
  root.querySelector('.plan-build__title').textContent = busy ? content.pending : content.title;
  root.querySelector('.plan-build__description').textContent = busy ? content.loading : content.text;
  root.querySelector('[role="progressbar"]').hidden = !busy;
  root.querySelector('[role="status"]').textContent = message;
}

// Saved prerequisites are not generation progress, and never mean a schedule is active.
export function scheduleSetup(data = null) {
  const checking = data === null;
  const states = [data?.nutrition ?? 'unverifiable', data?.workout ?? 'unverifiable'];
  const saved = state => ['draft', 'active'].includes(state);
  const count = states.filter(saved).length;
  const verified = !checking && !states.includes('unverifiable');
  const missingAssessment = data?.hasAssessment === false;
  let title = 'Your schedule is not active yet';
  let text = 'Complete both your nutrition plan and your workout plan to activate your schedule.';
  if (checking) {
    title = 'Checking your saved plans';
    text = 'Verifying your current assessment and saved plans.';
  } else if (missingAssessment) {
    title = 'Save your assessment first';
    text = 'Your nutrition and workout plans need a saved fitness assessment.';
  } else if (!verified) {
    title = 'Couldn’t verify your saved plans';
    text = data?.stale ? 'Your assessment changed. Check again to load its current plan states.'
      : 'Some plan states are unavailable. Check again before continuing.';
  } else if (count === 2) {
    title = 'Plans saved — activation pending';
    text = 'Both plans are saved. The schedule is still unavailable until their paired activation is confirmed.';
  } else if (count === 1) {
    title = 'One more plan to go';
    text = `Your ${saved(states[0]) ? 'nutrition' : 'workout'} plan is saved. Complete your ${saved(states[0]) ? 'workout' : 'nutrition'} plan to continue.`;
  }
  const labels = {missing: 'Not saved yet', draft: 'Saved — awaiting paired activation',
    active: 'Saved and active', unverifiable: 'Couldn’t verify'};
  const firstMissing = states.findIndex(state => !saved(state));
  const items = ['Nutrition', 'Workout'].map((name, i) => {
    const done = saved(states[i]), primary = i === firstMissing && !missingAssessment;
    return `<li class="plan-prereq" data-plan="${name.toLowerCase()}" data-plan-state="${checking ? 'checking' : states[i]}" data-saved="${done}">
      <span class="plan-prereq__dot">${icon(done ? 'M20 6 9 17l-5-5' : 'M12 8v5 M12 16h.01')}</span>
      <div class="plan-prereq__copy"><h4>${name} plan</h4><p>${checking ? 'Checking…' : labels[states[i]]}</p></div>
      <a class="btn ${primary ? 'btn--primary' : ''}" href="${name.toLowerCase()}-plan.html">${name} plan</a>
    </li>`;
  }).join('');
  return `<section class="card plan-build plan-build--schedule" data-state="${checking ? 'checking' : 'idle'}" aria-label="Schedule status">
    <div class="plan-build__content">
      <span class="plan-build__icon">${icon(CONTENT.workout.rows[2][2])}</span>
      <div class="plan-build__heading"><h2 class="plan-build__title" id="sch-setup-title" tabindex="-1">${title}</h2><p class="plan-build__description">${text}</p></div>
      <div class="plan-prerequisites">
        <div class="plan-prerequisites__heading"><h3 id="sch-prereq-title">Before your schedule can start</h3>
          <span id="sch-prereq-status" role="status" aria-live="polite">${checking ? 'Checking saved plans…' : verified ? `${count} of 2 plans saved` : 'Verification incomplete'}</span></div>
        ${verified ? `<div class="plan-prerequisites__rail" role="progressbar" aria-label="Plans saved" aria-valuemin="0" aria-valuemax="2" aria-valuenow="${count}"><span style="width:${count * 50}%"></span></div>` : ''}
        <ul aria-labelledby="sch-prereq-title">${items}</ul>
      </div>
      <p class="plan-build__note">Your schedule stays unavailable until both plans are saved and activated together.</p>
      <div class="plan-build__actions">${missingAssessment ? '<a class="btn btn--primary" href="../onboarding/assessment.html">Go to assessment</a>' : ''}
        <button class="btn" id="sch-check" type="button" ${checking ? 'disabled aria-busy="true"' : ''}>${checking ? 'Checking…' : 'Check again'}</button>
      </div>
    </div>
    <aside class="plan-build__preview" aria-label="What you will get"><h3>What you will get</h3>${preview('schedule')}</aside>
  </section>`;
}

// API values in saved summaries are always escaped; no page-owned HTML is accepted here.
const draftText = value => String(value ?? '').replace(/[&<>"']/g,
  character => ({'&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'}[character]));
const savedPlan = entry => ['draft', 'active'].includes(entry?.state) && entry.plan;
const draftNumber = value => Number(value).toLocaleString('en-US', {maximumFractionDigits: 1});

function draftSummary(kind, entry) {
  if (!savedPlan(entry)) return '';
  const plan = entry.plan;
  const badge = entry.state === 'draft' ? 'Saved draft' : 'Active';
  let summary;
  if (kind === 'nutrition') {
    summary = `<p class="plan-draft__calories"><strong>${draftNumber(plan.calories)}</strong><span>kcal/day</span></p>
      <div class="plan-draft__macros">${plan.macros.map((macro, i) => `
        <div class="plan-draft__macro" data-macro="${i}">
          <div><span>${draftText(macro.label)}</span><strong>${draftNumber(macro.grams)} g · ${draftNumber(macro.percent)}%</strong></div>
          <div class="plan-draft__macro-track" role="img" aria-label="${draftText(macro.label)}: ${draftNumber(macro.percent)}% of saved calorie targets">
            <span style="width:${Math.max(0, Math.min(100, Number(macro.percent)))}%"></span>
          </div>
        </div>`).join('')}</div>`;
  } else {
    const minutes = plan.days.map(day => day.minutes);
    const hasDuration = minutes.every(value => Number.isFinite(value) && value > 0);
    const low = Math.min(...minutes), high = Math.max(...minutes);
    const duration = low === high ? `${draftNumber(low)} min` : `${draftNumber(low)}–${draftNumber(high)} min`;
    summary = `<div class="plan-draft__split"><span>Training split</span><ul>${plan.days.map(day =>
      `<li class="plan-build__chip">${draftText([day.tab, day.title].filter(Boolean).join(' · '))}</li>`).join('')}</ul></div>
      <dl class="plan-draft__facts"><div><dt>Workout days</dt><dd>${plan.days.length} ${plan.days.length === 1 ? 'day' : 'days'}</dd></div>
        ${hasDuration ? `<div><dt>Planned session length</dt><dd>${duration}</dd></div>` : ''}</dl>`;
  }
  return `<section class="plan-draft__summary" aria-label="${kind === 'nutrition' ? 'Saved nutrition targets' : 'Saved workout routine'}">
    <div class="plan-draft__summary-heading"><h4>${kind === 'nutrition' ? 'Nutrition targets' : 'Workout routine'}</h4>
      <span class="plan-draft__badge" data-status="${entry.state}">${badge}</span></div>${summary}</section>`;
}

export function savedPlanDraft({kind, context = null}) {
  const checking = context === null;
  const current = context?.[kind];
  const otherKind = kind === 'nutrition' ? 'workout' : 'nutrition';
  const other = context?.[otherKind];
  const verifiedCurrent = savedPlan(current);
  const bothSaved = savedPlan(context?.nutrition) && savedPlan(context?.workout);
  const ownDraft = current?.state === 'draft' && verifiedCurrent;
  const stale = context?.stale;
  const name = kind === 'nutrition' ? 'Nutrition' : 'Workout';
  let title = `${name} plan saved as a draft`;
  let text = `Your ${kind === 'nutrition' ? 'nutrition targets are' : 'workout routine is'} saved. Complete your ${otherKind} plan to activate both plans together.`;
  if (checking) {
    title = 'Checking saved plans';
    text = 'Verifying your saved assessment revision and both plan states.';
  } else if (stale) {
    title = 'Your assessment changed or could not be verified';
    text = 'Check again to load the current assessment and saved plans. Previous summaries are hidden.';
  } else if (!verifiedCurrent) {
    title = `Couldn’t verify your saved ${kind} plan`;
    text = 'Check again or review your assessment. We will not show unverified plan information.';
  } else if (bothSaved) {
    title = context.nutrition.state === 'draft' && context.workout.state === 'draft'
      ? 'Both plans saved. Activation pending.' : 'Plans saved. Activation pending.';
    text = 'Both plans are saved. This draft is not active yet; their paired activation must be confirmed by the existing plan workflow.';
  } else if (other?.state === 'unverifiable') {
    text = `Your ${kind} plan is saved, but we couldn’t verify your ${otherKind} plan. Check it before continuing.`;
  }
  const states = {nutrition: context?.nutrition, workout: context?.workout};
  const labels = {missing: 'Still required', draft: 'Saved as draft', active: 'Saved and active', unverifiable: 'Couldn’t verify'};
  const checkPath = 'M20 6 9 17l-5-5';
  const warningPath = 'M12 8v5 M12 16h.01';
  return `<section class="card plan-build plan-build--draft" data-kind="${kind}" data-state="${checking ? 'checking' : 'idle'}" aria-label="Plan status">
    <div class="plan-build__content">
      <div class="plan-draft__status">
        <span class="plan-build__icon ${ownDraft ? 'plan-draft__saved-icon' : ''}">${icon(ownDraft ? checkPath : CONTENT[kind].icon)}</span>
        ${ownDraft ? `<span class="plan-draft__badge" data-status="saved">${icon(checkPath)}${bothSaved ? 'Plans saved' : 'Draft saved'}</span><span class="plan-draft__badge" data-status="draft">Not active yet</span>` : ''}
      </div>
      <div class="plan-build__heading"><h2 class="plan-build__title" id="plan-draft-title" tabindex="-1">${title}</h2><p class="plan-build__description">${text}</p></div>
      ${checking ? '<div class="plan-build__rail" role="progressbar" aria-label="Checking saved plans"><span></span></div>' : `
        <div class="plan-prerequisites plan-draft__prerequisites"><h3 id="plan-draft-prereq">Before your plans can activate</h3>
          <ul aria-labelledby="plan-draft-prereq">${Object.entries(states).map(([key, entry]) => {
            const state = entry?.state ?? 'unverifiable';
            return `<li class="plan-prereq" data-plan-state="${state}">
              <span class="plan-prereq__dot">${icon(savedPlan(entry) ? checkPath : warningPath)}</span>
              <div class="plan-prereq__copy"><h4>${key === 'nutrition' ? 'Nutrition' : 'Workout'} plan</h4><p>${labels[state]}</p></div>
            </li>`;
          }).join('')}</ul>
        </div>
        <p class="plan-build__note">Your nutrition and workout plans activate together. Saving a draft does not confirm activation.</p>
        ${ownDraft && bothSaved ? `<div class="plan-draft__pending">${icon('M12 22a10 10 0 1 0 0-20 10 10 0 0 0 0 20z M12 6v6l4 2')}<div><h3>Activation pending</h3><p>This draft remains inactive until paired activation is confirmed. Checking here will not activate your plans.</p></div></div>` : ''}
        <div class="plan-build__actions">
          ${ownDraft && other?.state === 'missing' ? `<a class="btn btn--primary" href="${otherKind}-plan.html">Continue to ${otherKind} plan</a>`
            : ownDraft && other?.state === 'unverifiable' ? `<a class="btn btn--primary" href="${otherKind}-plan.html">Check ${otherKind} plan</a>` : ''}
          ${bothSaved ? '<a class="btn" href="nutrition-plan.html">Review nutrition plan</a><a class="btn" href="workout-plan.html">Review workout plan</a>' : ''}
          ${!verifiedCurrent ? '<a class="btn" href="../onboarding/assessment.html">Review assessment</a>' : ''}
          <button class="btn" type="button" id="plan-draft-check">Check again</button>
        </div>`}
      <p class="plan-draft__feedback" role="status" aria-live="polite">${checking ? 'Checking saved plans…' : stale ? 'Assessment verification incomplete.' : 'Saved plan check complete.'}</p>
    </div>
    ${!checking && (savedPlan(states.nutrition) || savedPlan(states.workout)) ? `<aside class="plan-build__preview plan-draft__preview" aria-label="Verified saved plans">
      <h3>${bothSaved ? 'Your saved plans' : 'Your saved plan'}</h3>${draftSummary('nutrition', states.nutrition)}${draftSummary('workout', states.workout)}
    </aside>` : ''}
  </section>`;
}
