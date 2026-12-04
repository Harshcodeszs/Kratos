// Community (09): feed, New post (09b), My posts + edit (09c), delete (09d), comments view (09e), report (09f), follow and save.
// UI only: data comes from services/community.service.js (mock for now).
import {$, $$, esc} from '../core/utils.js';
import {requireAuth, getSession} from '../core/auth.js';
import {mountSidebar} from '../components/sidebar.js';
import {toast} from '../components/toast.js';
import {openDialog} from '../components/dialog.js';
import {openReportDialog} from '../features/report-dialog.js';
import {openPostDialog, getPostDraft} from '../features/post-dialog.js';
import {getFeed, getPost, likePost, followAuthor, savePost, getSavedPosts, getStreak, addComment, deleteComment, deletePost} from '../services/community.service.js';

requireAuth(); // TODO: backend: also enforce this on the server

mountSidebar('community', {user: {name: getSession()?.name || 'Alex Morgan'}});

const EMPTY = {
  foryou: ['Nothing here yet', 'Be the first to share a small win.'],
  following: ['You’re not following anyone yet', 'Follow people from For you. Their posts will show up here.'],
  mine: ['You haven’t posted yet', 'Share a small win above. Edit or delete your posts anytime.'],
};
const SUB_LIST = 'A little encouragement goes a long way.';
const SUB_POST = 'Join the conversation, keep it supportive.';

let tab = 'foryou';
let posts = [];
let cursor = null;
let summary = null;     // {posts, likes} for the My posts tab, from the server (the list itself is paged)
let busy = false;
let feedLoaded = false;
let view = 'list';      // 'list' | 'post'
let viewPost = null;    // the post open in the comments view
let returnId = null;    // the post to put focus back on when you come back to the feed
let streak = 0;
const openThreads = new Set(['p1']); // the first post starts with its comments open, like the design
const allComments = new Set();
const drafts = new Map(); // comment drafts, kept while a view redraws

const feed = $('#cm-feed');
const postBox = $('#cm-post');
const initial = (name) => (name || '?').trim().charAt(0).toUpperCase();
const find = (id) => posts.find((p) => p.id === id) ?? (viewPost?.id === id ? viewPost : null);
const sameAuthor = (aid) => [...posts, ...(viewPost && !posts.includes(viewPost) ? [viewPost] : [])].filter((p) => p.authorId === aid);
const redraw = (sel) => (view === 'post' ? renderPost(sel) : renderFeed(sel));

// ---------- shared pieces ----------
function headHtml(p, pfx = '') {
  return `
      <header class="cm-post__head">
        <span class="cm-ava" aria-hidden="true">${esc(initial(p.author))}</span>
        <div class="cm-post__who"><h3 id="pt-${pfx}${esc(p.id)}">${esc(p.author)}</h3><p class="muted">${esc(p.when)} · ${esc(p.topic)}${p.edited ? ' · Edited' : ''}</p></div>
      </header>`;
}

function bodyHtml(p) {
  return `
      <p class="cm-post__text">${esc(p.text)}</p>
      ${p.image ? `<img class="cm-post__img" src="${esc(p.image.src)}" alt="${esc(p.image.alt)}" loading="lazy">` : ''}
      ${p.streak ? `<p class="cm-badge">${Number(p.streak)}-session streak</p>` : ''}`;
}

function barHtml(p, detail) {
  const id = esc(p.id);
  const open = openThreads.has(p.id);
  return `
      <div class="cm-post__bar">
        <button class="cm-pill${p.liked ? ' is-on' : ''}" type="button" data-act="like" data-id="${id}" aria-pressed="${p.liked}">${p.liked ? '♥' : '♡'}&nbsp; Like · ${p.likes}</button>
        ${detail
          ? `<span class="cm-pill cm-pill--static">Comments · ${p.comments.length}</span>`
          : `<button class="cm-pill" type="button" data-act="comments" data-id="${id}" aria-expanded="${open}" aria-controls="th-${id}">Comments · ${p.comments.length}</button>`}
        <div class="cm-post__more">${p.mine
          ? `<button class="cm-pill cm-pill--quiet" type="button" data-act="edit" data-id="${id}">Edit</button><button class="cm-pill cm-pill--quiet" type="button" data-act="delete" data-id="${id}">Delete</button>`
          : `<button class="cm-pill cm-pill--quiet" type="button" data-act="report" data-id="${id}" aria-label="Report post by ${esc(p.author)}">Report</button>`}</div>
      </div>`;
}

