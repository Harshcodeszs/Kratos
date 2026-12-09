// Fitness assessment: step definitions (03.01 - 03.11 plus the branch screens) and validation. UI config only, no DOM here.
// Answer values below are the contract with the backend/AI plan builder.
import {USE_MOCK} from '../core/config.js';
import {equipmentOptions, recognizeEquipment} from './equipment.js';
// TODO: backend/AI: confirm these enum values and numeric ranges with the plan generator before wiring it up.
//
// HOW BRANCHING WORKS
// Every step lives in STEPS in the order it is shown. A step with a `when(answers)` rule only appears when that rule is true,
// so the path is always derived from the answers: flowFor(answers). Nothing else keeps track of "where we are in the branch".
// To change a trigger, edit that step's `when`. To add a branch, add a step with a `when`.

export const DAYS = [
  {value: 'mon', label: 'Mon', full: 'Monday'},
  {value: 'tue', label: 'Tue', full: 'Tuesday'},
  {value: 'wed', label: 'Wed', full: 'Wednesday'},
  {value: 'thu', label: 'Thu', full: 'Thursday'},
  {value: 'fri', label: 'Fri', full: 'Friday'},
  {value: 'sat', label: 'Sat', full: 'Saturday'},
  {value: 'sun', label: 'Sun', full: 'Sunday'},
];

// ---- helpers used by the `when` rules ----
const hasText = (a, k) => typeof a[k] === 'string' && a[k].trim().length > 0;
const picked = (a, k, v) => Array.isArray(a[k]) && a[k].includes(v);
const needsMajor = (a) => ['limited', 'custom', 'full-gym'].includes(a.equipment);
const isHybrid = (a) => a.goal === 'conditioning';
export const equipmentBranchReset = (before, after) => before === after ? {} : {
  equipmentMajor: undefined, equipmentMajorCustom: undefined, dumbbellMax: undefined,
  equipmentCustom: undefined, confirmed: undefined, understood: undefined,
};

const customBox = (key, label, placeholder, empty) => ({
  key, label, placeholder, min: 3, max: 200, errors: {empty, short: 'Add a little more detail.'},
});

/** 03.10C: "Did we get that right?". One screen per free-text answer, shown right after the step the text was typed in. */
const confirmStep = (id, source, textKey, kind, section, when) => ({
  id, code: '03.10C', type: 'confirm', source, textKey, kind, section, when,
  title: 'Did we get that right?', hint: 'Check how we read your answer. You can edit it before we continue.',
});

