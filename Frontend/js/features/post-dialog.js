// Shared feature: regular posts, workout achievements and editing, in one dialog shell.
//   openPostDialog({mode: 'new', trigger, streak, streakOn, onDraft, onDone})
//   openPostDialog({mode: 'edit', post, trigger, onDone})
// `streak` = sessions in a row (0 hides the badge switch). `onDone(post)` gets the saved post. The typed text is kept as a draft if the dialog is closed.
import {esc} from '../core/utils.js';
import {openDialog} from '../components/dialog.js';
import {loadingRing} from '../components/loading.js';
import {initToggles} from '../components/toggle.js';
import {createPost, updatePost, uploadPhoto, getEligibleWorkouts, getWorkoutAchievement} from '../services/community.service.js';
import {USE_MOCK} from '../core/config.js';
import {workoutAchievementHtml, achievementFraming, achievementDuration} from '../components/workout-achievement.js';

const MAX_PHOTO = 5 * 1024 * 1024;
let draft = '';
export const getPostDraft = () => draft;

export function openPostDialog({mode = 'new', post = null, trigger, streak = 0, streakOn = false, onDraft, onDone, achievement, allowAchievements = false, context} = {}) {
  if (allowAchievements && mode === 'new' && !achievement) {
    return openCommunityComposer({trigger, streak, streakOn, onDraft, onDone});
  }
  if (achievement) return openAchievementComposer({trigger, achievement, onDone, context});
  const edit = mode === 'edit';
  const dlg = context?.dlg ?? openDialog({trigger});
  dlg.el.classList.add('dlg--post');
  let photo = context?.regular.photo ?? null;
  let upload = null;    // AbortController while a photo is uploading
  let mounted = true;
  let badge = context?.regular.badge ?? (USE_MOCK && !edit && streak > 0 && streakOn);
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
  context?.decorate('regular');

  const $ = (s) => dlg.el.querySelector(s);
  const ta = $('#pd-text');
  const go = $('#pd-go');
  const showError = (msg) => { const e = $('#pd-error'); e.textContent = msg; e.hidden = !msg; };
  const live = (msg) => { $('#pd-live').textContent = msg; };
  ta.value = edit ? post.text : context?.regular.text ?? draft;
  if (context) context.detach = () => {
    context.regular = {text: ta.value, photo, badge};
    mounted = false;
    upload?.abort();
  };

  function sync() {
    const text = ta.value.trim();
    const n = ta.value.length;
    $('#pd-count').hidden = n < 400;
    $('#pd-count').textContent = `${n}/500`;
    go.disabled = upload
      ? true
      : edit ? (!text && !post.image && !post.achievement) || text === String(post.text ?? '').trim() : !text && !photo;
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
      const res = await uploadPhoto({file, signal: mine.signal, onProgress: (p) => { if (dlg.closed || !mounted) mine.abort(); else setPct(p); }});
      upload = null;
      if (dlg.closed || !mounted) { if (res.url?.startsWith('blob:')) URL.revokeObjectURL(res.url); return; }
      photo = res;
      drawPhoto();
      $('#pd-rm').focus();
      live('Photo added.');
    } catch (err) {
      upload = null;
      if (dlg.closed || !mounted) return;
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
    context?.setBusy(true);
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
      context?.setBusy(false);
      go.textContent = edit ? 'Save changes' : 'Post';
      showError(edit ? 'We couldn’t save that. Nothing changed. Try again.' : 'We couldn’t share that. Your draft is safe. Try again.');
      sync();
    }
  });

  sync();
  ta.focus();
  ta.setSelectionRange(ta.value.length, ta.value.length);
}

