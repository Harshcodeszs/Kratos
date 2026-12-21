// plan export data layer (the PDF of the workout plan and nutrition targets). Shared by every page with a "Download PDF" button.
import {USE_MOCK} from '../core/config.js';
import {api} from '../core/api.js';

/**
 * Build the plan PDF. `include` says which parts the person ticked: {workout: boolean, nutrition: boolean}.
 * Resolves {mock: true} here; no file is created in the mock.
 */
export async function downloadPlanPdf({include, assessmentRevision, signal}) {
  if (USE_MOCK) return {mock: true}; // Explicit demo only; never pretend a file was downloaded.
  if (!include || (!include.workout && !include.nutrition)
    || !Number.isInteger(assessmentRevision) || assessmentRevision < 1) {
    throw Object.assign(new Error('Check your active plans and choose a section.'), {code: 'PDF_SELECTION'});
  }
  signal?.throwIfAborted();
  const result = await api(`/plan/pdf?workout=${include.workout ? 1 : 0}&nutrition=${include.nutrition ? 1 : 0}&assessmentRevision=${assessmentRevision}`,
    {responseType: 'pdf', signal, headers: {Accept: 'application/pdf'}});
  signal?.throwIfAborted();
  const filename = /^kratos-(?:fitness|nutrition|workout)-plan-\d{4}-\d{2}-\d{2}\.pdf$/.test(result.filename)
    ? result.filename : 'kratos-plan.pdf';
  const url = URL.createObjectURL(result.blob);
  const link = document.createElement('a');
  try {
    link.href = url;
    link.download = filename;
    document.body.append(link);
    signal?.throwIfAborted();
    link.click();
  } finally {
    link.remove();
    // Give the browser time to consume the URL; this is cleanup, not simulated preparation.
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }
  return {started: true};
}