export const STEPS = [
  {
    id: 'age', code: '03.01', key: 'age', type: 'number',
    section: 'About you', title: 'How old are you?', hint: 'Your age helps estimate your daily energy needs.',
    label: 'Age · years', unit: ' years', placeholder: '25', min: 16, max: 90,
    note: 'Used only to personalise your fitness and nutrition plan.',
    errors: {empty: 'Enter your age.', range: 'Enter an age between 16 and 90.'},
  },
  {
    id: 'sex', code: '03.02', key: 'sex', type: 'single',
    section: 'About you', title: 'Which sex should we use for BMR?', hint: 'BMR is the energy your body burns at rest.',
    options: [{value: 'male', label: 'Male'}, {value: 'female', label: 'Female'}],
    note: 'Used only in the BMR calculation.',
    errors: {empty: 'Choose one to continue.'},
  },
  {
    id: 'height', code: '03.03', key: 'heightCm', type: 'number',
    section: 'About you', title: 'How tall are you?', hint: 'Your height helps set your calorie and protein targets.',
    label: 'Height · cm', unit: ' cm', placeholder: '175', min: 100, max: 250,
    note: 'Used only to personalise your fitness and nutrition plan.',
    errors: {empty: 'Enter your height in cm.', range: 'Enter a height between 100 and 250 cm.'},
  },
  {
    id: 'weight', code: '03.04', key: 'weightKg', type: 'number', decimal: true,
    section: 'About you', title: 'What is your current weight?', hint: 'We use this as your starting point.',
    label: 'Weight · kg', unit: ' kg', placeholder: '75', min: 30, max: 300,
    note: 'You can update this later in Profile settings.',
    errors: {empty: 'Enter your weight in kg.', range: 'Enter a weight between 30 and 300 kg.'},
  },
  {
    id: 'goal', code: '03.05', key: 'goal', type: 'single',
    section: 'Your goal', title: 'What would you like to work on?', hint: 'Pick the one that matters most right now.',
    options: [
      {value: 'lean-bulk', label: 'Lean bulking'},
      {value: 'cutting', label: 'Cutting'},
      {value: 'conditioning', label: 'Conditioning'},
      {value: 'maintenance', label: 'Maintenance'},
    ],
    errors: {empty: 'Choose a goal to continue.'},
  },
  { // 03.05A: training emphasis for conditioning
    id: 'hybrid-split', code: '03.05A', key: 'hybridSplit', type: 'single', when: isHybrid,
    section: 'Your goal', title: 'How do you want to split it?', hint: 'Roughly how should your training time be divided?',
    options: [
      {value: 'more-gym', label: 'More gym'},
      {value: 'balanced', label: '50 / 50 gym and cardio'},
      {value: 'more-cardio', label: 'More cardio (including running)'},
    ],
    errors: {empty: 'Choose a split to continue.'},
  },
  {
    id: 'activity', code: '03.06', key: 'activity', type: 'single',
    section: 'Your lifestyle', title: 'How active are your typical days?', hint: 'Outside of workouts, how much do you move?',
    options: [
      {value: 'sedentary', label: 'Mostly sitting'},
      {value: 'light', label: 'Lightly active'},
      {value: 'moderate', label: 'Moderately active'},
      {value: 'very', label: 'Very active'},
    ],
    errors: {empty: 'Choose one to continue.'},
  },
  {
    id: 'experience', code: '03.07', key: 'experience', type: 'single',
    section: 'Your experience', title: 'Where are you starting from?', hint: 'Be honest. It helps us set the right level.',
    options: [
      {value: 'beginner', label: 'Beginner'},
      {value: 'some', label: 'Some experience'},
      {value: 'experienced', label: 'Experienced'},
    ],
    errors: {empty: 'Choose one to continue.'},
  },
  {
    id: 'session', code: '03.08', key: 'sessionMinutes', type: 'single', numeric: true,
    section: 'Your schedule', title: 'How long can you train?', hint: 'Pick a length you can stick to. You can change it later.',
    options: [
      {value: '30', label: '30 minutes'},
      {value: '45', label: '45 minutes'},
      {value: '60', label: '60 minutes'},
      {value: '75', label: '75 minutes'},
    ],
    errors: {empty: 'Choose a session length to continue.'},
  },
  {
    id: 'days', code: '03.09', key: 'days', type: 'days',
    section: 'Your schedule', title: 'Which days work for you?', hint: 'Select every day you could train.',
    note: 'You don’t have to use all of them.',
    errors: {empty: 'Select at least one day.'},
  },
  {
    id: 'equipment', code: '03.10', key: 'equipment', type: 'single', customOption: 'custom',
    section: 'Your equipment', title: 'What equipment can you use?', hint: 'We’ll build your plan around what you have.',
    options: [
      {value: 'full-gym', label: 'Full gym'},
      {value: 'limited', label: 'Limited gym equipment'},
      {value: 'dumbbells-mat', label: 'Dumbbells + mat'},
      {value: 'bodyweight', label: 'Bodyweight only'},
      {value: 'custom', label: 'Others / customized answer'},
    ],
    custom: customBox('equipmentCustom', 'Describe your equipment', 'e.g. resistance bands, a kettlebell, a TRX strap', 'Tell us what equipment you have.'),
    errors: {empty: 'Choose your equipment to continue.'},
  },
  confirmStep('confirm-equipment', 'equipment', 'equipmentCustom', 'equipment', 'Your equipment',
    (a) => a.equipment === 'custom' && hasText(a, 'equipmentCustom')),
  { // 03.10A: limited gym or custom equipment
    id: 'equipment-major', code: '03.10A', key: 'equipmentMajor', type: 'multi', customOption: 'custom', when: needsMajor,
    section: 'Your equipment', title: 'What major equipment?', hint: 'Select everything you have access to.',
    options: [
      ...equipmentOptions(),
      {value: 'custom', label: 'Others / customized answer'},
      {value: 'none', label: 'None of these', exclusive: true},
    ],
    custom: customBox('equipmentMajorCustom', 'What else do you have?', 'e.g. leg press, resistance bands', 'Tell us what other equipment you have.'),
    errors: {empty: 'Select at least one, or choose “None of these”.'},
  },
  confirmStep('confirm-major', 'equipment-major', 'equipmentMajorCustom', 'equipment', 'Your equipment',
    (a) => needsMajor(a) && picked(a, 'equipmentMajor', 'custom') && hasText(a, 'equipmentMajorCustom')),
  { // 03.10B: dumbbells checked in 03.10A (also when "Dumbbells + mat" was chosen above; remove the second line to follow the brief literally)
    id: 'dumbbell-weight', code: '03.10B', key: 'dumbbellMax', type: 'single',
    when: (a) => (needsMajor(a) && picked(a, 'equipmentMajor', 'dumbbells')) || a.equipment === 'dumbbells-mat',
    section: 'Your equipment', title: 'How heavy are your dumbbells?', hint: 'Pick the heaviest pair you can use.',
    options: [
      {value: 'kg-10', label: 'Up to 10 kg'},
      {value: 'kg-20', label: 'Up to 20 kg'},
      {value: 'kg-30', label: 'Up to 30 kg'},
      {value: 'kg-30-plus', label: 'Over 30 kg'},
      {value: 'adjustable', label: 'Adjustable, not sure'},
    ],
    errors: {empty: 'Choose one to continue.'},
  },
  { // 03.10D: cardio / conditioning path
    id: 'cardio-location', code: '03.10D', key: 'cardioLocation', type: 'multi', customOption: 'custom', when: isHybrid,
    section: 'Your cardio', title: 'Where will you do cardio?', hint: 'Select everything you’ll use.',
    options: [
      {value: 'treadmill', label: 'Treadmill'},
      {value: 'bike', label: 'Stationary bike'},
      {value: 'outdoor', label: 'Outdoors (running)'},
      {value: 'custom', label: 'Others / customized answer'},
    ],
    custom: customBox('cardioCustom', 'Where else?', 'e.g. a pool, a rowing machine, a nearby track', 'Tell us where you’ll do cardio.'),
    errors: {empty: 'Choose at least one place.'},
  },
  confirmStep('confirm-cardio', 'cardio-location', 'cardioCustom', 'cardio', 'Your cardio',
    (a) => isHybrid(a) && picked(a, 'cardioLocation', 'custom') && hasText(a, 'cardioCustom')),
  {
    id: 'time', code: '03.11', key: 'preferredTime', type: 'time',
    section: 'Your schedule', title: 'When do you prefer to train?', hint: 'We’ll use this to place your workouts in your schedule.',
    label: 'Preferred workout time', cta: 'Review my answers',
    errors: {empty: 'Choose a time.'},
  },
];

