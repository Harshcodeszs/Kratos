// Athlete profile page: banner, picture, name, bio, "Working out for...", followers and following, then the member's posts.
// Own profile: profile.html (or ?id=<your id>). Other members use the same layout in read-only mode.
// Data comes from services/community.service.js (getMemberProfile, toggleFollowUser, likePost, addComment) and services/profile.service.js (updateMyProfile, uploadAvatar).
import {$, esc} from '../core/utils.js';
import {USE_MOCK} from '../core/config.js';
import {requireAuth, getSession} from '../core/auth.js';
import {mountSidebar} from '../components/sidebar.js';
import {toast} from '../components/toast.js';
import {openDialog} from '../components/dialog.js';
import {avatarHtml} from '../core/avatar.js';
import {openPostDialog} from '../features/post-dialog.js';
import {workoutAchievementHtml} from '../components/workout-achievement.js';
import {
  getMemberProfile,
  getMyCommunityProfilePosts,
  toggleFollowUser,
  likePost,
    addComment,
  updatePost,
  deletePost
} from '../services/community.service.js';
import {getPublicProfile, updateMyProfile, uploadAvatar, coverCssOf, isCoverValid, tenureOf, COVER_PRESETS, BIO_MAX, AVATAR_TYPES} from '../services/profile.service.js';

requireAuth();

const me = USE_MOCK ? await getPublicProfile() : getSession() ?? {};
const requestedId = new URLSearchParams(location.search).get('id');
const profileId = requestedId === null ? me.id : USE_MOCK ? requestedId || me.id : requestedId.toLowerCase();
const isOwn = profileId === me.id;
const readOnlyMember = !USE_MOCK && !isOwn;
const MEMBER_ID = /^[\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12}$/i;
mountSidebar(isOwn ? 'view-profile' : 'community', {user: {name: getSession()?.name || me.name}});

const root = $('#ap');
let profile = null;
let memberCursor = null;
let memberRequest = 0;
const openThreads = new Set();
const pendingLikes = new Set();
const pendingComments = new Set();
const drafts = new Map(); // comment drafts, kept while the list redraws

const MONTH_NAMES = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
const href = (id) => `profile.html?id=${encodeURIComponent(id)}`;
const plural = (n, w) => `${n} ${w}${n === 1 ? '' : 's'}`;

function memberSessionCurrent() {
  if (me.id && getSession()?.id === me.id) return true;
  profile = null;
  root.innerHTML = '';
  location.replace(getSession()?.id ? href(profileId) : '../auth/login.html');
  return false;
}

const memberUnavailable = error => error?.status === 404;

// ---------- loading ----------
async function load({silent = false} = {}) {
  if (!USE_MOCK && !me.id) return;
  if (readOnlyMember && !memberSessionCurrent()) return;
  const request = readOnlyMember ? ++memberRequest : null;
  if (!silent) {
    root.setAttribute('aria-busy', 'true');
    root.innerHTML = '<p class="ap-state" role="status">Loading profile…</p>';
  }
  try {
    if (USE_MOCK) {
      profile = (await getMemberProfile(profileId)).profile;
    } else if (readOnlyMember) {
      if (!MEMBER_ID.test(profileId)) {
        renderError(true);
        return;
      }
      const result = await getMemberProfile(profileId);
      if (request !== memberRequest || !memberSessionCurrent()) return;
      profile = {...result.profile, mine: false};
      memberCursor = result.nextCursor;
    } else {
      profile = await getPublicProfile();
      const result = await getMyCommunityProfilePosts();
      const formatDate = value => {
        const date = new Date(value);
        return Number.isNaN(date.getTime()) ? 'Recently' : date.toLocaleDateString();
      };

      profile.postCount = result.postCount;
      profile.posts = result.posts.map(p => ({
        id: p.id,
        author: profile.name,
        authorAvatar: profile.avatar,
        when: formatDate(p.createdAt),
        topic: 'Community',
        text: p.caption || '',
        image: p.image ?? null,
        imagePath: p.imagePath,
        streak: p.streak,
        achievement: p.achievement,
        edited: p.edited,
        likes: p.likes,
        liked: p.liked,
        mine: true,
        comments: (p.comments || []).map(c => ({
          id: c.id,
          authorId: c.authorId,
          author: c.author,
          text: c.text,
          when: formatDate(c.createdAt),
        })),
      }));
    }
    document.title = `${profile.name} · Kratos`;
    render();
  } catch (err) {
    if (readOnlyMember) {
      if (request !== memberRequest || !memberSessionCurrent()) return;
      profile = null;
      memberCursor = null;
      renderError(memberUnavailable(err));
      return;
    }
    if (silent) { toast('We couldn’t refresh this profile.'); return; }
    renderError(err?.message === 'NOT_FOUND');
  } finally {
    if (!readOnlyMember || request === memberRequest) root.setAttribute('aria-busy', 'false');
  }
}

