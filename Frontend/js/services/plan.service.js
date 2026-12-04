// plan export data layer (the PDF of the workout plan and nutrition targets). Shared by every page with a "Download PDF" button.
import {USE_MOCK} from '../core/config.js';
import {api} from '../core/api.js';

const wait = (ms) => new Promise((r) => setTimeout(r, ms));

/**
 * Build the plan PDF. `include` says which parts the person ticked: {workout: boolean, nutrition: boolean}.
 * Resolves {mock: true} here; no file is created in the mock.
 */
export async function downloadPlanPdf({include}) {
  if (USE_MOCK) { await wait(2600); return {mock: true}; }
  // TODO: backend/AI: GET /plan/pdf?workout=1&nutrition=1 -> a PDF (application/pdf). Generating it can take a few seconds,
  // so either keep the request open or return a job id and poll. When it resolves, start the download from the blob:
  //   const url = URL.createObjectURL(blob); a.href = url; a.download = 'kratos-plan.pdf'; a.click();
  return api(`/plan/pdf?workout=${include.workout ? 1 : 0}&nutrition=${include.nutrition ? 1 : 0}`);
}