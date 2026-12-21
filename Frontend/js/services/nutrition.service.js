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

const GOAL_GUIDE = {
  'lean-bulk': {balance: 'Surplus', label: 'lean bulking',
    explanation: 'For lean bulking, this surplus provides extra energy to support muscle gain alongside strength training.'},
  cutting: {balance: 'Deficit', label: 'cutting',
    explanation: 'For cutting, this deficit is intended to support gradual weight loss.'},
  conditioning: {balance: 'Maintenance', label: 'conditioning',
    explanation: 'For conditioning, matching your estimated daily energy use is a starting point to help fuel conditioning sessions.'},
  maintenance: {balance: 'Maintenance', label: 'maintenance',
    explanation: 'This target matches your estimated daily energy use as a starting point for maintaining your weight.'},
};

function targetGuide(goalKey, calories, tdee) {
  // Saved calorie values have two decimal places. Compare hundredths to avoid
  // floating-point artifacts while still showing a small nonzero difference.
  const difference = (Math.round(calories * 100) - Math.round(tdee * 100)) / 100;
  const balance = difference < 0 ? 'Deficit' : difference > 0 ? 'Surplus' : 'Maintenance';
  const goal = GOAL_GUIDE[goalKey];
  let goalExplanation = 'Your saved target is a starting estimate for your fitness goal.';
  if (goal) {
    goalExplanation = balance === goal.balance ? goal.explanation
      : `Kratos usually pairs ${goal.label} with a ${goal.balance.toLowerCase()} target. Your saved target is a ${balance.toLowerCase()} target.`;
  }
  return {balance, difference, goalExplanation};
}

/**
 * Everything the nutrition screen shows. Expected shape (the page only reads these fields):
 * {goal: {key, label, level}, bmr, tdee, calories, targetGuide: {balance, difference, goalExplanation},
 *  macros: [{key: 'protein'|'carbs'|'fats', label, grams, kcal, percent}],
 *  guidance: {lead, body, note}, disclaimer,
 *  meals: [{name, desc, kcal}], mealsNote, pdf: {workoutSummary}}
 */
export async function generateNutritionPlan() {
  if (USE_MOCK) return getNutritionPlan();

  const result = await api('/nutrition-plan', {
    method: 'POST'
  });

  return {
    plan: present(result),
    status: result.status ?? null,
  };
}

export async function getNutritionPlan({assessmentRevision, signal} = {}) {
  if (USE_MOCK) {
    const {bmr, tdee, calories, protein, carbs, fat} = MOCK.targets;
    const {goal, ...details} = structuredClone(MOCK.nutrition);
    return {
      plan: {...present({
        goal: {...goal, key: 'lean-bulk'},
        plan: {bmr, tdee, daily_calories: calories, protein, carbohydrates: carbs, fat},
      }), ...details},
      status: 'active',
    };
  }

  const query = assessmentRevision == null ? '' : `?assessmentRevision=${encodeURIComponent(assessmentRevision)}`;
  const result = await api(`/nutrition-plan${query}`, signal ? {signal} : undefined);
  // A pinned setup check must distinguish explicit absence from an unreadable response.
  if (assessmentRevision != null && (!result || !Object.hasOwn(result, 'plan') || !Object.hasOwn(result, 'status')
    || (result.plan !== null && (typeof result.plan !== 'object' || Array.isArray(result.plan))))) {
    throw new Error('The saved nutrition plan could not be verified.');
  }

  return {
    plan: present(result),
    status: result.status ?? null,
  };
}

function present(result) {
  if (!result.plan) return null;
  const p = result.plan;
  const rows = [['protein', 'Protein', p.protein], ['carbs', 'Carbohydrates', p.carbohydrates], ['fats', 'Fats', p.fat]];
  const kcals = rows.map(([key, , grams]) => grams * KCAL_PER_GRAM[key]);
  const percents = sharePercents(kcals);
  return {
    goal: result.goal, bmr: p.bmr, tdee: p.tdee, calories: p.daily_calories,
    targetGuide: targetGuide(result.goal.key, p.daily_calories, p.tdee),
    macros: rows.map(([key, label, grams], i) => ({key, label, grams, kcal: kcals[i], percent: percents[i]})),
    guidance: {lead: 'A starting estimate, not a strict rule.', body: p.explanation, note: ''},
    disclaimer: 'Estimates only. Consult a qualified professional for medical or dietary needs.',
    meals: [], pdf: null,
  };
}