function renderError(notFound) {
  document.title = 'Profile · Kratos';
  root.innerHTML = `
    <div class="card ap-empty" role="alert">
      <h1 class="ap-empty__title">${notFound ? 'We couldn’t find that member' : 'We couldn’t load this profile'}</h1>
      <p class="muted">${notFound ? 'They may have left the community, or the link is wrong.' : 'Check your connection and try again.'}</p>
      <div class="ap-actions ap-actions--center">
        <a class="btn ap-btn" href="${USE_MOCK || readOnlyMember ? 'community.html' : 'profile-settings.html'}">Back to ${USE_MOCK || readOnlyMember ? 'community' : 'settings'}</a>
        ${notFound ? '' : '<button class="btn btn--primary ap-btn" type="button" id="ap-retry">Try again</button>'}
      </div>
    </div>`;
  $('#ap-retry')?.addEventListener('click', () => load());
}

// ---------- the profile header ----------
function heroHtml(p) {
  const t = p.tenure;
  const tenure = t
    ? `<p class="ap-tenure">Working out for ${esc(t.duration)} · ${esc(t.label)}</p>`
    : (p.mine ? '<p class="ap-tenure ap-tenure--empty">Add when you started working out</p>' : '');
  const actions = p.mine
    ? '<button class="btn btn--primary ap-btn" type="button" id="ap-edit">Edit profile</button><a class="btn ap-btn" href="profile-settings.html">Account settings</a>'
    : USE_MOCK ? `<button class="btn ap-btn${p.isFollowing ? '' : ' btn--primary'}" type="button" id="ap-follow" aria-pressed="${p.isFollowing}" aria-label="Follow ${esc(p.name)}">${p.isFollowing ? 'Following' : 'Follow'}</button>` : '';
  return `
    ${p.mine ? '' : '<a class="ap-back" href="community.html"><span aria-hidden="true">←</span> Community</a>'}
    <section class="card ap-hero" aria-labelledby="ap-name">
      <div class="ap-cover" id="ap-cover" aria-hidden="true"></div>
      <div class="ap-body">
        ${avatarHtml({name: p.name, src: p.avatar, className: 'ap-ava', max: 2})}
        <div class="ap-id"><h1 id="ap-name">${esc(p.name)}</h1>${tenure}</div>
        ${actions ? `<div class="ap-actions">${actions}</div>` : ''}
        <p class="ap-bio${p.bio ? '' : ' is-empty'}">${p.bio ? esc(p.bio) : (p.mine ? 'Add a short bio so people know who you are.' : 'No bio yet.')}</p>
        ${USE_MOCK ? `<ul class="ap-stats" aria-label="Profile numbers">
          <li class="ap-stat"><strong>${Number(p.postCount)}</strong> ${p.postCount === 1 ? 'post' : 'posts'}</li>
          <li class="ap-stat"><button class="ap-stat-btn" type="button" id="ap-followers" aria-haspopup="dialog"><strong aria-live="polite">${Number(p.followerCount)}</strong> ${p.followerCount === 1 ? 'follower' : 'followers'}</button></li>
          <li class="ap-stat"><button class="ap-stat-btn" type="button" id="ap-following" aria-haspopup="dialog"><strong>${Number(p.followingCount)}</strong> following</button></li>
        </ul>` : readOnlyMember ? `<p class="ap-stats ap-stat">${plural(Number(p.postCount), 'post')}</p>` : ''}
      </div>
    </section>`;
}

function render(focusSel) {
  root.innerHTML = `<div id="ap-hero">${heroHtml(profile)}</div>
    <section class="ap-feed" aria-labelledby="ap-feed-title">
  <div class="ap-feed__header">
  <h2 class="ap-feed__title" id="ap-feed-title"${readOnlyMember ? ' tabindex="-1"' : ''}>
    ${profile.mine ? 'Your posts' : `Posts by ${esc(profile.name)}`}
  </h2>
  ${profile.mine ? '<button class="btn btn--primary ap-btn" type="button" id="ap-new-post">+ Create post</button>' : ''}
</div>
  <div class="ap-posts" id="ap-posts"></div>
  ${readOnlyMember ? '<div class="ap-actions" id="ap-member-pagination"></div><p id="ap-member-page-status" class="muted" role="status"></p>' : ''}
</section>`;
  paintCover();
  renderPosts();
  if (readOnlyMember) renderMemberPagination();

    const openComposer = (event) => {
    openPostDialog({
      mode: 'new',
      trigger: event.currentTarget,
      streak: 0,
      streakOn: false,
      onDone: () => load(),
    });
  };

  $('#ap-new-post')?.addEventListener('click', openComposer);
  $('#ap-create-post')?.addEventListener('click', openComposer);
  if (focusSel) $(focusSel)?.focus();
}

