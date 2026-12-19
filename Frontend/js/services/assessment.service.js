// assessment data layer. Pages call these functions; swap mock for real API here.
import {USE_MOCK} from '../core/config.js';
import {MOCK} from '../mock/mock-data.js';
import {api} from '../core/api.js';
import {getSession} from '../core/auth.js';
import {pruneAnswers} from '../features/assessment-steps.js';
import {canonicalEquipmentCode, recognizeEquipment, confirmationOptions, FULL_GYM_BASE} from '../features/equipment.js';

// Draft = {answers, plan?}. Where a person can resume is worked out from the answers themselves (see features/assessment-steps.js).
// `plan` is only present once the plan has been created, which is also what unlocks the workspace.
const draftKey = () => `kratos_assessment_draft:${USE_MOCK ? (getSession()?.email ?? 'guest') : getSession()?.id}`;
const emptyDraft = () => ({answers: {}, plan: null});
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const GOALS = ['lean-bulk', 'cutting', 'conditioning', 'maintenance'];
const DURATIONS = [30, 45, 60, 75];
export const compatibleAnswers = (a) => a && typeof a === 'object'
  && (!('goal' in a) || GOALS.includes(a.goal))
  && (!('sessionMinutes' in a) || DURATIONS.includes(a.sessionMinutes));

export async function loadDraft() {
  if (USE_MOCK) {
    try {
      const draft = JSON.parse(localStorage.getItem(draftKey()) || 'null');
      if (!draft) return emptyDraft();
      if (compatibleAnswers(draft.answers)) return draft;
    } catch { /* incompatible or corrupt development draft */ }
    localStorage.removeItem(draftKey());
    return emptyDraft();
  }
  const saved = await api('/assessment');
  let draft = null;
  try { draft = JSON.parse(sessionStorage.getItem(draftKey()) || 'null'); }
  catch { try { sessionStorage.removeItem(draftKey()); } catch { /* storage unavailable */ } }
  return {answers: draft?.answers ?? saved.answers ?? {}, plan: null,
    revision: draft ? draft.revision ?? null : saved.revision ?? null,
    saved: saved.answers !== null, dirty: Boolean(draft)};
}

export async function saveDraft(draft) {
  if (USE_MOCK) { localStorage.setItem(draftKey(), JSON.stringify(draft)); return draft; }
  if (!getSession()?.id) throw new Error('Sign in before saving a draft.');
  try { sessionStorage.setItem(draftKey(), JSON.stringify({answers: draft.answers, revision: draft.revision})); }
  catch { throw Object.assign(new Error('Could not save draft in this browser session'), {code: 'DRAFT_UNAVAILABLE'}); }
  return draft;
}

export async function clearDraft() {
  if (USE_MOCK) { localStorage.removeItem(draftKey()); return; }
  try { sessionStorage.removeItem(draftKey()); } catch { /* already saved remotely */ }
}

const API_FIELDS = [
  'age', 'sex', 'heightCm', 'weightKg', 'activity', 'goal', 'experience', 'sessionMinutes',
  'days', 'equipment', 'equipmentCustom', 'equipmentMajor', 'equipmentMajorCustom',
  'dumbbellMax', 'preferredTime',
];

export async function saveAssessment(answers, {expectedRevision, keepDraft = false} = {}) {
  if (USE_MOCK) throw new Error('Use createPlan for the mock preview.');

  const normalized = {...answers};
  if (Array.isArray(answers.equipmentMajor)) {
    const selected = [...new Set(answers.equipmentMajor.map(canonicalEquipmentCode))];
    normalized.equipmentMajor = selected;
    if (answers.equipment === 'full-gym') {
      const extras = selected.filter(code => !FULL_GYM_BASE.includes(code) && code !== 'none');
      normalized.equipmentMajor = extras.length ? extras : ['none'];
    }
  }
  const pruned = pruneAnswers(normalized);
  const payload = Object.fromEntries(API_FIELDS.filter(key => pruned[key] !== undefined)
    .map(key => [key, pruned[key]]));

  const result = await api('/assessment', {
    method: 'PUT',
    body: JSON.stringify({answers: payload, expectedRevision})
  });

  if (!keepDraft) await clearDraft();
  return result;
}

