// Saved-pair verification only. No generation, activation, schedule initialization, or polling.
import {api} from '../core/api.js';
import {getNutritionPlan} from './nutrition.service.js';
import {getWorkoutPlan} from './workout.service.js';

const object = value => Boolean(value) && typeof value === 'object' && !Array.isArray(value);
const unknown = () => ({state: 'unverifiable', plan: null});
const readableNutrition = plan => object(plan) && Number.isFinite(plan.calories) && plan.calories > 0
  && Array.isArray(plan.macros) && plan.macros.length === 3
  && plan.macros.every(row => typeof row.label === 'string' && Number.isFinite(row.grams) && row.grams >= 0
    && Number.isFinite(row.percent) && row.percent >= 0 && row.percent <= 100);
const readableWorkout = plan => object(plan) && typeof plan.id === 'string' && Boolean(plan.id)
  && Array.isArray(plan.days) && plan.days.length > 0
  && plan.days.every(day => object(day) && typeof day.id === 'string'
    && (typeof day.tab === 'string' || typeof day.title === 'string'));

function verified(result, readable) {
  if (result.status !== 'fulfilled' || !object(result.value)) return unknown();
  const {plan, status} = result.value;
  if (plan === null && [null, 'draft', 'regeneration_required'].includes(status)) {
    return {state: 'missing', plan: null};
  }
  if (['draft', 'active'].includes(status) && readable(plan)) return {state: status, plan};
  return unknown();
}

export async function getSavedPlanPair({signal} = {}) {
  signal?.throwIfAborted();
  const saved = await api('/assessment', signal ? {signal} : undefined);
  const base = {assessment: 'unverifiable', answers: null, revision: null, stale: false,
    nutrition: unknown(), workout: unknown()};
  if (saved?.answers === null) return {...base, assessment: 'missing'};
  if (!object(saved?.answers) || !Number.isInteger(saved.revision) || saved.revision < 1) {
    return {...base, stale: true};
  }
  const options = {assessmentRevision: saved.revision, ...(signal ? {signal} : {})};
  const results = await Promise.allSettled([getNutritionPlan(options), getWorkoutPlan(options)]);
  signal?.throwIfAborted();
  for (const result of results) {
    if (result.status === 'rejected' && [401, 403].includes(result.reason?.status)) throw result.reason;
  }
  if (results.some(result => result.status === 'rejected' && result.reason?.code === 'STALE_ASSESSMENT')) {
    return {...base, stale: true};
  }
  return {...base, assessment: 'verified', answers: saved.answers, revision: saved.revision,
    nutrition: verified(results[0], readableNutrition), workout: verified(results[1], readableWorkout)};
}