function renderMemberPagination() {
  $('#ap-member-pagination').innerHTML = memberCursor
    ? '<button class="btn ap-btn" id="ap-member-more" type="button">Load more posts</button>' : '';
  $('#ap-member-more')?.addEventListener('click', loadMoreMemberPosts);
}

async function loadMoreMemberPosts({currentTarget: button}) {
  if (button.disabled || !memberCursor || !memberSessionCurrent()) return;
  const request = memberRequest;
  button.disabled = true;
  button.textContent = 'Loading posts…';
  const status = $('#ap-member-page-status');
  status.textContent = 'Loading more posts…';
  try {
    const result = await getMemberProfile(profileId, {cursor: memberCursor});
    if (request !== memberRequest || !memberSessionCurrent()) return;
    const seen = new Set(profile.posts.map(post => post.id));
    const added = result.profile.posts.filter(post => !seen.has(post.id));
    profile.posts.push(...added);
    memberCursor = result.nextCursor;
    renderPosts();
    renderMemberPagination();
    status.textContent = added.length ? `${plural(added.length, 'more post')} loaded.` : 'No more posts.';
    (added.length ? $(`#ap-post-link-${added[0].id}`) : $('#ap-feed-title'))?.focus();
  } catch (error) {
    if (request !== memberRequest || !memberSessionCurrent()) return;
    if (memberUnavailable(error) || error?.status === 401 || error?.status === 403) {
      profile = null;
      memberCursor = null;
      renderError(memberUnavailable(error));
      return;
    }
    status.textContent = 'We couldn’t load more posts. Try again.';
    button.textContent = 'Retry loading posts';
    button.disabled = false;
    button.focus();
  }
}
/** The banner. The CSS value comes from the service (a preset or a checked image link) and is set as a custom property, never written into HTML. */
function paintCover() {
  $('#ap-cover')?.style.setProperty('--ap-cover', profile.coverCss);
}
function renderHero(focusSel) {
  $('#ap-hero').innerHTML = heroHtml(profile);
  paintCover();
  if (focusSel) $(focusSel)?.focus();
}

// ---------- follow ----------
let followBusy = false;
async function onFollow() {
  if (followBusy) return; // a second click while the first is still saving does nothing
  followBusy = true;
  const on = !profile.isFollowing;
  const before = {isFollowing: profile.isFollowing, followerCount: profile.followerCount, followerIds: profile.followerIds, followers: profile.followers};
  // show it at once (the number changes right away), undo if it fails
  profile.isFollowing = on;
  profile.followerCount += on ? 1 : -1;
  renderHero('#ap-follow');
  try {
    const res = await toggleFollowUser(profile.id);
    profile.isFollowing = res.isFollowing;
    profile.followerCount = res.followerCount;
    profile.followerIds = res.followerIds;
    profile.followers = res.isFollowing
      ? [...profile.followers.filter((m) => m.id !== me.id), {id: me.id, name: me.name, avatar: me.avatar, isFollowing: false}]
      : profile.followers.filter((m) => m.id !== me.id);
    renderHero('#ap-follow');
    toast(res.isFollowing ? `You’re following ${profile.name}.` : `You unfollowed ${profile.name}.`);
  } catch {
    Object.assign(profile, before);
    renderHero('#ap-follow');
    toast('We couldn’t update that. Try again.');
  } finally {
    followBusy = false;
  }
}