// ---- flow ----

/** The steps this person will see, in order, for the answers given so far. */
export const flowFor = (answers) => STEPS.filter((s) =>
  (USE_MOCK || !['hybridSplit', 'cardioLocation'].includes(s.key))
  && (!s.when || s.when(answers))).map(s => s.id === 'equipment-major' && !USE_MOCK
    ? {...s, options: [
      ...equipmentOptions({extras: answers.equipment === 'full-gym'}),
      ...s.options.filter(o => !o.category),
    ], hint: answers.equipment === 'full-gym'
      ? 'Your gym already includes the standard equipment. Select any additional items you can use.'
      : s.hint}
    : s);

/** Has this step been completed with the current answers? */
export function isAnswered(s, a) {
  const v = a[s.key];
  switch (s.type) {
    case 'number':
    case 'time': return v !== undefined && v !== '';
    case 'single': return v !== undefined && (!s.custom || v !== s.customOption || hasText(a, s.custom.key));
    case 'days': return Array.isArray(v) && v.length > 0;
    case 'multi': return (s.id === 'equipment-major' && a.equipment === 'full-gym' && v === undefined)
      || (Array.isArray(v) && v.length > 0 && (!s.custom || !v.includes(s.customOption) || hasText(a, s.custom.key)));
    case 'confirm': return a.confirmed?.[s.textKey] === String(a[s.textKey] ?? '').trim();
    default: return false;
  }
}

