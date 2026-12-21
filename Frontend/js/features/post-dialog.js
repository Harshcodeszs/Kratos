// Shared feature: the New post dialog (09b) and the Edit post dialog. Talks to services/community.service.js only.
//   openPostDialog({mode: 'new', trigger, streak, streakOn, onDraft, onDone})
//   openPostDialog({mode: 'edit', post, trigger, onDone})
// `streak` = sessions in a row (0 hides the badge switch). `onDone(post)` gets the saved post. The typed text is kept as a draft if the dialog is closed.
import {esc} from '../core/utils.js';
import {openDialog} from '../components/dialog.js';
import {loadingRing} from '../components/loading.js';
import {initToggles} from '../components/toggle.js';
import {createPost, updatePost, uploadPhoto} from '../services/community.service.js';
import {USE_MOCK} from '../core/config.js';

const MAX_PHOTO = 5 * 1024 * 1024;
let draft = '';
export const getPostDraft = () => draft;

export function openPostDialog({mode = 'new', post = null, trigger, streak = 0, streakOn = false, onDraft, onDone} = {}) {
  const edit = mode === 'edit';
  const dlg = openDialog({trigger});
  dlg.el.classList.add('dlg--post');
  let photo = null;     // {id, url} once uploaded
  let upload = null;    // AbortController while a photo is uploading
  let badge = USE_MOCK && !edit && streak > 0 && streakOn;
  dlg.set(`
    <h2 class="dlg__title" id="dlg-title">${edit ? 'Edit your post' : 'Share a small win'}</h2>
    <p class="dlg__sub">${edit ? 'Change your words. Your photo and badge stay as they are.' : 'Add a photo or a few words. Keep it kind.'}</p>
    <label class="sr-only" for="pd-text">Your update</label>
    <textarea class="cm-input cm-textarea cm-textarea--dlg" id="pd-text" rows="4" maxlength="500" placeholder="What did you show up for today?"></textarea>
    <p class="cm-count" id="pd-count" hidden></p>
    ${edit ? '' : `
    <input type="file" id="pd-file" accept="image/*" hidden>
    <div class="cm-drop" id="pd-photo"></div>
   ${USE_MOCK && streak > 0 ? `
    <div class="cm-streakrow">
      <div><strong id="pd-streak-l">Add my verified streak badge</strong><small>${Number(streak)} ${streak === 1 ? 'session' : 'sessions'} in a row</small></div>
      <button class="toggle${badge ? ' is-on' : ''}" type="button" id="pd-streak" role="switch" aria-checked="${badge}" aria-labelledby="pd-streak-l"></button>
    </div>` : ''}`}
    <p class="cm-photo-err" id="pd-error" role="alert" hidden></p>
    <p class="sr-only" id="pd-live" role="status"></p>
    <div class="dlg__actions"><button class="btn" type="button" data-close>Cancel</button><button class="btn btn--primary" type="button" id="pd-go" disabled>${edit ? 'Save changes' : 'Post'}</button></div>`);

  const $ = (s) => dlg.el.querySelector(s);
  const ta = $('#pd-text');
  const go = $('#pd-go');
  const showError = (msg) => { const e = $('#pd-error'); e.textContent = msg; e.hidden = !msg; };
  const live = (msg) => { $('#pd-live').textContent = msg; };
  ta.value = edit ? post.text : draft;

  function sync() {
    const text = ta.value.trim();
    const n = ta.value.length;
    $('#pd-count').hidden = n < 400;
    $('#pd-count').textContent = `${n}/500`;
    go.disabled = upload
      ? true
      : edit ? (!text && !post.image) || text === String(post.text ?? '').trim() : !text && !photo;
  }

  // ---- photo area (new post only) ----
  function drawPhoto(pct = 0) {
    const box = $('#pd-photo');
    if (!box) return;
    if (upload) {
      box.innerHTML = `
        <div class="cm-drop__up">
          <p>Uploading photo…</p>
          ${USE_MOCK
            ? `<div class="cm-bar" role="progressbar" aria-label="Photo upload" aria-valuemin="0" aria-valuemax="100" aria-valuenow="${pct}"><span style="width:${pct}%"></span></div>`
            : loadingRing()}
          <button class="cm-link" type="button" id="pd-cancel-up">Cancel upload</button>
        </div>`;
    } else if (photo) {
      box.innerHTML = `<figure class="cm-preview"><img src="${esc(photo.url)}" alt="Photo you added"><button class="cm-pill cm-pill--quiet" type="button" id="pd-rm">Remove photo</button></figure>`;
    } else {
      box.innerHTML = '<button class="cm-drop__add" type="button" id="pd-add">＋ Add photo</button>';
    }
  }
  function setPct(pct) {
    const bar = $('.cm-bar');
    if (!bar) return;
    bar.setAttribute('aria-valuenow', String(pct));
    bar.firstElementChild.style.width = `${pct}%`;
  }

  async function startUpload(file) {
    if (photo) { URL.revokeObjectURL(photo.url); photo = null; }
    upload = new AbortController();
    const mine = upload;
    drawPhoto(0);
    $('#pd-cancel-up').focus();
    live('Uploading photo.');
    sync();
    try {
      const res = await uploadPhoto({file, signal: mine.signal, onProgress: (p) => { if (dlg.closed) mine.abort(); else setPct(p); }});
      upload = null;
      if (dlg.closed) { URL.revokeObjectURL(res.url); return; } // TODO: backend: discard this unused upload
      photo = res;
      drawPhoto();
      $('#pd-rm').focus();
      live('Photo added.');
    } catch (err) {
      upload = null;
      if (dlg.closed) return;
      drawPhoto();
      $('#pd-add').focus();
      if (err.name === 'AbortError') live('Upload cancelled.');
      else showError('We couldn’t upload that photo. Try again.');
    }
    sync();
  }

if (!edit) {
    drawPhoto();
    const file = $('#pd-file');
    $('#pd-photo').addEventListener('click', (e) => {
      const b = e.target.closest('button');
      if (!b) return;
      if (b.id === 'pd-add') file.click();
      else if (b.id === 'pd-cancel-up') upload?.abort();
      else if (b.id === 'pd-rm') {
        URL.revokeObjectURL(photo.url); // TODO: backend: discard the uploaded photo
        photo = null;
        drawPhoto();
        $('#pd-add').focus();
        live('Photo removed.');
        sync();
      }
    });
    file.addEventListener('change', () => {
      const f = file.files[0];
      file.value = '';
      showError('');
      if (!f) return;
      if (!f.type.startsWith('image/') || f.size > MAX_PHOTO) { showError('Choose an image under 5 MB.'); return; }
      startUpload(f);
    });
    if ($('#pd-streak')) initToggles(dlg.el, (_t, on) => { badge = on; });
  }

  ta.addEventListener('input', () => {
    if (!edit) { draft = ta.value; onDraft?.(draft); }
    sync();
  });

  go.addEventListener('click', async () => {
    const text = ta.value.trim();
    showError('');
    go.disabled = true;
    go.textContent = edit ? 'Saving…' : 'Posting…';
    dlg.lock(true);
    try {
      const {post: saved} = edit
        ? await updatePost({id: post.id, text})
        : await createPost({text, photo, streakBadge: badge});
      if (!edit) { draft = ''; onDraft?.(''); }
      dlg.lock(false);
      dlg.close();
      onDone?.(saved);
    } catch {
      dlg.lock(false);
      go.textContent = edit ? 'Save changes' : 'Post';
      showError(edit ? 'We couldn’t save that. Nothing changed. Try again.' : 'We couldn’t share that. Your draft is safe. Try again.');
      sync();
    }
  });

  sync();
  ta.focus();
  ta.setSelectionRange(ta.value.length, ta.value.length);
}