// ---------- followers / following list ----------
function openPeople(kind, trigger) {
  let current = kind; // 'followers' | 'following'
  let dirty = false;  // a follow changed inside the window: refresh the page behind it when it closes
  const back = () => $(`#ap-${current}`)?.focus();
  // The window calls trigger.focus() whenever it closes (Esc, outside click, Close), so this is where we refresh and return focus.
  const dlg = openDialog({trigger: {focus: () => { if (dirty) load({silent: true}).then(back); else back(); }}});
  dlg.el.classList.add('ap-dlg');

  const rows = () => (current === 'followers' ? profile.followers : profile.following);
  const rowHtml = (m) => `
    <li class="ap-person">
      <a class="ap-person__link" href="${esc(href(m.id))}">${avatarHtml({name: m.name, src: m.avatar, className: 'cm-ava', max: 1})}<span class="ap-person__name">${esc(m.name)}</span></a>
      ${m.id === me.id ? '<span class="ap-person__you">You</span>'
        : `<button class="cm-pill ap-person__btn${m.isFollowing ? ' is-on' : ''}" type="button" data-pid="${esc(m.id)}" aria-pressed="${m.isFollowing}" aria-label="Follow ${esc(m.name)}">${m.isFollowing ? 'Following' : 'Follow'}</button>`}
    </li>`;
  const paint = (focusSel) => {
    const list = rows();
    dlg.set(`
      <h2 class="dlg__title" id="dlg-title">${profile.mine ? 'Your people' : `${esc(profile.name)}’s people`}</h2>
      <div class="ap-seg" role="group" aria-label="Show">
        <button class="ap-seg__btn" type="button" data-kind="followers" aria-pressed="${current === 'followers'}">Followers · ${profile.followers.length}</button>
        <button class="ap-seg__btn" type="button" data-kind="following" aria-pressed="${current === 'following'}">Following · ${profile.following.length}</button>
      </div>
      ${list.length
        ? `<ul class="ap-people">${list.map(rowHtml).join('')}</ul>`
        : `<p class="ap-people__empty">${current === 'followers' ? 'No followers yet.' : 'Not following anyone yet.'}</p>`}
      <div class="dlg__actions ap-dlg__actions"><button class="btn btn--primary" type="button" data-close>Close</button></div>`);
    dlg.el.querySelectorAll('[data-kind]').forEach((b) => b.addEventListener('click', () => { current = b.dataset.kind; paint(`[data-kind="${current}"]`); }));
    dlg.el.querySelectorAll('[data-pid]').forEach((b) => b.addEventListener('click', () => toggleRow(b.dataset.pid)));
    if (focusSel) dlg.el.querySelector(focusSel)?.focus();
  };
  async function toggleRow(id) {
    const btn = dlg.el.querySelector(`[data-pid="${CSS.escape(id)}"]`);
    btn.disabled = true;
    try {
      const res = await toggleFollowUser(id);
      [...profile.followers, ...profile.following].forEach((m) => { if (m.id === id) m.isFollowing = res.isFollowing; });
      dirty = true;
      paint(`[data-pid="${CSS.escape(id)}"]`);
    } catch {
      btn.disabled = false;
      toast('We couldn’t update that. Try again.');
    }
  }
  paint();
  dlg.el.querySelector(`[data-kind="${current}"]`)?.focus();
}

// ---------- edit profile (own profile only) ----------
function sinceSelects(since) {
  const [y, m] = since ? since.split('-') : ['', ''];
  const thisYear = new Date().getFullYear();
  const years = Array.from({length: 61}, (_, i) => String(thisYear - i));
  if (y && !years.includes(y)) years.push(y);
  return `<select class="input" id="ep-month" aria-label="Month" autocomplete="off"><option value="">Month</option>${MONTH_NAMES.map((n, i) => { const v = String(i + 1).padStart(2, '0'); return `<option value="${v}"${m === v ? ' selected' : ''}>${n}</option>`; }).join('')}</select>
          <select class="input" id="ep-year" aria-label="Year" autocomplete="off"><option value="">Year</option>${years.map((v) => `<option value="${v}"${y === v ? ' selected' : ''}>${v}</option>`).join('')}</select>`;
}

