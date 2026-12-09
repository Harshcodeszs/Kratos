// supplement data layer. Pages call these functions; swap mock for real API here.
import {USE_MOCK} from '../core/config.js';
import {MOCK} from '../mock/mock-data.js';
import {api} from '../core/api.js';

const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const clone = (x) => structuredClone(x);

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
      items: g.items.map(({id, name, tag, why, safety}) => ({id, name, tag, why, safety})),
    });
  }
  // TODO: backend/AI: GET /supplements -> the shape above. The AI/server picks which supplements to show from the saved assessment (goal, diet, health answers).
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
      id: s.id, name: s.name, tag: s.tag, goal: g.goal,
      whatItIs: s.whatItIs, why: s.whyUse, how: s.how, safety: s.safetyList, clinician: s.clinician,
      optionalNote: g.optionalNote, disclaimer: g.disclaimer,
    });
  }
  // TODO: backend/AI: GET /supplements/:id -> the shape above (404 for an unknown id). Content should be reviewed text, not free-form AI output.
  return api(`/supplements/${encodeURIComponent(id)}`);
}

export async function refreshSupplementRecommendations({
  proteinGapVerified,
  creatineRelevantVerified,
}) {
  return api('/supplements/refresh', {
    method: 'POST',
    body: JSON.stringify({
      protein_gap_verified: proteinGapVerified,
      creatine_relevant_verified: creatineRelevantVerified,
    }),
  });
}