function openAchievementComposer({trigger, achievement, onDone, context}) {
  const saved = context?.achievements.get(achievement.logId);
  let photo = saved?.photo ?? null, upload = null, drag = null, busy = false, mounted = true;
  let template = saved?.template ?? 'perf', framing = saved?.framing ?? achievementFraming();
  const dlg = context?.dlg ?? openDialog({trigger, onClose: () => {
    upload?.abort();
    drag = null;
    // Server uploads remain pending for existing expiry cleanup.
    if (photo?.url?.startsWith('blob:')) URL.revokeObjectURL(photo.url);
  }});
  dlg.el.classList.add('wa-dialog');
  dlg.set(`
    <h2 class="dlg__title" id="dlg-title">Share to Feed</h2>
    <div class="wa-editor">
      <div class="wa-preview" id="wa-preview" data-photo="false"></div>
      <div class="wa-controls">
        <div class="wa-row" role="group" aria-label="Template">${[['perf','Performance'],['min','Minimal'],['streak','Streak']].map(([id,label]) =>
          `<button class="btn" type="button" data-template="${id}" aria-pressed="${id === 'perf'}">${label}</button>`).join('')}</div>
        <div class="wa-row"><label class="btn wa-upload"><span id="wa-upload-label">Upload Photo</span>
          <input type="file" id="wa-file" accept="image/jpeg,image/png,image/webp" aria-label="Upload workout photo"></label>
          <button class="btn" type="button" id="wa-remove" hidden>Remove</button></div>
        <div id="wa-upload-status" role="status" aria-live="polite"></div>
        <button class="btn" type="button" id="wa-cancel-upload" hidden>Cancel upload</button>
        <div class="wa-photo-controls" id="wa-photo-controls" hidden>
          <button class="btn" type="button" id="wa-reset">Reset photo position</button>
          <p class="wa-note">Drag the photo or adjust below.</p>
          <label class="wa-slide">Horizontal<input id="wa-x" type="range" min="0" max="100" value="50"></label>
          <label class="wa-slide">Vertical<input id="wa-y" type="range" min="0" max="100" value="50"></label>
          <label class="wa-slide">Zoom<input id="wa-zoom" type="range" min="1" max="2.5" step="0.05" value="1"></label>
        </div>
        <p class="wa-error" id="wa-error" role="alert" hidden></p>
        <label for="wa-caption">Caption (optional)</label>
        <textarea class="cm-input cm-textarea cm-textarea--dlg" id="wa-caption" rows="3" maxlength="500" placeholder="What did you show up for today?"></textarea>
        <p class="cm-count" id="wa-count">0/500</p>
        <p class="wa-note">Workout activity is self-reported. Unrecorded statistics stay unavailable.</p>
      </div>
    </div>
    <div class="wa-actions"><button class="btn" type="button" id="wa-cancel" data-close>Cancel</button>
      <button class="btn btn--primary" type="button" id="wa-publish">Publish</button></div>`);
  context?.decorate('achievement');
  const $ = selector => dlg.el.querySelector(selector);
  const preview = $('#wa-preview');
  $('#wa-caption').value = saved?.caption ?? '';
  $('#wa-count').textContent = `${$('#wa-caption').value.length}/500`;
  if (context) context.detach = () => {
    context.achievements.set(achievement.logId, {photo, template, framing, caption: $('#wa-caption').value});
    mounted = false;
    drag = null;
    upload?.abort();
  };
  const error = message => { $('#wa-error').hidden = !message; $('#wa-error').textContent = message; };
  function draw() {
    preview.innerHTML = workoutAchievementHtml({version: 1, template, summary: achievement.summary, photo: framing},
      photo ? {src: photo.url, alt: 'Your workout photo'} : null);
    preview.dataset.photo = String(Boolean(photo));
    $('#wa-photo-controls').hidden = !photo;
    $('#wa-remove').hidden = !photo;
    $('#wa-upload-label').textContent = photo ? 'Change Photo' : 'Upload Photo';
    $('#wa-x').value = framing.x;
    $('#wa-y').value = framing.y;
    $('#wa-zoom').value = framing.zoom;
    dlg.el.querySelectorAll('[data-template]').forEach(button => button.setAttribute('aria-pressed', String(button.dataset.template === template)));
  }
  function sync() {
    $('#wa-publish').disabled = busy || Boolean(upload);
    $('#wa-file').disabled = busy || Boolean(upload);
    $('#wa-cancel-upload').hidden = !upload;
  }
  dlg.el.querySelectorAll('[data-template]').forEach(button => button.addEventListener('click', () => {
    if (busy) return;
    template = button.dataset.template;
    draw();
  }));
  $('#wa-caption').addEventListener('input', () => {
    $('#wa-count').textContent = `${$('#wa-caption').value.length}/500`;
  });
  for (const [id,key] of [['wa-x','x'],['wa-y','y'],['wa-zoom','zoom']]) {
    $(`#${id}`).addEventListener('input', e => {
      if (busy) return;
      framing = achievementFraming({...framing, [key]: Number(e.target.value)});
      draw();
    });
  }
  $('#wa-reset').addEventListener('click', () => {
    if (busy) return;
    drag = null; framing = achievementFraming(); draw();
  });
  $('#wa-remove').addEventListener('click', () => {
    if (busy) return;
    upload?.abort();
    if (photo?.url?.startsWith('blob:')) URL.revokeObjectURL(photo.url);
    photo = null; framing = achievementFraming(); draw();
  });
  $('#wa-file').addEventListener('change', async e => {
    const file = e.target.files[0]; e.target.value = '';
    if (!file || busy || upload) return;
    error('');
    if (!['image/jpeg','image/png','image/webp'].includes(file.type) || file.size > MAX_PHOTO) {
      error('Choose a JPEG, PNG or WebP photo under 5 MB.'); return;
    }
    const mine = new AbortController(); upload = mine;
    $('#wa-upload-status').innerHTML = `${loadingRing()}<span>Uploading photo…</span>`;
    sync();
    try {
      const uploaded = await uploadPhoto({file, signal: mine.signal});
      if (dlg.closed || !mounted || mine.signal.aborted) return;
      if (photo?.url?.startsWith('blob:')) URL.revokeObjectURL(photo.url);
      photo = uploaded; framing = achievementFraming(); draw();
      $('#wa-upload-status').textContent = 'Photo added.';
    } catch (err) {
      if (dlg.closed || !mounted) return;
      $('#wa-upload-status').textContent = err.name === 'AbortError' ? 'Upload cancelled.' : '';
      if (err.name !== 'AbortError') error('We couldn’t upload that photo. Your previous selection is kept; try again.');
    } finally {
      if (upload === mine) upload = null;
      if (!dlg.closed && mounted) sync();
    }
  });
  $('#wa-cancel-upload').addEventListener('click', () => upload?.abort());
  preview.addEventListener('pointerdown', e => {
    if (!photo || busy) return;
    preview.setPointerCapture(e.pointerId);
    drag = {x: e.clientX, y: e.clientY, startX: framing.x, startY: framing.y, width: preview.offsetWidth};
  });
  preview.addEventListener('pointermove', e => {
    if (!drag) return;
    framing = achievementFraming({...framing, x: drag.startX - (e.clientX - drag.x) * 100 / drag.width,
      y: drag.startY - (e.clientY - drag.y) * 100 / drag.width});
    draw();
  });
  preview.addEventListener('pointerup', () => { drag = null; });
  preview.addEventListener('pointercancel', () => { drag = null; });
  $('#wa-publish').addEventListener('click', async () => {
    if (busy || upload) return;
    busy = true; drag = null; error(''); dlg.lock(true); sync();
    context?.setBusy(true);
    $('#wa-cancel').disabled = true;
    $('#wa-publish').textContent = 'Publishing…';
    $('#wa-caption').disabled = true;
    try {
      const result = await createPost({text: $('#wa-caption').value.trim(), photo,
        achievement: {logId: achievement.logId, template, photo: framing}});
      if (context && result.publication?.state === 'removed') {
        busy = false; dlg.lock(false); context.setBusy(false);
        context.unavailable(achievement.logId);
        return;
      }
      dlg.lock(false); dlg.close(); onDone?.(result);
    } catch (err) {
      busy = false; dlg.lock(false);
      context?.setBusy(false);
      $('#wa-caption').disabled = false; $('#wa-cancel').disabled = false;
      $('#wa-publish').textContent = 'Publish';
      error(err.status === 409 ? 'The workout or photo is unavailable. If the photo expired, upload it again. Your draft is kept.'
        : 'We couldn’t publish. Your caption and selection are kept; retry to check whether it was already posted.');
      sync();
    }
  });
  draw(); sync();
  return dlg;
}