// ---------- feed drawing ----------
function commentsHtml(p) {
  const shown = allComments.has(p.id) ? p.comments : p.comments.slice(0, 1);
  return `
    <div class="cm-thread" id="th-${esc(p.id)}">
      ${shown.map((c) => `
        <div class="cm-comment"><p class="cm-comment__who"><strong>${esc(c.author)}</strong><span>${esc(c.when)}</span></p><p>${esc(c.text)}</p>${c.mine ? `<button class="cm-pill cm-pill--quiet" type="button" data-act="delete-comment" data-id="${esc(p.id)}" data-cid="${esc(c.id)}">Delete comment</button>` : ''}</div>`).join('')}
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
  return `
    <article class="card cm-post" data-id="${esc(p.id)}" aria-labelledby="pt-${esc(p.id)}">
      ${headHtml(p)}${bodyHtml(p)}${barHtml(p, false)}
      ${openThreads.has(p.id) ? commentsHtml(p) : ''}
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

// ---------- comments view (09e) ----------
function commentRow(c, p) {
  return `
        <li class="cm-crow">
          <span class="cm-ava cm-ava--sm" aria-hidden="true">${esc(initial(c.author))}</span>
          <div class="cm-crow__body"><p class="cm-comment__who"><strong>${esc(c.author)}</strong><span>${esc(c.when)}</span></p><p class="cm-crow__text">${esc(c.text)}</p></div>
          ${c.mine ? `<button class="cm-pill cm-pill--quiet" type="button" data-act="delete-comment" data-id="${esc(p.id)}" data-cid="${esc(c.id)}">Delete comment</button>` : ''}
        </li>`;
}

function renderPost(focusSel) {
  const p = viewPost;
  const n = p.comments.length;
  postBox.innerHTML = `
    <article class="card cm-post cm-post--detail" aria-labelledby="pt-d${esc(p.id)}">
      ${headHtml(p, 'd')}${bodyHtml(p)}${barHtml(p, true)}
      <section class="cm-cthread" aria-labelledby="cm-ct-title">
        <h2 class="cm-card-title" id="cm-ct-title">${n} ${n === 1 ? 'comment' : 'comments'}</h2>
        ${n ? `<ul class="cm-clist">${p.comments.map((c) => commentRow(c, p)).join('')}</ul>` : '<p class="muted">No comments yet. Be the first to encourage.</p>'}
        <form class="cm-cform cm-cform--detail" data-id="${esc(p.id)}" novalidate>
          <label class="sr-only" for="cd-${esc(p.id)}">Write a supportive comment</label>
          <div class="cm-cform__row">
            <input class="cm-input" id="cd-${esc(p.id)}" type="text" maxlength="300" autocomplete="off" placeholder="Write a supportive comment…" value="${esc(drafts.get(p.id) ?? '')}">
            <button class="btn btn--primary cm-send" type="submit">Post</button>
          </div>
        </form>
      </section>
    </article>`;
  postBox.setAttribute('aria-busy', 'false');
  if (focusSel) $(focusSel, postBox)?.focus();
}

function renderPostError(id) {
  postBox.setAttribute('aria-busy', 'false');
  postBox.innerHTML = `
    <section class="card cm-empty" role="alert">
      <h2 class="cm-card-title">We couldn’t open this post</h2>
      <p class="muted">It may have been deleted, or your connection dropped.</p>
      <div class="cm-error-row"><button class="btn btn--primary cm-retry" type="button" id="cm-post-retry" data-id="${esc(id)}">Try again</button><a class="btn cm-btn-outline cm-retry" href="#feed">Back to feed</a></div>
    </section>`;
}

async function showPost(id) {
  view = 'post';
  returnId = id;
  $('#cm-list-view').hidden = true;
  $('#cm-post-view').hidden = false;
  $('#cm-back').hidden = false;
  $('#cm-sub').textContent = SUB_POST;
  postBox.setAttribute('aria-busy', 'true');
  postBox.innerHTML = '<section class="card cm-empty" role="status"><p class="muted">Loading post…</p></section>';
  try {
    const {post} = await getPost({id});
    if (view !== 'post' || returnId !== id) return; // the person went somewhere else while this loaded
    const existing = posts.find((p) => p.id === id);
    viewPost = existing ? Object.assign(existing, post) : post; // same object as the feed, so both views stay in step
    renderPost();
    $('#cm-back').focus();
  } catch {
    if (view === 'post' && returnId === id) renderPostError(id);
  }
}

function showList() {
  const from = view;
  view = 'list';
  viewPost = null;
  $('#cm-list-view').hidden = false;
  $('#cm-post-view').hidden = true;
  $('#cm-back').hidden = true;
  $('#cm-sub').textContent = SUB_LIST;
  if (!feedLoaded) loadTab(tab);
  else if (from === 'post') { renderFeed(returnId ? `[data-act="comments"][data-id="${returnId}"]` : null); loadSaved(); }
}

function route() {
  const m = /^#post-(.+)$/.exec(location.hash);
  if (m) showPost(decodeURIComponent(m[1])); else showList();
}

// ---------- loading ----------
async function loadTab(next) {
  tab = next;
  feedLoaded = true;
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

async function loadSaved() {
  const box = $('#cm-saved-body');
  try {
    const {count, posts: list} = await getSavedPosts();
    box.innerHTML = list.length
      ? `<ul class="cm-saved__list">${list.map((s) => `<li><button class="cm-saved__item" type="button" data-act="open" data-id="${esc(s.id)}"><strong>${esc(s.author)}</strong><span>${esc(s.text)}</span></button></li>`).join('')}</ul>${count > list.length ? `<p class="cm-side__text">+ ${count - list.length} more saved</p>` : ''}`
      : '<p class="cm-side__text">No saved posts yet. Save helpful ideas to find them here later.</p>';
  } catch {
    box.innerHTML = '<p class="cm-side__text">We couldn’t load your saved posts. Reload the page to try again.</p>';
  }
}

async function loadStreak() {
  try {
    streak = (await getStreak()).current || 0;
  } catch {
    streak = 0; // no streak card, and no badge switch in the dialog
  }
  $('#cm-streak').hidden = streak < 1;
  $('#cm-streak-text').textContent = `${streak} ${streak === 1 ? 'session' : 'sessions'} in a row. Nice work.`;
}

// ---------- actions ----------
async function toggleLike(id) {
  const p = find(id);
  if (!p) return;
  const sel = `[data-act="like"][data-id="${id}"]`;
  const on = !p.liked;
  p.liked = on; p.likes += on ? 1 : -1; // show it at once, undo if it fails
  redraw(sel);
  try {
    p.likes = (await likePost({id, on})).likes;
    redraw(sel);
  } catch {
    p.liked = !on; p.likes += on ? -1 : 1;
    redraw(sel);
    toast('We couldn’t save that like. Try again.');
  }
}

async function toggleSave(id) {
  const p = find(id);
  if (!p) return;
  const sel = `[data-act="save"][data-id="${id}"]`;
  const on = !p.saved;
  p.saved = on;
  redraw(sel);
  try {
    await savePost({id, on});
    loadSaved();
    toast(on ? 'Saved. Find it under Your saved posts.' : 'Removed from your saved posts.');
  } catch {
    p.saved = !on;
    redraw(sel);
    toast('We couldn’t save that. Try again.');
  }
}

async function toggleFollow(id) {
  const p = find(id);
  if (!p) return;
  const {authorId, author} = p;
  const on = !p.following;
  const before = posts;
  const set = (v) => sameAuthor(authorId).forEach((x) => { x.following = v; });
  set(on);
  const leaving = !on && tab === 'following' && view === 'list'; // unfollowed on the Following tab: their posts leave the list
  if (leaving) posts = posts.filter((x) => x.authorId !== authorId);
  redraw(leaving ? null : `[data-act="follow"][data-id="${id}"]`);
  if (leaving) feed.focus();
  try {
    await followAuthor({authorId, on});
    if (on) toast(`You’re following ${author}. Their posts show under Following.`);
    else toast(`You unfollowed ${author}.`, 6000, {
      label: 'Undo',
      onClick: () => followAuthor({authorId, on: true})
        .then(() => { if (tab === 'following' && view === 'list') loadTab('following'); else { set(true); redraw(); } })
        .catch(() => toast('We couldn’t undo that. Try again.')),
    });
  } catch {
    set(!on);
    posts = before;
    redraw(`[data-act="follow"][data-id="${id}"]`);
    toast('We couldn’t update that. Try again.');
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
    redraw(view === 'post' ? `#cd-${id}` : `#ci-${id}`);
  } catch {
    btn.disabled = false; input.disabled = false; input.focus();
    toast('We couldn’t post your comment. Your text is still here.');
  }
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
      toast('Post deleted.');
      if (view === 'post') { viewPost = null; returnId = null; location.hash = '#feed'; } else renderFeed();
      loadSaved();
    } catch {
      dlg.lock(false);
      go.disabled = false; go.textContent = 'Delete post';
      const err = dlg.el.querySelector('#dp-error');
      err.textContent = 'We couldn’t delete it. Nothing changed. Try again.';
      err.hidden = false;
    }
  });
}