function openEdit(trigger) {
  const draft = {avatar: profile.avatar, avatarPath: profile.avatarPath, coverBg: profile.coverBg};
  const isPreset = (v) => !!v && Object.hasOwn(COVER_PRESETS, v);
  const dlg = openDialog({trigger: {focus: () => $('#ap-edit')?.focus()}});
  dlg.el.classList.add('ap-dlg');
  dlg.set(`
    <h2 class="dlg__title" id="dlg-title">Edit profile</h2>
    <p class="dlg__sub">Your name and email are in Account settings.</p>
    <form id="ep-form" novalidate>
      <div class="ap-cover ap-cover--mini" id="ep-cover" aria-hidden="true"></div>

      <div class="field pf-field">
        <span class="pf-label" id="ep-cover-label">Banner</span>
        <div class="ap-swatches" role="group" aria-labelledby="ep-cover-label">
          ${Object.entries(COVER_PRESETS).map(([key, v]) => `<button class="ap-swatch" type="button" data-preset="${esc(key)}" aria-pressed="false" aria-label="${esc(v.label)}" title="${esc(v.label)}"></button>`).join('')}
        </div>
        ${USE_MOCK ? `<label for="ep-url">Or use an image link</label>
        <input class="input" id="ep-url" type="url" inputmode="url" autocomplete="off" placeholder="https://…" value="${isPreset(profile.coverBg) || !profile.coverBg ? '' : esc(profile.coverBg)}" aria-describedby="ep-cover-err">` : ''}
        <p class="pf-err" id="ep-cover-err" role="alert" hidden></p>
      </div>

      <div class="pf-photo">
        <span id="ep-ava">${avatarHtml({name: profile.name, src: draft.avatar, className: 'pf-ava'})}</span>
        <div class="pf-photo__side">
          <div class="pf-photo__btns">
            <button class="btn pf-btn pf-btn--outline pf-btn--sm" type="button" id="ep-photo-btn">${draft.avatar ? 'Change photo' : 'Add photo'}</button>
            <button class="pf-link" type="button" id="ep-photo-remove"${draft.avatar ? '' : ' hidden'}>Remove</button>
          </div>
          <p class="pf-hint" id="ep-photo-hint" aria-live="polite">JPG, PNG, WebP or GIF, up to 5 MB.</p>
          <p class="pf-err" id="ep-photo-err" role="alert" hidden></p>
        </div>
        <input type="file" id="ep-photo" accept="${AVATAR_TYPES.join(',')}" hidden>
      </div>

      <div class="field pf-field">
        <label for="ep-bio">Bio</label>
        <textarea class="input" id="ep-bio" rows="3" maxlength="${BIO_MAX}" placeholder="A short line about you and your training" aria-describedby="ep-bio-count ep-bio-err">${esc(profile.bio)}</textarea>
        <p class="pf-hint pf-count" id="ep-bio-count">${profile.bio.length}/${BIO_MAX}</p>
        <p class="pf-err" id="ep-bio-err" role="alert" hidden></p>
      </div>

      <div class="field pf-field">
        <span class="pf-label" id="ep-since-label">Working out since</span>
        <div class="pf-since" role="group" aria-labelledby="ep-since-label" aria-describedby="ep-since-hint ep-since-err">${sinceSelects(profile.trainingSince)}</div>
        <p class="pf-hint" id="ep-since-hint" aria-live="polite">${profile.tenure ? `That’s ${esc(profile.tenure.duration)} of training.` : 'Optional. Pick the month you started.'}</p>
        <p class="pf-err" id="ep-since-err" role="alert" hidden></p>
      </div>

      <div class="dlg__actions"><button class="btn" type="button" data-close>Cancel</button><button class="btn btn--primary" type="submit" id="ep-save">Save changes</button></div>
    </form>`);
  const el = dlg.el;
  const q = (s) => el.querySelector(s);
  const setErr = (id, msg) => { const e = q(`#${id}`); e.textContent = msg || ''; e.hidden = !msg; };

  // --- banner: presets and an image link ---
  const syncCover = () => {
    q('#ep-cover').style.setProperty('--ap-cover', coverCssOf(draft.coverBg));
    el.querySelectorAll('[data-preset]').forEach((b) => {
      b.setAttribute('aria-pressed', String(draft.coverBg === b.dataset.preset || (!draft.coverBg && b.dataset.preset === 'crimson-glow')));
      b.style.setProperty('--ap-cover', COVER_PRESETS[b.dataset.preset].css);
    });
  };
  el.querySelectorAll('[data-preset]').forEach((b) => b.addEventListener('click', () => { draft.coverBg = b.dataset.preset; if (USE_MOCK) q('#ep-url').value = ''; setErr('ep-cover-err', ''); syncCover(); }));
  if (USE_MOCK) q('#ep-url').addEventListener('input', (e) => {
    const v = e.target.value.trim();
    setErr('ep-cover-err', '');
    draft.coverBg = v || (isPreset(profile.coverBg) ? profile.coverBg : null);
    syncCover();
  });
  syncCover();

  // --- picture ---
  const syncAvatar = () => {
    q('#ep-ava').innerHTML = avatarHtml({name: profile.name, src: draft.avatar, className: 'pf-ava'});
    q('#ep-photo-btn').textContent = draft.avatar ? 'Change photo' : 'Add photo';
    q('#ep-photo-remove').hidden = !draft.avatar;
  };
  q('#ep-photo-btn').addEventListener('click', () => q('#ep-photo').click());
  q('#ep-photo-remove').addEventListener('click', () => { draft.avatar = null; draft.avatarPath = null; setErr('ep-photo-err', ''); syncAvatar(); q('#ep-photo-hint').textContent = 'Photo removed. Choose Save changes to keep this.'; q('#ep-photo-btn').focus(); });
  q('#ep-photo').addEventListener('change', async (e) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setErr('ep-photo-err', '');
    const btn = q('#ep-photo-btn'), rm = q('#ep-photo-remove'), hint = q('#ep-photo-hint');
    btn.disabled = true; rm.disabled = true;
    hint.textContent = 'Uploading…';
    try {
      const {url, path} = await uploadAvatar({file});
      draft.avatar = url;
      if (!USE_MOCK) draft.avatarPath = path;
      syncAvatar();
      hint.textContent = 'Photo ready. Choose Save changes to keep it.';
    } catch (err) {
      hint.textContent = 'JPG, PNG, WebP or GIF, up to 5 MB.';
      setErr('ep-photo-err', err?.code === 'INVALID_TYPE' ? 'Use a JPG, PNG, WebP or GIF image.' : err?.code === 'TOO_LARGE' ? 'That photo is over 5 MB. Choose a smaller one.' : 'We couldn’t upload that photo. Try again in a moment.');
    } finally {
      btn.disabled = false; rm.disabled = false;
      btn.focus();
    }
  });

  // --- bio and tenure ---
  const readSince = () => { const m = q('#ep-month').value, y = q('#ep-year').value; return {m, y, since: m && y ? `${y}-${m}` : null}; };
  const syncSince = () => {
    const {since} = readSince();
    const t = tenureOf(since);
    q('#ep-since-hint').textContent = since ? (t ? `That’s ${t.duration} of training.` : 'That month hasn’t started yet.') : 'Optional. Pick the month you started.';
  };
  q('#ep-bio').addEventListener('input', (e) => { setErr('ep-bio-err', ''); q('#ep-bio-count').textContent = `${e.target.value.length}/${BIO_MAX}`; });
  ['#ep-month', '#ep-year'].forEach((s) => q(s).addEventListener('change', () => { setErr('ep-since-err', ''); syncSince(); }));

  // --- save ---
  q('#ep-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    ['ep-cover-err', 'ep-photo-err', 'ep-bio-err', 'ep-since-err'].forEach((id) => setErr(id, ''));
    const bio = q('#ep-bio').value.trim();
    const {m, y, since} = readSince();
    if (!!m !== !!y) { setErr('ep-since-err', 'Pick a month and a year, or leave both empty.'); (m ? q('#ep-year') : q('#ep-month')).focus(); return; }
    if (draft.coverBg && !isCoverValid(draft.coverBg)) { setErr('ep-cover-err', 'Pick one of the banners or use a valid image link.'); q('#ep-url').focus(); return; }
    const same = (USE_MOCK ? draft.avatar === profile.avatar : draft.avatarPath === profile.avatarPath)
      && (draft.coverBg || null) === (profile.coverBg || null) && bio === profile.bio && since === (profile.trainingSince || null);
    if (same) { dlg.close(); toast('No changes to save.'); return; }
    const save = q('#ep-save');
    save.disabled = true; save.textContent = 'Saving…';
    dlg.lock(true);
    try {
      await updateMyProfile({avatar: draft.avatar,
        avatarPath: USE_MOCK || draft.avatarPath === profile.avatarPath ? undefined : draft.avatarPath,
        coverBg: draft.coverBg, bio, trainingSince: since});
      dlg.lock(false);
      dlg.close();
      await load({silent: true}); // the banner, picture, bio, tenure and the author line on every post
      $('#ap-edit')?.focus();
      toast('Profile updated.');
    } catch (err) {
      dlg.lock(false);
      save.disabled = false; save.textContent = 'Save changes';
      const f = err?.fields;
      if (err?.code === 'VALIDATION' && f) {
        if (f.coverBg) { setErr('ep-cover-err', f.coverBg); q('#ep-url').focus(); }
        else if (f.avatar) setErr('ep-photo-err', f.avatar);
        else if (f.bio) { setErr('ep-bio-err', f.bio); q('#ep-bio').focus(); }
        else if (f.trainingSince) { setErr('ep-since-err', f.trainingSince); q('#ep-month').focus(); }
      } else if (err?.code === 'STORAGE_FULL') setErr('ep-photo-err', 'Your browser couldn’t keep that photo. Try a smaller one.');
      else toast('We couldn’t save your profile. Try again in a moment.');
    }
  });
}

