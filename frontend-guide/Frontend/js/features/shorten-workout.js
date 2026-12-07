// Shared feature: the "Short on time?" flow (pick minutes -> adjusting -> hand the result back).
// Used by the workout plan, the workout schedule and the workout session pages. Times offered: 30 / 45 / 60 min (only those shorter than the day).
//
//   openShortenDialog({trigger, day: {id, title, minutes, lead}, onShortened})
//     day.id          the workout plan day id (e.g. 'pull'); the AI shortens that session
//     day.lead        the muscle named in "Keeping your back exercises first."
//     note            optional small print under the times (default: "Only this day changes. The rest of your week stays the same.")
//     onShortened(r)  async. Gets the shortened workout (see requestShorterWorkout). Save it here. If it throws, the dialog shows "try again".
import {esc} from '../core/utils.js';
import {openDialog} from '../components/dialog.js';
import {requestShorterWorkout} from '../services/workout.service.js';

const STEPS = [['reading', 'Reading'], ['choosing', 'Choosing what matters most'], ['adjusting', 'Adjusting sets and rests']];

function workingHtml(title, sub, steps) {
  return `
    <div class="dlg-ring" aria-hidden="true"><svg viewBox="0 0 84 84" width="84" height="84"><circle class="dlg-ring__track" cx="42" cy="42" r="34"/><circle class="dlg-ring__arc" cx="42" cy="42" r="34"/></svg></div>
    <h2 class="dlg__title" id="dlg-title">${esc(title)}</h2>
    <p class="dlg__sub">${esc(sub)}</p>
    <ul class="dlg-steps" role="status" aria-live="polite">${steps.map(([key, label]) => `<li data-step="${key}" data-state="waiting">${esc(label)}</li>`).join('')}</ul>`;
}

const DEFAULT_NOTE = 'Only this day changes. The rest of your week stays the same.';

export const realShorteningChoices = (limit) => [30, 45, 60].filter((minutes) => minutes < limit);

export function realShorteningSummary(preview) {
  if (preview.outcome === 'already_fits') {
    return `<p>This workout already fits: about ${Number(preview.originalEstimatedMinutes)} minutes.</p>`;
  }
  if (preview.outcome === 'cannot_safely_fit') {
    return '<p>This workout cannot safely fit that time while keeping its target muscles.</p>';
  }
  return `<p>About ${Number(preview.originalEstimatedMinutes)} → about ${Number(preview.estimatedMinutes)} minutes</p>
    <p>Keep your warm-up and cool-down. Only this dated workout changes.</p>
    <ul>${preview.proposed.map((row) => `<li>${esc(row.name ?? row.exercise_id)}:
      ${Number(row.sets)} sets × ${esc(row.repetitions)}, ${Number(row.rest_seconds)} sec rest</li>`).join('')}</ul>
    ${preview.skipped.length ? `<p>Skipped: ${preview.skipped.map(esc).join(', ')}</p>` : ''}`;
}

export function realRestoreSummary(preview) {
  return `<p>About ${Number(preview.currentEstimatedMinutes)} → about ${Number(preview.originalEstimatedMinutes)} minutes.</p>
    <p>${Number(preview.proposed.length)} original exercises. The shortened version stays in history.</p>
    <ul>${preview.proposed.map((row) => `<li>${esc(row.name)}: ${Number(row.sets)} sets × ${esc(row.repetitions)}, ${Number(row.rest_seconds)} sec rest</li>`).join('')}</ul>`;
}

export function openShortenDialog({trigger, day, onShortened, note = DEFAULT_NOTE}) {
  const dlg = openDialog({trigger});
  const options = [30, 45, 60].filter((m) => m < day.minutes);
  const initial = options.includes(30) ? 30 : options[options.length - 1];

  if (!options.length) { // already 30 minutes or less: nothing shorter to offer
    dlg.set(`
      <h2 class="dlg__title" id="dlg-title">Already a short one</h2>
      <p class="dlg__sub">${esc(day.title)} is only ${Number(day.minutes)} minutes, so there’s nothing shorter to offer.</p>
      <div class="dlg__actions"><button class="btn btn--primary" type="button" data-close>Got it</button></div>`);
    return dlg;
  }

  dlg.set(`
    <h2 class="dlg__title" id="dlg-title">Short on time?</h2>
    <p class="dlg__sub">How much time do you have for ${esc(day.title)}?<br>We’ll adjust it and keep what matters most.</p>
    <div class="dlg-times" role="radiogroup" aria-labelledby="dlg-title">${options.map((m) => `
      <label class="dlg-time"><input type="radio" name="mins" value="${m}" ${m === initial ? 'checked' : ''}><span>${m} min</span></label>`).join('')}
    </div>
    <p class="dlg__fine">Original workout: ${Number(day.minutes)} minutes</p>
    <p class="dlg__fine">${esc(note)}</p>
    <div class="dlg__actions"><button class="btn" type="button" data-close>Cancel</button><button class="btn btn--primary" type="button" id="adjust-go">Adjust my workout</button></div>`);

  dlg.el.querySelector('#adjust-go').addEventListener('click', async () => {
    const minutes = Number(dlg.el.querySelector('input[name="mins"]:checked').value);
    dlg.lock(true);
    dlg.set(workingHtml('Adjusting your workout', `Keeping your ${day.lead} exercises first.`,
      STEPS.map(([k, label]) => [k, k === 'reading' ? `Reading your ${day.title}` : label])), {focus: 'self'});
    const mark = (stage, state) => { const li = dlg.el.querySelector(`[data-step="${stage}"]`); if (li) li.dataset.state = state; };
    try {
      const result = await requestShorterWorkout({dayId: day.id, minutes}, {onStage: mark});
      await onShortened(result);
      dlg.lock(false);
      dlg.close();
    } catch {
      dlg.lock(false);
      dlg.set(`
        <h2 class="dlg__title" id="dlg-title">We couldn’t adjust your workout</h2>
        <p class="dlg__sub" role="alert">Your week hasn’t changed. Try again in a moment.</p>
        <div class="dlg__actions"><button class="btn" type="button" data-close>Close</button><button class="btn btn--primary" type="button" id="adjust-retry">Try again</button></div>`);
      dlg.el.querySelector('#adjust-retry').addEventListener('click', () => { dlg.close(); openShortenDialog({trigger, day, onShortened, note}); });
    }
  });
  return dlg;
}