/** Index of the first unanswered step (the furthest a person may go). If everything is answered, the last step. */
export function frontierIndex(flow, answers) {
  const i = flow.findIndex((s) => !isAnswered(s, answers));
  return i === -1 ? flow.length - 1 : i;
}

/** Keep only the answers on the path the person actually took (drops leftovers from branches they switched away from). */
export function pruneAnswers(a) {
  const out = {};
  const confirmed = {};
  const understood = {};
  for (const s of flowFor(a)) {
    if (s.type === 'confirm') {
      if (a.confirmed?.[s.textKey] !== undefined) confirmed[s.textKey] = a.confirmed[s.textKey];
      if (a.understood?.[s.textKey]) understood[s.textKey] = a.understood[s.textKey];
      continue;
    }
    if (a[s.key] === undefined) continue;
    out[s.key] = a[s.key];
    const usesCustom = Array.isArray(a[s.key]) ? a[s.key].includes(s.customOption) : a[s.key] === s.customOption;
    if (s.custom && usesCustom && a[s.custom.key]) out[s.custom.key] = a[s.custom.key];
  }
  if (Object.keys(confirmed).length) out.confirmed = confirmed;
  if (Object.keys(understood).length) out.understood = understood;
  return out;
}

// ---- validation ----

/** Check one raw answer from the form. Returns {value} when valid, {error} otherwise. */
export function validateStep(step, raw) {
  switch (step.type) {
    case 'number': {
      const text = String(raw ?? '').trim().replace(',', '.');
      if (!text) return {error: step.errors.empty};
      const pattern = step.decimal ? /^\d{1,3}(\.\d{1,2})?$/ : /^\d{1,3}$/;
      const n = Number(text);
      if (!pattern.test(text) || n < step.min || n > step.max) return {error: step.errors.range};
      return {value: step.decimal ? Math.round(n * 10) / 10 : n};
    }
    case 'single':
      return raw && step.options.some((o) => o.value === String(raw))
        ? {value: step.numeric ? Number(raw) : raw} : {error: step.errors.empty};
    case 'days':
      return Array.isArray(raw) && raw.length >= 1 && raw.length <= 7
        && new Set(raw).size === raw.length && raw.every((v) => DAYS.some((d) => d.value === v))
        ? {value: raw} : {error: step.errors.empty};
    case 'multi':
      return Array.isArray(raw) && raw.length && new Set(raw).size === raw.length
        && raw.every((v) => step.options.some((o) => o.value === v))
        && !(raw.includes('none') && raw.length !== 1)
        ? {value: raw} : {error: step.errors.empty};
    case 'time':
      return /^(?:[01]\d|2[0-3]):[0-5]\d$/.test(raw ?? '') ? {value: raw} : {error: step.errors.empty};
    default:
      return {error: 'Something went wrong.'};
  }
}

/** Validate the free-text box that appears under "Others / customized answer". */
export function validateCustom(step, raw) {
  const text = String(raw ?? '').trim();
  if (!text) return {error: step.custom.errors.empty};
  if (text.length < step.custom.min) {
    if (!USE_MOCK && ['equipment', 'equipment-major'].includes(step.id)) {
      const match = recognizeEquipment(text)[0];
      if (match?.kind === 'alias' && match.code) {
        // Save the expanded label: the assessment database requires at least three characters.
        return {value: equipmentOptions().find(option => option.value === match.code).label};
      }
    }
    return {error: step.custom.errors.short};
  }
  return {value: text.slice(0, step.custom.max)};
}