function openDeleteComment(postId, commentId, trigger) {
  const dlg = openDialog({trigger});
  dlg.set(`
    <h2 class="dlg__title" id="dlg-title">Delete your comment?</h2>
    <p class="dlg__sub">This removes your comment from the conversation.</p>
    <p class="cm-photo-err" id="dc-error" role="alert" hidden></p>
    <div class="dlg__actions"><button class="btn" type="button" data-close>Cancel</button><button class="btn btn--primary" type="button" id="dc-go">Delete comment</button></div>`);
  dlg.el.querySelector('#dc-go').addEventListener('click', async (e) => {
    const btn = e.currentTarget;
    btn.disabled = true;
    dlg.lock(true);
    try {
      await deleteComment({postId, commentId});
      const post = find(postId);
      if (post) post.comments = post.comments.filter((c) => c.id !== commentId);
      dlg.lock(false);
      dlg.close();
      redraw();
      toast('Comment deleted.');
    } catch {
      dlg.lock(false);
      btn.disabled = false;
      const error = dlg.el.querySelector('#dc-error');
      error.textContent = 'We couldn’t delete your comment. Try again.';
      error.hidden = false;
    }
  });
}

function openEdit(id, trigger) {
  const p = find(id);
  if (!p) return;
  openPostDialog({
    mode: 'edit', post: p, trigger,
    onDone: (saved) => { p.text = saved.text; p.edited = true; redraw(`[data-act="edit"][data-id="${id}"]`); loadSaved(); toast('Post updated.'); },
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

// ---------- one click handler for every button that acts on a post ----------
function onClick(e) {
  const b = e.target.closest('button');
  if (!b) return;
  const id = b.dataset.id;
  if (b.id === 'cm-more') loadMore();
  else if (b.id === 'cm-feed-retry') loadTab(tab);
  else if (b.id === 'cm-post-retry') showPost(id);
  else if (b.dataset.act === 'like') toggleLike(id);
  else if (b.dataset.act === 'save') toggleSave(id);
  else if (b.dataset.act === 'follow') toggleFollow(id);
  else if (b.dataset.act === 'comments') {
    openThreads.has(id) ? openThreads.delete(id) : openThreads.add(id);
    renderFeed(`[data-act="comments"][data-id="${id}"]`);
  } else if (b.dataset.act === 'all' || b.dataset.act === 'open') location.hash = `#post-${encodeURIComponent(id)}`;
  else if (b.dataset.act === 'report') openReportDialog({trigger: b, id});
  else if (b.dataset.act === 'delete-comment') openDeleteComment(id, b.dataset.cid, b);
  else if (b.dataset.act === 'edit') openEdit(id, b);
  else if (b.dataset.act === 'delete') openDelete(id, b);
}
function onSubmit(e) {
  const f = e.target.closest('.cm-cform');
  if (!f) return;
  e.preventDefault();
  sendComment(f);
}
function onInput(e) {
  const f = e.target.closest('.cm-cform');
  if (f) drafts.set(f.dataset.id, e.target.value);
}
[feed, postBox].forEach((box) => {
  box.addEventListener('click', onClick);
  box.addEventListener('submit', onSubmit);
  box.addEventListener('input', onInput);
});
$('#cm-saved-body').addEventListener('click', onClick);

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

// ---------- composer: only opens the New post dialog (09b) ----------
const launch = $('#cm-launch');
const PLACEHOLDER = launch.textContent;
function syncLaunch(text = getPostDraft()) {
  launch.textContent = text.trim() || PLACEHOLDER;
  launch.classList.toggle('has-draft', !!text.trim());
}

function openComposer(trigger, {streakOn = false} = {}) {
  openPostDialog({
    mode: 'new', trigger, streak, streakOn,
    onDraft: syncLaunch,
    onDone: (post) => {
      syncLaunch('');
      if (tab === 'following') toast('Shared. You’ll find it under My posts.');
      else {
        posts.unshift(post);
        if (summary) summary.posts += 1;
        renderFeed();
        toast('Your post is live. Thanks for sharing.');
      }
    },
  });
}
launch.addEventListener('click', () => openComposer(launch));
$('#cm-add-photo').addEventListener('click', (e) => openComposer(e.currentTarget));
$('#cm-share').addEventListener('click', (e) => openComposer(e.currentTarget));
$('#cm-streak-share').addEventListener('click', (e) => openComposer(e.currentTarget, {streakOn: true}));

// ---------- side cards ----------
$('#cm-guidelines').addEventListener('click', (e) => openGuidelines(e.currentTarget));
$('#cm-retry').addEventListener('click', loadMore);

// ---------- start ----------
syncLaunch();
loadSaved();
loadStreak();
window.addEventListener('hashchange', route);
route();
