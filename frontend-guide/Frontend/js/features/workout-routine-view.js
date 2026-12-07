import {esc} from '../core/utils.js';

export function routineDurationLabel(day) {
  const count = day.exercises.length;
  const limit = `${Number(day.minutes)}-minute limit · ${count} exercise${count === 1 ? '' : 's'}`;
  return Number.isInteger(day.estimatedMinutes) && day.estimatedMinutes > 0
    ? `About ${day.estimatedMinutes} minutes · ${limit}` : limit;
}

export function hideDeferredWorkoutActions(root) {
  root.getElementById('regen-btn')?.remove();
  root.getElementById('pdf-btn')?.remove();
}

export function renderRoutineExerciseRow(exercise, was) {
  const setsReps = (sets, reps) => `${sets} × ${reps}`;
  const setsChanged = was && (was.sets !== exercise.sets || was.reps !== exercise.reps);
  const restChanged = was && was.restSec !== exercise.restSec;
  return `
    <tr>
      <th scope="row" class="wp-ex"><span class="wp-ex__name">${esc(exercise.name)}</span><span class="wp-ex__cue">${esc(exercise.cue)}</span>
        ${exercise.safetyTips ? `<span class="wp-ex__cue">Safety: ${esc(exercise.safetyTips)}</span>` : ''}</th>
      <td data-label="Sets × reps">${esc(setsReps(exercise.sets, exercise.reps))}${setsChanged ? `<small>was ${esc(setsReps(was.sets, was.reps))}</small>` : ''}</td>
      <td data-label="Rest">${Number(exercise.restSec)} sec${restChanged ? `<small>was ${Number(was.restSec)} sec</small>` : ''}</td>
      <td data-label="Equipment"><span class="pill">${esc(exercise.equipment)}</span></td>
    </tr>`;
}

/** Present a saved dated snapshot without changing the undated routine. */
export function snapshotWorkout(day, record) {
  const occurrence = record?.occurrence;
  if (!record?.shortened || !occurrence?.shortened_from_id
    || occurrence.routine_day_id !== day.id || occurrence.status !== 'planned'
    || !Number.isInteger(occurrence.workout_duration) || occurrence.workout_duration < 1
    || !Array.isArray(record.exercises) || !record.exercises.length) {
    throw Object.assign(new Error('Shortened workout unavailable'),
      {code: 'SHORTENED_OCCURRENCE_STALE'});
  }
  const originals = new Map(day.exercises.map((row) => [row.exerciseId, row]));
  const seen = new Set();
  const exercises = [...record.exercises].sort((a, b) => a.exercise_order - b.exercise_order)
    .map((item) => {
      const original = originals.get(item.exercise_id);
      if (!original || seen.has(item.exercise_id)) {
        throw Object.assign(new Error('Shortened exercise unavailable'),
          {code: 'SHORTENED_EXERCISE_MISMATCH'});
      }
      seen.add(item.exercise_id);
      return {...original, sets: item.sets, reps: item.repetitions,
        restSec: item.rest_seconds,
        was: {sets: original.sets, reps: original.reps, restSec: original.restSec}};
    });
  return {minutes: occurrence.workout_duration, exercises};
}

export function selectedSnapshot(day, choices, scheduleId, response) {
  const match = choices.find((choice) => choice.scheduleId === scheduleId);
  if (!match || response?.occurrence?.schedule_id !== scheduleId
    || response.occurrence.scheduled_date !== match.date) {
    throw Object.assign(new Error('Shortened workout unavailable'),
      {code: 'SHORTENED_OCCURRENCE_STALE'});
  }
  return snapshotWorkout(day, response);
}

export function shortenedTabError(error, stage) {
  if (error?.code === 'SHORTENED_EXERCISE_MISMATCH') {
    return 'We couldn’t match the shortened exercise details to your original plan. Original is still available.';
  }
  if (error?.code === 'SHORTENED_OCCURRENCE_STALE'
    || (stage === 'load' && [404, 409].includes(error?.status))) {
    return 'That dated workout changed or is unavailable. Reload to see the latest schedule.';
  }
  if (stage === 'load') return 'We couldn’t load that shortened workout. Check your connection and try again.';
  return 'We couldn’t display that shortened workout. Original is still available. Try reloading.';
}

export function variantControlsHtml(choices, selectedId, preferredId = selectedId) {
  if (!choices.length) return '';
  const selected = choices.some((item) => item.scheduleId === selectedId);
  const chosenId = choices.some((item) => item.scheduleId === (selectedId ?? preferredId))
    ? (selectedId ?? preferredId) : choices[0].scheduleId;
  const date = (iso) => new Date(`${iso}T12:00:00Z`)
    .toLocaleDateString('en-US', {month: 'short', day: 'numeric', year: 'numeric', timeZone: 'UTC'});
  return `<div class="wp-variants" role="tablist" aria-label="Workout version">
    <button class="wp-tab ${selected ? '' : 'is-active'}" type="button" role="tab" id="wp-original-tab"
      data-version="original" aria-selected="${!selected}" aria-controls="wp-variant-panel"
      tabindex="${selected ? -1 : 0}">Original</button>
    <button class="wp-tab ${selected ? 'is-active' : ''}" type="button" role="tab" id="wp-shortened-tab"
      data-version="shortened" aria-selected="${selected}" aria-controls="wp-variant-panel"
      tabindex="${selected ? 0 : -1}">Shortened</button></div>
    ${choices.length > 1 ? `<label class="wp-date-label">Shortened workout date
      <select id="wp-variant-date">${choices.map((item) => `<option value="${esc(item.scheduleId)}"
        ${chosenId === item.scheduleId ? 'selected' : ''}>${esc(date(item.date))}</option>`).join('')}</select>
    </label>` : `<span class="wp-date-label">${esc(date(choices[0].date))}</span>`}`;
}

export function skippedWorkoutHtml(short, shortened, isMock) {
  if (!isMock || !short || !shortened?.skipped?.length) return '';
  const names = shortened.skipped;
  const list = names.length < 2 ? names.join('')
    : `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}`;
  return `<div class="wp-skipped">
    <h3>Skipped for today</h3>
    <p>${esc(list)}. ${esc(shortened.skippedNote)}</p>
    <p class="wp-skipped__note">Your nutrition targets stay the same.</p>
  </div>`;
}

export function nextWorkoutVersion(current, key) {
  if (key === 'Home') return 'original';
  if (key === 'End') return 'shortened';
  if (key === 'ArrowLeft' || key === 'ArrowRight') {
    return current === 'original' ? 'shortened' : 'original';
  }
  return current;
}