/**
 * 03.10C "Did we get that right?": turn free text into the clean list shown under "WE UNDERSTOOD".
 * kind: 'equipment' | 'cardio'. Resolves {items: string[]}. Rejects if the text can't be read (the UI then lets the person continue with their own wording).
 * Mock: splits on commas / "and" / "+", drops leading "a / the / my" and capitalises. Type "fail" to see the error state.
 */
export async function interpretCustomText({kind, text}) {
  if (USE_MOCK) {
    await wait(900);
    if (text.trim().toLowerCase() === 'fail') throw new Error('Could not read that.');
    const items = text.split(/,|;|\n|\+|&|\band\b/i).map((t) => t.trim()).filter(Boolean)
      .map((t) => t.replace(/^(a|an|the|some|my)\s+/i, ''))
      .map((t) => t.charAt(0).toUpperCase() + t.slice(1));
    return {items: [...new Set(items)].slice(0, 8)};
  }
  if (kind === 'equipment') return {items: confirmationOptions(recognizeEquipment(text))};
  // TODO: backend/AI: POST /assessment/interpret {kind, text} -> {items: string[]}. An LLM should normalise the wording
  // (e.g. "a few bands and a kb" -> ["Resistance bands", "Kettlebell"]) and must not invent equipment the person didn't mention.
  return api('/assessment/interpret', {method: 'POST', body: JSON.stringify({kind, text})});
}

// ---- 03.12 / 03.13: create the plan ----

// Mock plan maths (Mifflin-St Jeor + activity factor). Placeholder only: the real numbers come from the backend/AI.
const ACTIVITY = {sedentary: 1.2, light: 1.375, moderate: 1.55, very: 1.725};
const GOAL_KCAL = {'lean-bulk': 250, cutting: -450, conditioning: 0, maintenance: 0};
const DAY_INDEX = {sun: 0, mon: 1, tue: 2, wed: 3, thu: 4, fri: 5, sat: 6};

function buildMockPlan(a) {
  const bmr = 10 * a.weightKg + 6.25 * a.heightCm - 5 * a.age + (a.sex === 'male' ? 5 : -161);
  const kcal = Math.round((bmr * (ACTIVITY[a.activity] ?? 1.375) + (GOAL_KCAL[a.goal] ?? 0)) / 10) * 10;
  const proteinG = Math.round(a.weightKg * (['lean-bulk', 'cutting'].includes(a.goal) ? 2 : 1.6));
  // first session: the next chosen training day from tomorrow, at the preferred time
  const day = new Date();
  for (let i = 0; i < 8; i++) {
    day.setDate(day.getDate() + 1);
    if (a.days.some((d) => DAY_INDEX[d] === day.getDay())) break;
  }
  const iso = `${day.getFullYear()}-${String(day.getMonth() + 1).padStart(2, '0')}-${String(day.getDate()).padStart(2, '0')}`;
  return {
    workout: {focus: a.goal, daysPerWeek: a.days.length, minutes: a.sessionMinutes},
    nutrition: {kcal, proteinG},
    firstSession: {date: iso, time: a.preferredTime},
    createdAt: new Date().toISOString(),
  };
}

// Same store auth.service.js uses for accounts made on the signup screen: once the plan exists, logging in goes straight to the dashboard.
function markAssessmentDone() {
  const email = getSession()?.email;
  const accounts = JSON.parse(localStorage.getItem('kratos_mock_accounts') || '[]');
  localStorage.setItem('kratos_mock_accounts', JSON.stringify(accounts.map((x) => (x.email === email ? {...x, assessmentDone: true} : x))));
}

/**
 * "Create my plan & unlock". Saves the answers, builds the workout plan and nutrition targets, unlocks the workspace.
 * onStage(stage, 'active' | 'done', ms) drives the checklist; stages are 'saving', 'workout', 'nutrition'.
 * Resolves {plan}. Rejects if anything fails (the UI keeps the answers and offers "Try again").
 */
export async function createPlan(answers, {onStage = () => {}} = {}) {
  if (USE_MOCK) {
    const stages = [['saving', 900], ['workout', 1800], ['nutrition', 1300]];
    for (const [stage, ms] of stages) {
      onStage(stage, 'active', ms);
      await wait(ms);
      onStage(stage, 'done', 0);
    }
    const plan = buildMockPlan(answers);
    const draft = {answers, plan};
    localStorage.setItem(draftKey(), JSON.stringify(draft));
    markAssessmentDone();
    return {plan};
  }
  throw new Error('Plan generation is not part of the assessment phase.');
}
