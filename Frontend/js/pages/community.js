// Community (09): feed, composer, likes, comments, report, delete. UI only: data comes from services/community.service.js (mock for now).
import {$, $$, esc} from '../core/utils.js';
import {requireAuth, getSession} from '../core/auth.js';
import {mountSidebar} from '../components/sidebar.js';
import {toast} from '../components/toast.js';
import {openDialog} from '../components/dialog.js';
import {getFeed, likePost, addComment, createPost, deletePost, reportPost} from '../services/community.service.js';

requireAuth(); // TODO: backend: also enforce this on the server

mountSidebar('community', {user: {name: getSession()?.name || 'Alex Morgan'}});

const MAX_PHOTO = 5 * 1024 * 1024;
const REASONS = [['spam', 'Spam or ads'], ['unsafe', 'Unsafe advice'], ['harassment', 'Harassment or shaming'], ['other', 'Something else']];
const EMPTY = {
  foryou: ['Nothing here yet', 'Be the first to share a small win.'],
  following: ['You’re not following anyone yet', 'Posts from people you follow will show up here.'],
  mine: ['You haven’t posted yet', 'Share a small win above. Edit or delete your posts anytime.'],
};

let tab = 'foryou';
let posts = [];
let cursor = null;
let summary = null; // {posts, likes} for the My posts tab, from the server (the list itself is paged)
let busy = false;
let photo = null; // {file, url}
const openThreads = new Set(['p1']); // the first post starts with its comments open, like the design
const allComments = new Set();
const drafts = new Map(); // comment drafts, kept while the feed redraws

const feed = $('#cm-feed');
const initial = (name) => (name || '?').trim().charAt(0).toUpperCase();

// ---------- feed drawing ----------
function commentsHtml(p) {
  const shown = allComments.has(p.id) ? p.comments : p.comments.slice(0, 1);
  return `
    <div class="cm-thread" id="th-${esc(p.id)}">
      ${shown.map((c) => `
        <div class="cm-comment"><p class="cm-comment__who"><strong>${esc(c.author)}</strong><span>${esc(c.when)}</span></p><p>${esc(c.text)}</p></div>`).join('')}
      ${p.comments.length > shown.length ? `<button class="cm-more" type="button" data-act="all" data-id="${esc(p.id)}">View all ${p.comments.length} comments</button>` : ''}
      <form class="cm-cform" data-id="${esc(p.id)}" novalidate>
        <label class="cm-label" for="ci-${esc(p.id)}">Join the conversation</label>
        <div class="cm-cform__row">
          <input class="cm-input" id="ci-${esc(p.id)}" type="text" maxlength="300" autocomplete="off" placeholder="Write a supportive comment…" value="${esc(drafts.get(p.id) ?? '')}">
          <button class="btn cm-btn-outline cm-send" type="submit">Post</button>
        </div>
      </form>
    </div>`;
}

function postHtml(p) {
  const open = openThreads.has(p.id);
  return `
    <article class="card cm-post" data-id="${esc(p.id)}" aria-labelledby="pt-${esc(p.id)}">
      <header class="cm-post__head">
        <span class="cm-ava" aria-hidden="true">${esc(initial(p.author))}</span>
        <div><h3 id="pt-${esc(p.id)}">${esc(p.author)}</h3><p class="muted">${esc(p.when)} · ${esc(p.topic)}</p></div>
      </header>
      <p class="cm-post__text">${esc(p.text)}</p>
      ${p.image ? `<img class="cm-post__img" src="${esc(p.image.src)}" alt="${esc(p.image.alt)}" loading="lazy">` : ''}
      <div class="cm-post__bar">
        <button class="cm-pill${p.liked ? ' is-on' : ''}" type="button" data-act="like" data-id="${esc(p.id)}" aria-pressed="${p.liked}">${p.liked ? '♥' : '♡'}&nbsp; Like · ${p.likes}</button>
        <button class="cm-pill" type="button" data-act="comments" data-id="${esc(p.id)}" aria-expanded="${open}" aria-controls="th-${esc(p.id)}">Comments · ${p.comments.length}</button>
        ${p.mine
          ? `<button class="cm-pill cm-pill--quiet" type="button" data-act="delete" data-id="${esc(p.id)}">Delete</button>`
          : `<button class="cm-pill cm-pill--quiet" type="button" data-act="report" data-id="${esc(p.id)}" aria-label="Report post by ${esc(p.author)}">Report</button>`}
      </div>
      ${open ? commentsHtml(p) : ''}
    </article>`;
}

