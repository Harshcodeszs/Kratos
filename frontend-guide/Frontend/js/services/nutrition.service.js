// nutrition data layer. Pages call these functions; swap mock for real API here.
import {USE_MOCK} from '../core/config.js';
import {MOCK} from '../mock/mock-data.js';
import {api} from '../core/api.js';

const KCAL_PER_GRAM = {protein: 4, carbs: 4, fats: 9};

/** Percent of calories per macro, rounded so the three always add up to exactly 100 (largest remainder). */
function sharePercents(kcals) {
  const total = kcals.reduce((a, b) => a + b, 0);
  const raw = kcals.map((k) => (k / total) * 100);
  const floors = raw.map(Math.floor);
  let left = 100 - floors.reduce((a, b) => a + b, 0);
  raw.map((r, i) => [r - floors[i], i]).sort((a, b) => b[0] - a[0]).forEach(([, i]) => { if (left-- > 0) floors[i] += 1; });
  return floors;
}

/** "About +200 kcal for lean gain": the gap between the daily target and what the body burns (TDEE). */
function targetNote(goalKey, calories, tdee) {
  const gap = Math.round(Math.abs(calories - tdee) / 10) * 10;
  if (goalKey === 'lean-bulk') return `About +${gap} kcal for lean bulking`;
  if (goalKey === 'cutting') return `About −${gap} kcal for cutting`;
  return 'About the same as your daily energy use';
}

/**
 * Everything the nutrition screen shows. Expected shape (the page only reads these fields):
 * {goal: {key, label, level}, bmr, tdee, calories, targetNote,
 *  macros: [{key: 'protein'|'carbs'|'fats', label, grams, kcal, percent}],
 *  guidance: {lead, body, note}, disclaimer,
 *  meals: [{name, desc, kcal}], mealsNote, pdf: {workoutSummary}}
 */
export async function getNutritionPlan() {
  if (USE_MOCK) {
    const n = MOCK.nutrition;
    const t = MOCK.targets; // the same targets the dashboard shows
    const rows = [['protein', 'Protein', t.protein], ['carbs', 'Carbohydrates', t.carbs], ['fats', 'Fats', t.fat]];
    const kcals = rows.map(([key, , grams]) => grams * KCAL_PER_GRAM[key]);
    const percents = sharePercents(kcals);
    return structuredClone({
      goal: n.goal, bmr: t.bmr, tdee: t.tdee, calories: t.calories,
      targetNote: targetNote(n.goal.key, t.calories, t.tdee),
      macros: rows.map(([key, label, grams], i) => ({key, label, grams, kcal: kcals[i], percent: percents[i]})),
      guidance: n.guidance, disclaimer: n.disclaimer, meals: n.meals, mealsNote: n.mealsNote, pdf: n.pdf,
    });
  }
  return present(await api('/nutrition-plan'));
}

export async function generateNutritionPlan() {
  if (USE_MOCK) return getNutritionPlan();
  return present(await api('/nutrition-plan', {method: 'POST'}));
}

function present(result) {
  if (!result.plan) return null;
  const p = result.plan;
  const rows = [['protein', 'Protein', p.protein], ['carbs', 'Carbohydrates', p.carbohydrates], ['fats', 'Fats', p.fat]];
  const kcals = rows.map(([key, , grams]) => grams * KCAL_PER_GRAM[key]);
  const percents = sharePercents(kcals);
  return {
    goal: result.goal, bmr: p.bmr, tdee: p.tdee, calories: p.daily_calories,
    targetNote: targetNote(result.goal.key, p.daily_calories, p.tdee),
    macros: rows.map(([key, label, grams], i) => ({key, label, grams, kcal: kcals[i], percent: percents[i]})),
    guidance: {lead: 'A starting estimate, not a strict rule.', body: p.explanation, note: ''},
    disclaimer: 'Estimates only. Consult a qualified professional for medical or dietary needs.',
    meals: [], pdf: null,
  };
}