/** Show "6:00 PM" style text for a stored "18:00". */
export function formatTime(hhmm) {
  if (!/^\d{2}:\d{2}$/.test(hhmm ?? '')) return '';
  const [h, m] = hhmm.split(':').map(Number);
  return `${((h + 11) % 12) + 1}:${String(m).padStart(2, '0')} ${h < 12 ? 'AM' : 'PM'}`;
}

// ---- final review (03.12A full gym / 03.12B limited gym) ----
// One list covers both variants: a row is shown for every step on the person's path, so limited-gym, dumbbell and cardio
// rows only appear when those branches were taken. Each row names the step its Edit button jumps back to.

const ROW_LABEL = {
  age: 'Age', sex: 'Sex used for BMR', height: 'Height', weight: 'Weight', goal: 'Primary goal', 'hybrid-split': 'Program style',
  activity: 'Daily activity', experience: 'Training experience', session: 'Session length', days: 'Available days',
  equipment: 'Equipment access', 'equipment-major': 'Major equipment', 'dumbbell-weight': 'Dumbbell weight',
  'cardio-location': 'Cardio equipment', time: 'Preferred time',
};

const optionLabel = (step, value) => step.options.find((o) => o.value === String(value))?.label ?? String(value);

function displayValue(s, a) {
  const v = a[s.key];
  const custom = s.custom ? a[s.custom.key] : null;
  switch (s.type) {
    case 'number': return `${v}${s.unit ?? ''}`;
    case 'time': return formatTime(v);
    case 'days': return DAYS.filter((d) => v.includes(d.value)).map((d) => d.label).join(' · ');
    case 'multi': return v.map((x) => (x === s.customOption && custom ? custom : optionLabel(s, x))).join(', ');
    default: return v === s.customOption && custom ? `Custom: ${custom}` : optionLabel(s, v);
  }
}

/** Rows for the review screen: [{id, label, value, focusCustom}]. `id` is the step to jump to when "Edit" is pressed. */
export function summarize(answers) {
  return flowFor(answers).filter((s) => s.type !== 'confirm' && answers[s.key] !== undefined).map((s) => ({
    id: s.id, label: ROW_LABEL[s.id], value: displayValue(s, answers),
    focusCustom: Boolean(s.custom) && (Array.isArray(answers[s.key]) ? answers[s.key].includes(s.customOption) : answers[s.key] === s.customOption),
  }));
}

/** True when every step on the person's path has been answered (the review screen can open). */
export const isComplete = (answers) => flowFor(answers).every((s) => isAnswered(s, answers));

// ---- plan ready (03.13) ----
// The plan comes from the backend/AI as data (see createPlan in services/assessment.service.js); this turns it into display text.
// Expected shape: {workout: {focus, daysPerWeek, minutes}, nutrition: {kcal, proteinG}, firstSession: {date: 'YYYY-MM-DD', time: 'HH:MM'}}
const FOCUS = {'lean-bulk': 'Lean bulking', cutting: 'Cutting', conditioning: 'Conditioning', maintenance: 'Maintenance'};
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const WEEKDAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];

export function formatPlan(plan) {
  const [y, m, d] = plan.firstSession.date.split('-').map(Number);
  const day = new Date(y, m - 1, d);
  return {
    workout: `${FOCUS[plan.workout.focus] ?? 'Full body'} · ${plan.workout.daysPerWeek} days a week · ${plan.workout.minutes} min`,
    nutrition: `${plan.nutrition.kcal.toLocaleString('en-US')} kcal · ${plan.nutrition.proteinG} g protein a day`,
    firstSession: `${WEEKDAYS[day.getDay()]}, ${d} ${MONTHS[m - 1]} · ${formatTime(plan.firstSession.time)}`,
  };
}
