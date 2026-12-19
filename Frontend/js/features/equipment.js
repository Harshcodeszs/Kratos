// Equipment inventory is explicit; free text supplies suggestions, never authorization.
export const EQUIPMENT = [
  {category: 'Free weights', items: [['dumbbells', 'Dumbbells'], ['barbell', 'Barbell'], ['kettlebell', 'Kettlebell']]},
  {category: 'Benches and racks', items: [['bench', 'Bench'], ['rack', 'Squat rack']]},
  {category: 'Strength machines', items: [['cable', 'Cable machine'], ['leg_press', 'Leg press'], ['smith_machine', 'Smith machine']]},
  {category: 'Bodyweight equipment', items: [['pullup', 'Pull-up bar'], ['dip_bars', 'Dip bars']]},
  {category: 'Accessories', items: [['mat', 'Mat'], ['resistance_bands', 'Resistance bands'], ['stability_ball', 'Stability ball']]},
  {category: 'Cardio', items: [['treadmill', 'Treadmill'], ['bike', 'Stationary bike'],
    ['rowing_machine', 'Rowing machine'], ['jump_rope', 'Jump rope']]},
];
export const FULL_GYM_BASE = ['mat', 'dumbbells', 'bench', 'barbell', 'cable', 'rack', 'pullup', 'bike', 'treadmill'];
export const equipmentOptions = ({extras = false} = {}) => EQUIPMENT.flatMap(group =>
  group.items.filter(([code]) => !extras || !FULL_GYM_BASE.includes(code))
    .map(([value, label]) => ({value, label, category: group.category})));

const aliases = new Map(equipmentOptions().flatMap(({value, label}) => [
  [value.replaceAll('_', ' '), value], [label.toLowerCase().replaceAll('-', ' '), value],
]));
for (const [phrase, code] of Object.entries({
  'resistance band': 'resistance_bands', 'exercise mat': 'mat', 'yoga mat': 'mat',
  'dumbbell': 'dumbbells', 'db': 'dumbbells', 'rower': 'rowing_machine',
  'stationary bicycle': 'bike', 'exercise bike': 'bike',
  'squat rack': 'rack', 'pull up bar': 'pullup', 'pullup bar': 'pullup',
})) aliases.set(phrase, code);

const normalize = text => text.toLowerCase().trim().replace(/[-–—]/g, ' ')
  .replace(/\s+/g, ' ').replace(/^(?:a|an|the|my|some)\s+/, '');
export const canonicalEquipmentCode = code => typeof code === 'string'
  ? aliases.get(normalize(code.replaceAll('_', ' '))) ?? code
  : code;
function distance(a, b) {
  const row = Array.from({length: b.length + 1}, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    let previous = row[0];
    row[0] = i;
    for (let j = 1; j <= b.length; j++) {
      const old = row[j];
      row[j] = Math.min(row[j] + 1, row[j - 1] + 1, previous + (a[i - 1] === b[j - 1] ? 0 : 1));
      previous = old;
    }
  }
  return row[b.length];
}

export function recognizeEquipment(text) {
  return text.split(/,|;|\n|\+|&|\band\b/i).map(part => part.trim()).filter(Boolean).slice(0, 12)
    .map(part => {
      const word = normalize(part);
      if (aliases.has(word)) return {text: part, code: aliases.get(word), kind: 'alias'};
      const matches = [...aliases].filter(([key]) => key.length >= 5 && distance(word, key) <= 1);
      const codes = new Set(matches.map(([, code]) => code));
      return {text: part, code: codes.size === 1 ? [...codes][0] : null,
        kind: codes.size === 1 ? 'suggestion' : 'unsupported'};
    });
}

export function confirmationOptions(items) {
  const byCode = new Map();
  const options = [];
  for (const item of items) {
    if (!item.code) { options.push(item); continue; }
    const existing = byCode.get(item.code);
    if (existing) {
      existing.text += `, ${item.text}`;
      if (item.kind === 'suggestion') existing.kind = 'suggestion';
    } else {
      const option = {...item};
      byCode.set(item.code, option);
      options.push(option);
    }
  }
  return options;
}

export function confirmedEquipment(answers, text, selected) {
  const allowed = new Set(recognizeEquipment(text).map(item => item.code).filter(Boolean));
  const extras = answers.equipment === 'full-gym';
  const codes = [...new Set(
  (answers.equipmentMajor ?? []).filter(code =>
    code !== 'none' &&
    (!extras || !FULL_GYM_BASE.includes(code))
  )
)];
  for (const code of selected) {
    if (allowed.has(code) && (!extras || !FULL_GYM_BASE.includes(code)) && !codes.includes(code)) codes.push(code);
  }
  return codes.length ? codes : ['none'];
}