function openCommunityComposer(options) {
  let request = null, mode = 'regular', selected = null, rows = [], cursor = null;
  let loaded = false, loading = false, message = '', failure = false, busy = false;
  const context = {regular: {text: draft, photo: null}, achievements: new Map(), detach: null};
  const revoke = photo => { if (photo?.url?.startsWith('blob:')) URL.revokeObjectURL(photo.url); };
  const dlg = openDialog({trigger: options.trigger, onClose: () => {
    request?.abort(); context.detach?.();
    revoke(context.regular.photo);
    for (const state of context.achievements.values()) revoke(state.photo);
  }});
  context.dlg = dlg;
  context.setBusy = value => {
    busy = value;
    dlg.el.querySelectorAll('[data-post-mode], #wa-change-workout').forEach(button => { button.disabled = value; });
  };
  context.decorate = current => {
    dlg.el.querySelector('#dlg-title').insertAdjacentHTML('afterend', `
      <div class="pc-modes" role="group" aria-label="Post type">
        <button class="btn" type="button" data-post-mode="regular" aria-pressed="${current === 'regular'}">Regular Post</button>
        <button class="btn" type="button" data-post-mode="achievement" aria-pressed="${current === 'achievement'}">Workout Achievement</button>
      </div>${current === 'achievement' && selected ? '<button class="cm-link pc-change" id="wa-change-workout" type="button">Choose another workout</button>' : ''}`);
    dlg.el.querySelectorAll('[data-post-mode]').forEach(button => button.addEventListener('click', () => {
      if (button.dataset.postMode !== mode && !busy) show(button.dataset.postMode);
    }));
    dlg.el.querySelector('#wa-change-workout')?.addEventListener('click', () => {
      if (busy) return;
      context.detach?.(); context.detach = null; selected = null; show('achievement');
    });
  };
  context.unavailable = logId => {
    rows = rows.filter(row => row.logId !== logId);
    message = 'This workout was already shared. It is no longer available for a new achievement.';
    context.detach?.(); context.detach = null; selected = null; show('achievement');
  };
  function show(next) {
    context.detach?.(); context.detach = null;
    request?.abort(); request = null; loading = false;
    mode = next;
    dlg.el.classList.remove('wa-dialog', 'dlg--post', 'pc-picker');
    if (next === 'regular') {
      openPostDialog({...options, context});
    } else if (selected) {
      openAchievementComposer({...options, achievement: selected, context});
    } else {
      dlg.el.classList.add('pc-picker');
      dlg.set(`<h2 class="dlg__title" id="dlg-title">Choose a completed workout</h2>
        <p class="dlg__sub">Your completed, unshared workouts, including previous plans.</p>
        <div id="wa-list-status" class="pc-status" role="status" aria-live="polite"></div>
        <div id="wa-workouts" class="pc-workouts" role="group" aria-label="Completed workouts"></div>
        <div class="pc-list-actions" id="wa-list-actions"></div>
        <div class="dlg__actions"><button class="btn" type="button" data-close>Cancel</button></div>`);
      context.decorate('achievement');
      drawList();
      if (!loaded) void loadPage();
    }
  }
  function completionDate(summary) {
    if (!summary.completedAt) return 'Completion date not recorded';
    const date = new Date(summary.completedAt);
    if (Number.isNaN(date.getTime())) return 'Completion date not recorded';
    try {
      return date.toLocaleString(undefined, {dateStyle: 'medium', timeZone: summary.timeZone || 'UTC'})
        + (summary.timeZone ? '' : ' (UTC)');
    } catch { return date.toLocaleDateString(undefined, {timeZone: 'UTC'}) + ' (UTC)'; }
  }
  function drawList() {
    if (dlg.closed || mode !== 'achievement' || selected) return;
    const status = dlg.el.querySelector('#wa-list-status');
    status.textContent = message;
    if (loading) status.insertAdjacentHTML('beforeend', `<span id="wa-list-loading">${loadingRing()} ${rows.length ? 'Checking workouts…' : 'Loading workouts…'}</span>`);
    dlg.el.querySelector('#wa-workouts').innerHTML = rows.map(row => {
      const s = row.summary, known = value => Number.isInteger(value) && value >= 0;
      const stats = [achievementDuration(s),
        known(s.exercisesDone) && known(s.exercisesTotal) ? `${s.exercisesDone}/${s.exercisesTotal} exercises`
          : `Exercises: Not recorded${known(s.exercisesTotal) ? ` (${s.exercisesTotal} planned)` : ''}`,
        known(s.setsDone) ? `${s.setsDone} sets`
          : `Sets: Not recorded${known(s.setsTotal) ? ` (${s.setsTotal} planned)` : ''}`,
        known(s.streak) ? `${s.streak}-session streak` : 'Streak: Not recorded'].join(' · ');
      return `<button class="pc-workout" type="button" data-workout="${esc(row.logId)}" ${loading ? 'disabled' : ''}>
        <strong>${esc(s.title || 'Completed workout')}</strong><span>${esc(completionDate(s))}</span><small>${esc(stats)}</small></button>`;
    }).join('') || (loaded && !loading && !failure ? '<p class="wa-note" id="wa-list-empty">No completed, unshared workouts yet. Already-shared workouts stay excluded even if their posts were deleted.</p>' : '');
    const actions = dlg.el.querySelector('#wa-list-actions');
    actions.innerHTML = failure ? '<button class="btn" id="wa-list-retry" type="button">Try again</button>'
      : cursor && !loading ? '<button class="btn" id="wa-more" type="button">Load more</button>' : '';
    actions.querySelector('button')?.addEventListener('click', () => void loadPage());
    dlg.el.querySelectorAll('[data-workout]').forEach(button =>
      button.addEventListener('click', () => void choose(button.dataset.workout)));
  }
  async function loadPage() {
    if (loading || dlg.closed) return;
    const mine = new AbortController(); request = mine;
    loading = true; failure = false; drawList();
    try {
      const page = await getEligibleWorkouts({cursor: loaded ? cursor : null, signal: mine.signal});
      if (dlg.closed || request !== mine || mine.signal.aborted) return;
      const seen = new Set(rows.map(row => row.logId));
      rows.push(...page.items.filter(row => !seen.has(row.logId)));
      cursor = page.nextCursor; loaded = true; message = '';
    } catch (error) {
      if (dlg.closed || request !== mine || mine.signal.aborted) return;
      failure = true; message = 'We couldn’t load your workouts. Your loaded results are kept; try again.';
    } finally {
      if (request === mine && !dlg.closed) { loading = false; drawList(); }
    }
  }
  async function choose(logId) {
    if (loading || busy) return;
    const mine = new AbortController(); request = mine;
    loading = true; failure = false; message = ''; drawList();
    try {
      const value = await getWorkoutAchievement(logId, {signal: mine.signal});
      if (dlg.closed || request !== mine || mine.signal.aborted) return;
      if (value.publication.state !== 'unshared') {
        context.unavailable(logId);
        return;
      }
      selected = value;
      show('achievement');
    } catch (error) {
      if (dlg.closed || request !== mine || mine.signal.aborted) return;
      message = 'We couldn’t verify that workout. Select it again to retry.';
    } finally {
      if (request === mine && !dlg.closed) { loading = false; drawList(); }
    }
  }
  show('regular');
  return dlg;
}
