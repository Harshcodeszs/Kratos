// Shared feature: "Report this post / comment" dialog (09f). Sends the report through services/community.service.js.
//   openReportDialog({trigger, id, commentId, onSent})   commentId is optional: with it the report is about that comment.
import {esc} from '../core/utils.js';
import {toast} from '../components/toast.js';
import {openDialog} from '../components/dialog.js';
import {reportPost} from '../services/community.service.js';

const REASONS = [['spam', 'Spam or ads'], ['unsafe', 'Unsafe advice'], ['harassment', 'Harassment or shaming'], ['other', 'Something else']];

export function openReportDialog({trigger, id, commentId = null, onSent}) {
  const what = commentId ? 'comment' : 'post';
  const dlg = openDialog({trigger});
  dlg.set(`
    <h2 class="dlg__title" id="dlg-title">Report this ${what}</h2>
    <p class="dlg__sub">Tell us what’s wrong. An admin will review it.</p>
    <div class="dlg-opts" role="radiogroup" aria-labelledby="dlg-title">${REASONS.map(([v, label]) => `
      <label class="dlg-opt"><input type="radio" name="reason" value="${v}"><span class="dlg-opt__dot" aria-hidden="true"></span><strong>${esc(label)}</strong></label>`).join('')}
    </div>
    <label class="cm-label cm-label--dlg" for="rp-details">Add details (optional)</label>
    <textarea class="cm-input cm-textarea" id="rp-details" rows="3" maxlength="300"></textarea>
    <p class="cm-photo-err" id="rp-error" role="alert" hidden></p>
    <div class="dlg__actions"><button class="btn" type="button" data-close>Cancel</button><button class="btn btn--primary" type="button" id="rp-send" disabled>Send report</button></div>`);
  const send = dlg.el.querySelector('#rp-send');
  dlg.el.addEventListener('change', (e) => { if (e.target.name === 'reason') send.disabled = false; });
  send.addEventListener('click', async () => {
    const reason = dlg.el.querySelector('input[name="reason"]:checked')?.value;
    if (!reason) return;
    send.disabled = true; send.textContent = 'Sending…';
    dlg.lock(true);
    try {
      await reportPost({id, commentId, reason, details: dlg.el.querySelector('#rp-details').value.trim()});
      dlg.lock(false);
      dlg.close();
      toast('Report sent. Thanks for keeping the community kind.');
      onSent?.();
    } catch {
      dlg.lock(false);
      send.disabled = false; send.textContent = 'Send report';
      const err = dlg.el.querySelector('#rp-error');
      err.textContent = 'We couldn’t send that. Try again in a moment.';
      err.hidden = false;
    }
  });
}