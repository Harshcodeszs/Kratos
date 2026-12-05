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