// ---------- the member's posts (like and comment, the same way as in the Community feed) ----------
const findPost = (id) => profile.posts.find((p) => p.id === id);
const whoLink = (name, aid) => (aid && aid !== profile.id ? `<a class="cm-who-btn" href="${esc(href(aid))}">${esc(name)}</a>` : esc(name));


function threadHtml(p) {
  return `
    <div class="cm-thread" id="th-${esc(p.id)}">
      ${p.comments.map((c) => `
        <div class="cm-comment">
          <p class="cm-comment__who">
            <strong>${whoLink(c.author, c.authorId)}</strong>
            <span>${esc(c.when)}</span>
          </p>
         <p>${esc(c.text)}</p>

${c.authorId === me.id ? `
  <button class="cm-pill" type="button"
    data-act="delete-comment"
    data-id="${esc(p.id)}"
    data-comment-id="${esc(c.id)}">
    Delete
  </button>
` : ''}
        </div>
      `).join('')}

      
        <form class="cm-cform" data-id="${esc(p.id)}" novalidate>
          <label class="cm-label" for="ci-${esc(p.id)}">
            Join the conversation
          </label>

          <div class="cm-cform__row">
  <input class="cm-input" id="ci-${esc(p.id)}"
    type="text" maxlength="300" autocomplete="off"
    placeholder="Write a supportive comment…"
    value="${esc(drafts.get(p.id) ?? '')}"
    ${pendingComments.has(p.id) ? 'disabled' : ''}>

  <button class="btn cm-btn-outline cm-send"
    type="submit"
    ${pendingComments.has(p.id) ? 'disabled' : ''}>
    Post
  </button>
</div>
        </form>
      
    </div>`;
}