function renderFeed(focusSel) {
  const [eTitle, eText] = EMPTY[tab];
  const count = summary?.posts ?? posts.length;
  const likes = summary?.likes ?? posts.reduce((n, p) => n + p.likes, 0);
  feed.innerHTML = `
    ${tab === 'mine' && count ? `<section class="card cm-summary"><h2 class="cm-card-title">Your posts</h2><p class="muted">${count} ${count === 1 ? 'post' : 'posts'} · ${likes} ${likes === 1 ? 'like' : 'likes'}</p><p class="muted">Edit or delete them anytime.</p></section>` : ''}
    ${posts.length ? posts.map(postHtml).join('') : `<section class="card cm-empty"><h2 class="cm-card-title">${eTitle}</h2><p class="muted">${eText}</p></section>`}
    ${cursor ? '<button class="btn cm-btn-outline cm-loadmore" type="button" id="cm-more">Show more posts</button>' : ''}`;
  feed.setAttribute('aria-busy', 'false');
  if (focusSel) $(focusSel, feed)?.focus();
}

function renderLoading() {
  feed.setAttribute('aria-busy', 'true');
  feed.innerHTML = '<section class="card cm-empty" role="status"><p class="muted">Loading posts…</p></section>';
}

function renderFeedError() {
  feed.setAttribute('aria-busy', 'false');
  feed.innerHTML = `
    <section class="card cm-empty" role="alert">
      <h2 class="cm-card-title">We couldn’t load the feed</h2>
      <p class="muted">Check your connection and try again. Your draft is safe.</p>
      <button class="btn btn--primary cm-retry" type="button" id="cm-feed-retry">Try again</button>
    </section>`;
}

// ---------- loading ----------
async function loadTab(next) {
  tab = next;
  $$('#cm-tabs .tab').forEach((t) => {
    const on = t.dataset.tab === tab;
    t.classList.toggle('is-active', on);
    t.setAttribute('aria-selected', String(on));
    t.tabIndex = on ? 0 : -1;
  });
  feed.setAttribute('aria-labelledby', `tab-${tab}`);
  $('#cm-error').hidden = true;
  renderLoading();
  try {
    const page = await getFeed({tab});
    if (tab !== next) return; // the person switched tabs while this was loading
    posts = page.posts;
    cursor = page.nextCursor;
    summary = page.summary ?? null;
    renderFeed();
  } catch {
    if (tab === next) renderFeedError();
  }
}

async function loadMore() {
  if (busy) return;
  busy = true;
  const btn = $('#cm-more');
  if (btn) { btn.disabled = true; btn.textContent = 'Loading…'; }
  try {
    const page = await getFeed({tab, cursor});
    posts = posts.concat(page.posts);
    cursor = page.nextCursor;
    $('#cm-error').hidden = true;
    renderFeed();
  } catch {
    $('#cm-error').hidden = false; // the "Couldn't load more posts" card
    if (btn) { btn.disabled = false; btn.textContent = 'Show more posts'; }
  } finally {
    busy = false;
  }
}

// ---------- feed actions ----------
const find = (id) => posts.find((p) => p.id === id);

async function toggleLike(id) {
  const p = find(id);
  if (!p) return;
  const on = !p.liked;
  p.liked = on; p.likes += on ? 1 : -1; // show it at once, undo if it fails
  renderFeed(`[data-act="like"][data-id="${id}"]`);
  try {
    p.likes = (await likePost({id, on})).likes;
    renderFeed(`[data-act="like"][data-id="${id}"]`);
  } catch {
    p.liked = !on; p.likes += on ? -1 : 1;
    renderFeed(`[data-act="like"][data-id="${id}"]`);
    toast('We couldn’t save that like. Try again.');
  }
}

