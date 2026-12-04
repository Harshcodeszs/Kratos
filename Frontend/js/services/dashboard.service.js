// dashboard data layer. Pages call these functions; swap mock for real API here.
import {USE_MOCK} from '../core/config.js';
import {MOCK} from '../mock/mock-data.js';
import {api} from '../core/api.js';
import {getSession} from '../core/auth.js';
import {loadDraft} from './assessment.service.js';

const wait = (ms) => new Promise((r) => setTimeout(r, ms));

// Mock only: has this person finished the assessment? Accounts made on the signup screen start as not done (see auth.service.js).
// Add ?empty=1 to the dashboard address to preview the empty state with any account.
function assessmentDone() {
  if (new URLSearchParams(location.search).has('empty')) return false;
  const email = getSession()?.email;
  if (!email) return true;
  const saved = JSON.parse(localStorage.getItem('kratos_mock_accounts') || '[]');
  const account = [...MOCK.accounts, ...saved].find((a) => a.email === email);
  return account ? account.assessmentDone !== false : true;
}

/**
 * Everything the dashboard shows. `state` says which screen to draw.
 *
 * state 'ready' (assessment done):
 * {state: 'ready', greeting, dateLabel, tagline,
 *  next: {dayId, lead, whenLabel, title, focus, minutes, exercises, note},   dayId = the workout plan session (e.g. 'pull'), lead = the muscle named in the shorten dialog
 *  weekProgress: {done, total, next},
 *  streak: {current, best},
 *  targets: {calories, goal, macros: [{key, label, grams, percent, progress}]},
 *  weekRange, weekDays: [{day, type, state: 'done'|'today'|'upcoming'|'rest', detail}],
 *  habit: {text, footer},
 *  shortcuts: [{label, href?, action?}]}
 *
 * state 'empty' (no plan yet, 0.4b):
 * {state: 'empty', greeting, tagline, started: boolean (some answers are already saved),
 *  hero: {title, text, minutes}, features: [{key: 'workout'|'schedule'|'nutrition', title, text}],
 *  links: [{label, href}], disclaimer}
 */
export async function getDashboard() {
  if (USE_MOCK) {
    if (!assessmentDone()) {
      const draft = await loadDraft().catch(() => null);
      return structuredClone({state: 'empty', ...MOCK.dashboardEmpty, started: Object.keys(draft?.answers ?? {}).length > 0});
    }
    const d = MOCK.dashboard;
    const t = MOCK.targets; // same targets the nutrition screens use
    const macro = (key, label, grams) => ({key, label, grams, ...d.macroMeta[key]});
    return structuredClone({
      state: 'ready',
      ...d,
      targets: {calories: t.calories, goal: d.targetGoal, macros: [macro('protein', 'Protein', t.protein), macro('carbs', 'Carbs', t.carbs), macro('fats', 'Fats', t.fat)]},
    });
  }
  // TODO: backend: GET /dashboard -> one of the two shapes above (the greeting, date and "today" should come from the server's view of the user's day).
  // Send state 'empty' until the person's plan exists (the same moment POST /assessment marks the assessment done).
  return api('/dashboard');
}

// The PDF logic lives in plan.service.js only. Re-exported here so older imports keep working.
export {downloadPlanPdf} from './plan.service.js';