function postHtml(p) {
  const id = esc(p.id);
  const open = openThreads.has(p.id);

  return `
    <article class="card cm-post" data-id="${id}" aria-labelledby="pt-${id}">
      <header class="cm-post__head">
        ${avatarHtml({name: p.author, src: p.authorAvatar, className: 'cm-ava', max: 1})}
        <div class="cm-post__who">
          <h3 id="pt-${id}">${esc(p.author)}</h3>
          <p class="muted">${esc(p.when)} · ${esc(p.topic)}${p.edited ? ' · Edited' : ''}</p>
        </div>
      </header>

      <p class="cm-post__text">${esc(p.text)}</p>

      ${p.achievement ? workoutAchievementHtml(p.achievement, p.image) : p.image ? `<img class="cm-post__img" src="${esc(p.image.src)}" alt="${esc(p.image.alt)}" loading="lazy">` : ''}

      ${p.streak ? `<p class="cm-badge">${Number(p.streak)}-session streak</p>` : ''}

      ${readOnlyMember ? `<div class="cm-post__bar"><a class="cm-pill cm-pill--quiet" id="ap-post-link-${id}" href="community.html#post-${encodeURIComponent(p.id)}">View post</a></div>` : `<div class="cm-post__bar">
      ${p.mine ? `
  <button class="cm-pill" type="button"
    data-act="edit-post" data-id="${id}">
    Edit
  </button>

  <button class="cm-pill" type="button"
    data-act="delete-post" data-id="${id}">
    Delete
  </button>
` : ''}
        <button
          class="cm-pill${p.liked ? ' is-on' : ''}"
          type="button"
          data-act="like"
          data-id="${id}"
          aria-pressed="${p.liked}"
        ${pendingLikes.has(p.id) ? 'disabled' : ''}
        >
          ${p.liked ? '♥' : '♡'}&nbsp; Like · ${p.likes}
        </button>

        <button
          class="cm-pill"
          type="button"
          data-act="comments"
          data-id="${id}"
          aria-expanded="${open}"
          aria-controls="th-${id}"
        >
          Comments · ${p.comments.length}
        </button>
      </div>

      ${open ? threadHtml(p) : ''}`}
    </article>`;
}


function renderPosts(focusSel) {
  const box = $('#ap-posts');
  box.innerHTML = profile.posts.length
    ? profile.posts.map(postHtml).join('')
    : `<div class="card ap-empty"><h3 class="ap-empty__title">${profile.mine ? 'You haven’t posted yet' : `${esc(profile.name)} hasn’t posted yet`}</h3><p class="muted">${profile.mine ? 'Share a small win from the Community page.' : 'Their posts will show up here.'}</p>${profile.mine ? '<div class="ap-actions ap-actions--center"><button class="btn btn--primary ap-btn" type="button" id="ap-create-post">Create post</button></div>' : ''}</div>`;
  if (focusSel) $(focusSel, box)?.focus();
}

async function toggleLike(id) {
  const p = findPost(id);
  if (!p || pendingLikes.has(id)) return;

  const sel = `[data-act="like"][data-id="${id}"]`;
  const on = !p.liked;

  pendingLikes.add(id);
  renderPosts();

  try {
    const result = await likePost({id, on});
    const current = findPost(id);

    if (current) {
      current.liked = on;
      current.likes = result.likes;
    }
  } catch {
    toast('We couldn’t save that like. Try again.');
  } finally {
    pendingLikes.delete(id);
    renderPosts(sel);
  }
}

async function sendComment(form) {
  const id = form.dataset.id;
  const input = form.querySelector('input');
  const text = input.value.trim();

  if (pendingComments.has(id)) return;
  if (!text || text.length > 300) {
    input.focus();
    return;
  }

  pendingComments.add(id);
  drafts.set(id, text);
  renderPosts();

  try {
    const {comment} = await addComment({
      postId: id,
      text
    });

    const p = findPost(id);

    if (p && !p.comments.some(c => c.id === comment.id)) {
      p.comments.push(comment);
    }

    drafts.delete(id);
  } catch {
    toast('We couldn’t post your comment. Your text is still here.');
  } finally {
    pendingComments.delete(id);
    renderPosts(`#ci-${id}`);
  }
}

async function deleteOwnComment(postId, commentId, trigger) {
  const p = findPost(postId);
  const c = p?.comments.find(c => c.id === commentId);

  if (!c || c.authorId !== me.id) return;
  if (trigger.disabled) return;

  trigger.disabled = true;

  try {
    await deleteComment({postId, commentId});

    const current = findPost(postId);
    if (current) {
      current.comments = current.comments.filter(
        c => c.id !== commentId
      );
    }

    renderPosts(`#ci-${postId}`);
    toast('Comment deleted.');
  } catch {
    trigger.disabled = false;
    toast('Couldn’t delete comment. Try again.');
  }
}

