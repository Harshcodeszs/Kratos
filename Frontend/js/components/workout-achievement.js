// One versioned renderer for preview, feed, post detail and both profile views.
import {esc} from '../core/utils.js';

const finite = (value, fallback, min, max) => typeof value === 'number' && Number.isFinite(value)
  ? Math.max(min, Math.min(max, value)) : fallback;
export function achievementFraming(photo = {}) {
  return {x: finite(photo?.x, 50, 0, 100), y: finite(photo?.y, 50, 0, 100),
    zoom: finite(photo?.zoom, 1, 1, 2.5)};
}
const recorded = value => Number.isInteger(value) && value >= 0;
export function achievementDuration(summary = {}, words = false) {
  const seconds = summary.durationSeconds;
  if (recorded(seconds)) {
    const minutes = Math.floor(seconds / 60), rest = seconds % 60;
    return words ? `${minutes} min ${rest} sec` : `${minutes}:${String(rest).padStart(2, '0')}`;
  }
  return recorded(summary.durationMinutes) ? `${summary.durationMinutes} min` : 'Not recorded';
}

export function workoutAchievementHtml(achievement, image = null) {
  if (!achievement || achievement.version !== 1 || !achievement.summary) return '';
  const s = achievement.summary;
  const template = ['perf', 'min', 'streak'].includes(achievement.template) ? achievement.template : 'perf';
  const photo = image?.src && /^(https?:\/\/|blob:)/i.test(image.src) ? image : null;
  const {x, y, zoom} = achievementFraming(achievement.photo);
  const exercises = recorded(s.exercisesDone) && recorded(s.exercisesTotal)
    ? `${s.exercisesDone}/${s.exercisesTotal}` : 'Not recorded';
  const sets = recorded(s.setsDone) ? String(s.setsDone) : 'Not recorded';
  const streak = recorded(s.streak) ? String(s.streak) : 'Not recorded';
  const duration = achievementDuration(s);
  const supporting = `${exercises} exercises · ${sets} sets`;
  let body;
  if (template === 'min') {
    body = `<div class="wa-min-title">${esc(s.title)}</div><div class="wa-duration">${duration}</div>
      <div class="wa-support wa-support--center">${esc(supporting)} · ${streak}${recorded(s.streak) ? '-session streak' : ' streak'}</div>`;
  } else if (template === 'streak') {
    body = `<div class="wa-streak${recorded(s.streak) ? '' : ' wa-streak--unknown'}"><strong>${streak}</strong><span>SESSIONS<br>IN A ROW</span></div>
      <div class="wa-support wa-support--line">${esc(s.title)} · ${achievementDuration(s, true)} · ${esc(supporting)}</div>`;
  } else {
    body = `<div class="wa-title">${esc(s.title)}</div><dl class="wa-stats">${[
      ['Duration', duration], ['Exercises', exercises], ['Sets', sets], ['Streak', streak],
    ].map(([label, value]) => `<div><dt>${label}</dt><dd>${value}</dd></div>`).join('')}</dl>`;
  }
  return `<div class="wa-wrap"><section class="wa-card wa-card--${template}${photo ? ' wa-card--photo' : ''}" aria-label="Workout achievement">
    ${photo ? `<img class="wa-photo" src="${esc(photo.src)}" alt="${esc(photo.alt || 'Workout photo')}" draggable="false"
      style="object-position:${x}% ${y}%;transform-origin:${x}% ${y}%;transform:scale(${zoom})"><div class="wa-shade"></div>` : '<div class="wa-graphic"></div>'}
    <div class="wa-content"><div class="wa-brand"><img src="../../assets/images/kratos-k-logo.png" alt="" draggable="false">
      <div><strong>KRATOS</strong><span>ATHLETA</span></div></div><div class="wa-space"></div>${body}</div>
  </section></div>`;
}