async function sendComment(form) {
  const id = form.dataset.id;
  const input = form.querySelector('input');
  const text = input.value.trim();
  if (!text) { input.focus(); return; }
  const btn = form.querySelector('button');
  btn.disabled = true; input.disabled = true;
  try {
    const {comment} = await addComment({postId: id, text});
    find(id).comments.push(comment);
    allComments.add(id);
    drafts.delete(id);
    renderFeed(`#ci-${id}`);
  } catch {
    btn.disabled = false; input.disabled = false; input.focus();
    toast('We couldn’t post your comment. Your text is still here.');
  }
}

function openReport(id, trigger) {
  const dlg = openDialog({trigger});
  dlg.set(`
    <h2 class="dlg__title" id="dlg-title">Report this post</h2>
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
      await reportPost({id, reason, details: dlg.el.querySelector('#rp-details').value.trim()});
      dlg.lock(false);
      dlg.close();
      toast('Report sent. Thanks for keeping the community kind.');
    } catch {
      dlg.lock(false);
      send.disabled = false; send.textContent = 'Send report';
      const err = dlg.el.querySelector('#rp-error');
      err.textContent = 'We couldn’t send that. Try again in a moment.';
      err.hidden = false;
    }
  });
}

function openDelete(id, trigger) {
  const dlg = openDialog({trigger});
  dlg.set(`
    <h2 class="dlg__title" id="dlg-title">Delete this post?</h2>
    <p class="dlg__sub">This removes it from the feed for everyone.<br>This can’t be undone.</p>
    <p class="cm-photo-err" id="dp-error" role="alert" hidden></p>
    <div class="dlg__actions"><button class="btn" type="button" data-close>Cancel</button><button class="btn btn--primary" type="button" id="dp-go">Delete post</button></div>`);
  const go = dlg.el.querySelector('#dp-go');
  go.addEventListener('click', async () => {
    go.disabled = true; go.textContent = 'Deleting…';
    dlg.lock(true);
    try {
      await deletePost({id});
      const gone = find(id);
      posts = posts.filter((p) => p.id !== id);
      if (summary && gone) { summary.posts -= 1; summary.likes -= gone.likes; }
      dlg.lock(false);
      dlg.close();
      renderFeed();
      toast('Post deleted.');
    } catch {
      dlg.lock(false);
      go.disabled = false; go.textContent = 'Delete post';
      const err = dlg.el.querySelector('#dp-error');
      err.textContent = 'We couldn’t delete it. Nothing changed. Try again.';
      err.hidden = false;
    }
  });
}

function openGuidelines(trigger) {
  const dlg = openDialog({trigger});
  dlg.set(`
    <h2 class="dlg__title" id="dlg-title">Community guidelines</h2>
    <ul class="cm-rules__list cm-rules__list--dlg">
      <li>Encourage, don’t compare.</li><li>No body shaming or unsafe advice.</li><li>Respect privacy.</li><li>Report spam or harmful content.</li>
    </ul>
    <p class="dlg__sub">Posts that break these rules can be reported. An admin will review them.</p>
    <div class="dlg__actions"><button class="btn btn--primary" type="button" data-close>Got it</button></div>`);
  // TODO: backend: if the full guidelines become a page, link to it from here instead
}

feed.addEventListener('click', (e) => {
  const b = e.target.closest('button');
  if (!b) return;
  const id = b.dataset.id;
  if (b.id === 'cm-more') loadMore();
  else if (b.id === 'cm-feed-retry') loadTab(tab);
  else if (b.dataset.act === 'like') toggleLike(id);
  else if (b.dataset.act === 'comments') {
    openThreads.has(id) ? openThreads.delete(id) : openThreads.add(id);
    renderFeed(`[data-act="comments"][data-id="${id}"]`);
  } else if (b.dataset.act === 'all') { allComments.add(id); renderFeed(`#ci-${id}`); }
  else if (b.dataset.act === 'report') openReport(id, b);
  else if (b.dataset.act === 'delete') openDelete(id, b);
});
feed.addEventListener('submit', (e) => {
  const f = e.target.closest('.cm-cform');
  if (!f) return;
  e.preventDefault();
  sendComment(f);
});
feed.addEventListener('input', (e) => {
  const f = e.target.closest('.cm-cform');
  if (f) drafts.set(f.dataset.id, e.target.value);
});