function editOwnPost(id, trigger) {
  const p = findPost(id);
  if (!p || !p.mine) return;

  openPostDialog({
    mode: 'edit',
    post: p,
    trigger,
    onDone: () => load(),
  });
}

function deleteOwnPost(id, trigger) {
  const p = findPost(id);
  if (!p || !p.mine) return;

  const dlg = openDialog({trigger});
  dlg.el.classList.add('dlg--delete-post');

  dlg.set(`
    <div class="dp-header">
      <div class="dp-icon">
        <svg width="22" height="22" viewBox="0 0 24 24"
          fill="none" stroke="currentColor"
          stroke-width="1.8" stroke-linecap="round"
          stroke-linejoin="round" aria-hidden="true">
          <path d="M3 6h18M8 6V4h8v2M5 6l1 14h12l1-14M10 10v6M14 10v6"/>
        </svg>
      </div>
      <button class="dp-close" type="button"
        data-close aria-label="Close">×</button>
    </div>

    <h2 class="dlg__title" id="dlg-title">Delete post?</h2>

    <p class="dp-description">
      Are you sure you want to delete this post?
      It will no longer appear on your profile
      or in the community feed.
    </p>

    <p class="dp-warning">
      ⚠ This action cannot be undone.
    </p>

    <p class="dp-error" role="alert" hidden></p>

    <div class="dp-actions">
      <button class="btn" type="button"
        id="dp-cancel" data-close>Cancel</button>
      <button class="btn dp-danger" type="button"
        id="dp-confirm">Delete post</button>
    </div>
  `);

  const confirmBtn = dlg.el.querySelector('#dp-confirm');
  const cancelBtn = dlg.el.querySelector('#dp-cancel');
  const closeBtn = dlg.el.querySelector('.dp-close');
  const error = dlg.el.querySelector('.dp-error');

  cancelBtn.focus();

  confirmBtn.addEventListener('click', async () => {
    dlg.lock(true);
    confirmBtn.disabled = true;
    cancelBtn.disabled = true;
    closeBtn.disabled = true;
    confirmBtn.textContent = 'Deleting…';
    error.hidden = true;

    try {
      await deletePost({id});
      openThreads.delete(id);
      drafts.delete(id);

      dlg.lock(false);
      dlg.close();

      await load();
      toast('Post deleted.');
    } catch {
      dlg.lock(false);
      confirmBtn.disabled = false;
      cancelBtn.disabled = false;
      closeBtn.disabled = false;
      confirmBtn.textContent = 'Delete post';

      error.textContent =
        'Couldn’t delete this post. Please try again.';
      error.hidden = false;
      confirmBtn.focus();
    }
  });
}

// ---------- events ----------
root.addEventListener('click', (e) => {
  if (readOnlyMember) return;
  const b = e.target.closest('button');
  if (!b) return;

  if (b.id === 'ap-edit') openEdit(b);
  else if (b.id === 'ap-follow') onFollow();
  else if (b.id === 'ap-followers') openPeople('followers', b);
  else if (b.id === 'ap-following') openPeople('following', b);
  else if (b.dataset.act === 'like') toggleLike(b.dataset.id);
  else if (b.dataset.act === 'edit-post') {
    editOwnPost(b.dataset.id, b);
  }
  else if (b.dataset.act === 'delete-post') {
    deleteOwnPost(b.dataset.id, b);
  }
  else if (b.dataset.act === 'delete-comment') {
    deleteOwnComment(b.dataset.id, b.dataset.commentId, b);
  }
  else if (b.dataset.act === 'comments') {
    const id = b.dataset.id;
    if (openThreads.has(id)) openThreads.delete(id);
    else openThreads.add(id);

    renderPosts(`[data-act="comments"][data-id="${id}"]`);
  }
});
root.addEventListener('submit', (e) => { if (!readOnlyMember && e.target.matches('.cm-cform')) { e.preventDefault(); sendComment(e.target); } });
root.addEventListener('input', (e) => { if (!readOnlyMember && e.target.matches('.cm-cform input')) drafts.set(e.target.closest('form').dataset.id, e.target.value); });

load();
if (!USE_MOCK) {
  if (readOnlyMember) {
    window.addEventListener('storage', event => {
      if (event.key === 'kratos_auth' || event.key === null) memberSessionCurrent();
    });
    window.addEventListener('pagehide', event => {
      if (event.persisted) {
        memberRequest++;
        root.innerHTML = '';
        profile = null;
        memberCursor = null;
      }
    });
  }
  window.addEventListener('pageshow', (event) => { if (event.persisted) load({silent: !readOnlyMember}); });
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState !== 'visible') return;
    // Keep loaded pages and keyboard focus when the viewer returns to this tab.
    if (readOnlyMember) memberSessionCurrent();
    else load({silent: true});
  });
}
