// Supplement catalog and self-reported screening requests.
import {USE_MOCK} from '../core/config.js';
import {MOCK} from '../mock/mock-data.js';
import {api} from '../core/api.js';

const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const clone = (x) => structuredClone(x);
const education = {status: 'educational_only', tag: 'Educational only'};

/**
 * The guide list (08). Expected shape (the page only reads these fields):
 * {goal, banner, checklist: [text x4],
 *  items: [{id, name, tag, why, safety}]}
 * `goal` is the person's goal from their assessment (e.g. "Lean bulking"). Text is general information, never medical advice.
 */
export async function getSupplementGuide() {
  if (USE_MOCK) {
    await wait(250);
    const g = MOCK.supplementGuide;
    return clone({
      goal: g.goal, banner: g.banner, checklist: g.checklist,
      items: g.items.map(({id, name, why, safety}) => ({id, name, why, safety, ...education})),
    });
  }
  return api('/supplements');
}

/**
 * One supplement's full guide (08b). Expected shape:
 * {id, name, tag, goal, whatItIs: [lines], why: [bullets], how: [bullets], safety: [bullets],
 *  clinician: [reasons to ask a clinician first], optionalNote: [lines], disclaimer}
 * Rejects with Error('NOT_FOUND') for an unknown id.
 */
export async function getSupplement({id}) {
  if (USE_MOCK) {
    await wait(200);
    const g = MOCK.supplementGuide;
    const s = g.items.find((x) => x.id === id);
    if (!s) throw new Error('NOT_FOUND');
    return clone({
      id: s.id, name: s.name, ...education, goal: g.goal,
      whatItIs: s.whatItIs, why: s.whyUse, safety: s.safetyList, clinician: s.clinician,
      optionalNote: g.optionalNote, disclaimer: g.disclaimer,
    });
  }
  return api(`/supplements/${encodeURIComponent(id)}`);
}

export async function refreshSupplementRecommendations({expectedRevision, needs, safety}) {
  return api('/supplements/refresh', {
    method: 'POST',
    body: JSON.stringify({expectedRevision, needs, safety}),
  });
}
