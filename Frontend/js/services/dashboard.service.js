// dashboard data layer. Pages call these functions; swap mock for real API here.
import {USE_MOCK} from '../core/config.js';
import {MOCK} from '../mock/mock-data.js';
import {api} from '../core/api.js';

const wait = (ms) => new Promise((r) => setTimeout(r, ms));

/**
 * Everything the dashboard shows. Expected shape (the page only reads these fields):
 * {greeting, dateLabel, tagline,
 *  next: {whenLabel, title, focus, minutes, exercises, note},
 *  weekProgress: {done, total, next},
 *  streak: {current, best},
 *  targets: {calories, goal, macros: [{key, label, grams, percent, progress}]},
 *  weekRange, weekDays: [{day, type, state: 'done'|'today'|'upcoming'|'rest', detail}],
 *  habit: {text, footer},
 *  shortcuts: [{label, href?, action?}]}
 */
export async function getDashboard() {
  if (USE_MOCK) {
    const d = MOCK.dashboard;
    const t = MOCK.targets; // same targets the nutrition screens use
    const macro = (key, label, grams) => ({key, label, grams, ...d.macroMeta[key]});
    return structuredClone({
      ...d,
      targets: {calories: t.calories, goal: d.targetGoal, macros: [macro('protein', 'Protein', t.protein), macro('carbs', 'Carbs', t.carbs), macro('fats', 'Fats', t.fat)]},
    });
  }
  // TODO: backend: GET /dashboard -> the shape above (the greeting, date and "today" should come from the server's view of the user's day).
  return api('/dashboard');
}

/**
 * "Short on time?": ask for a shorter version of the next workout.
 * Resolves {minutes, exercises}. Mock: scales the exercise count down with the time (never below 3).
 */
export async function requestShorterWorkout({title, minutes, originalMinutes, originalExercises}) {
  if (USE_MOCK) {
    await wait(500);
    return {minutes, exercises: Math.max(3, Math.round((originalExercises * minutes) / originalMinutes))};
  }
  // TODO: backend/AI: POST /workouts/next/shorten {minutes}. The AI should keep the key lifts and drop accessory work for the same muscle groups.
  return api('/workouts/next/shorten', {method: 'POST', body: JSON.stringify({title, minutes})});
}

/** "Download plan PDF". Mock does nothing real. */
export async function downloadPlanPdf() {
  if (USE_MOCK) { await wait(400); return {mock: true}; }
  // TODO: backend: GET /plan/pdf -> a PDF file. Open it in a new tab or trigger a download from the blob.
  return api('/plan/pdf');
}