// ---------- tabs (arrow keys move between them) ----------
$('#cm-tabs').addEventListener('click', (e) => {
  const t = e.target.closest('.tab');
  if (t && t.dataset.tab !== tab) loadTab(t.dataset.tab);
});
$('#cm-tabs').addEventListener('keydown', (e) => {
  if (e.key !== 'ArrowRight' && e.key !== 'ArrowLeft') return;
  const tabs = $$('#cm-tabs .tab');
  const i = tabs.findIndex((t) => t.dataset.tab === tab);
  const next = tabs[(i + (e.key === 'ArrowRight' ? 1 : tabs.length - 1)) % tabs.length];
  next.focus();
  loadTab(next.dataset.tab);
});

// ---------- composer ----------
const text = $('#cm-text');
const share = $('#cm-share');
const fileInput = $('#cm-file');

function syncComposer() {
  text.style.height = 'auto';
  text.style.height = `${Math.min(text.scrollHeight, 200)}px`;
  share.disabled = !text.value.trim() && !photo;
  const n = text.value.length;
  const c = $('#cm-count');
  c.hidden = n < 400;
  c.textContent = `${n}/500`;
}

function showPhoto() {
  $('#cm-preview').innerHTML = photo
    ? `<figure class="cm-preview"><img src="${esc(photo.url)}" alt="Photo you added"><button class="cm-pill cm-pill--quiet" type="button" id="cm-rm-photo">Remove photo</button></figure>`
    : '';
  $('#cm-add-photo').textContent = photo ? 'Change photo' : 'Add photo';
  syncComposer();
}

function clearPhoto() {
  if (photo) URL.revokeObjectURL(photo.url);
  photo = null;
  fileInput.value = '';
  showPhoto();
}

text.addEventListener('input', syncComposer);
$('#cm-add-photo').addEventListener('click', () => fileInput.click());
$('#cm-preview').addEventListener('click', (e) => { if (e.target.id === 'cm-rm-photo') { clearPhoto(); $('#cm-add-photo').focus(); } });
fileInput.addEventListener('change', () => {
  const f = fileInput.files[0];
  const err = $('#cm-photo-err');
  err.hidden = true;
  if (!f) return;
  if (!f.type.startsWith('image/') || f.size > MAX_PHOTO) {
    err.textContent = 'Choose an image under 5 MB.';
    err.hidden = false;
    fileInput.value = '';
    return;
  }
  if (photo) URL.revokeObjectURL(photo.url);
  photo = {file: f, url: URL.createObjectURL(f)}; // TODO: backend: upload happens when the post is shared (see createPost)
  showPhoto();
});

$('#cm-form').addEventListener('submit', async (e) => {
  e.preventDefault();
  const body = text.value.trim();
  if (!body && !photo) return;
  share.disabled = true;
  share.textContent = 'Sharing…';
  try {
    const {post} = await createPost({text: body, file: photo?.file ?? null});
    text.value = '';
    photo = null; fileInput.value = ''; // the post now owns the photo link, so it is not revoked
    showPhoto();
    if (tab === 'following') toast('Shared. You’ll find it under My posts.');
    else {
      posts.unshift(post);
      if (summary) summary.posts += 1;
      renderFeed();
      toast('Your post is live. Thanks for sharing.');
    }
  } catch {
    toast('We couldn’t share that. Your draft is safe.'); // the text and photo stay in the composer
  } finally {
    share.textContent = 'Share post';
    syncComposer();
  }
});

// ---------- side cards ----------
$('#cm-guidelines').addEventListener('click', (e) => openGuidelines(e.currentTarget));
$('#cm-retry').addEventListener('click', loadMore);

// ---------- start ----------
syncComposer();
loadTab('foryou');