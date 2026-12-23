// community data layer. Pages call these functions; swap mock for real API here.
import {USE_MOCK} from '../core/config.js';
import {MOCK} from '../mock/mock-data.js';
import {api} from '../core/api.js';
import {currentPublicProfile, tenureOf, coverCssOf, followListsOf, setFollowEdge, onProfileChange, COVER_PRESETS} from './profile.service.js';
import {addMockReport, getHiddenContent} from './admin.service.js'; // mock only: reports and removals are shared with the admin pages (kratos_admin_reports)


const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const clone = (x) => structuredClone(x);
const PAGE = 2; // mock page size, so "Show more posts" has something to load

// Mock "server copy" so likes, comments, posts, follows and saves survive tab changes within one page visit.
let db = null;
const server = () => (db ??= initDb());
function initDb() {
  const d = clone(MOCK.community);
  d.following = followListsOf(d.me.id).followingIds; // the saved follow list (kratos_follow_graph), so follows survive a reload
  // when the person renames themselves, the name stored on their own posts and comments follows
  onProfileChange((p) => d.posts.forEach((x) => { if (x.mine) x.author = p.name; x.comments.forEach((c) => { if (c.mine) c.author = p.name; }); }));
  return d;
}
let nextId = 100;

// Mock only: what admins removed on the Reported posts page. Removed posts and comments do not show here any more.
// TODO: backend: GET /community/posts and GET /community/posts/:id must leave out content an admin removed.
const hiddenNow = () => getHiddenContent();
const isHidden = (p, h) => h.posts.has(p.id);

// What the page reads: the stored post plus the person's own follow and save state.
// Public details of an author. The person's own posts always show their CURRENT name, picture, bio and tenure (read from the profile, not copied into the post).
const authorInfo = (authorId, mine, me) => {
  if (mine) return {author: me.name, authorAvatar: me.avatar, authorBio: me.bio, authorTenure: me.tenure};
  const x = server().people?.[authorId];
  return {authorAvatar: x?.avatar ?? null, authorBio: x?.bio ?? '', authorTenure: tenureOf(x?.since)};
};
// Same for a comment: the commenter's id lets the page open their profile.
const commenter = (c, me) => (c.mine ? {...c, authorId: me.id, author: me.name, authorAvatar: me.avatar} : {...c, authorAvatar: server().people?.[c.authorId]?.avatar ?? null});
const view = (p, h = hiddenNow()) => {
  const me = currentPublicProfile();
  return {
    ...p, ...authorInfo(p.authorId, p.mine, me),
    comments: p.comments.filter((c) => !h.comments.has(`${p.id}:${c.id}`)).map((c) => commenter(c, me)),
    following: server().following.includes(p.authorId), saved: server().saved.includes(p.id),
  };
};
const inTab = (p, tab) => (tab === 'mine' ? p.mine : tab === 'following' ? server().following.includes(p.authorId) && !p.mine : p.inFeed);
const findPost = (id) => {
  const p = server().posts.find((x) => x.id === id);
  if (!p) throw new Error('NOT_FOUND');
  return p;
};

/**
 * One page of posts for a tab: 'foryou' | 'following' | 'mine'. `cursor` is what the previous call returned (null for the first page).
 * Resolves {posts, nextCursor | null, summary}. `summary` is {posts, likes} for ALL of the person's posts on the 'mine' tab (not just this page), otherwise null. Expected post shape (the page only reads these fields):
 * {id, authorId, author, authorAvatar: url | null, authorBio, authorTenure: {label, duration} | null, when, topic, text, image: {src, alt} | null, streak: number | null, edited?: true,
 *  likes, liked, mine, following, saved, comments: [{id, authorId, author, authorAvatar: url | null, when, text, mine?}]}
 * authorAvatar / authorBio / authorTenure are the author's public profile (see getPublicProfile in services/profile.service.js). They must always be the CURRENT profile, so a changed picture shows on old posts too.
 * `when` is already worded ("2 hours ago", "Yesterday"). `streak` is the verified streak badge (sessions in a row) or null.
 * Comments may be paged by the server later; the feed only needs the count and the first few (the comments view loads all with getPost).
 * Mock only: add ?offline=1 to the page address to make "Show more posts" fail, to see the "Couldn't load more posts" card.
 */
export async function getFeed({tab, cursor = null}) {
  if (USE_MOCK) {
    await wait(250);
    const start = cursor ? Number(cursor) : 0;
    if (start > 0 && new URLSearchParams(location.search).has('offline')) throw new Error('OFFLINE');
    const h = hiddenNow();
    const list = server().posts.filter((p) => inTab(p, tab) && !isHidden(p, h));
    const page = list.slice(start, start + PAGE).map((p) => view(p, h));
    const summary = tab === 'mine' ? {posts: list.length, likes: list.reduce((n, x) => n + x.likes, 0)} : null;
    return clone({posts: page, nextCursor: start + PAGE < list.length ? String(start + PAGE) : null, summary});
  }
  // TODO: backend: GET /community/posts?tab=:tab&cursor=:cursor -> {posts, nextCursor}. "following" = posts by authors the person follows; "mine" = their own posts.
  return api(`/community/posts?tab=${encodeURIComponent(tab)}${cursor ? `&cursor=${encodeURIComponent(cursor)}` : ''}`);
}


/**
 * A member's full profile page: banner, picture, bio, how long they have worked out, follower and following lists with counts, and their posts.
 * Works for any member id the feed shows, and for the signed-in person (`mine: true`).
 * Resolves {profile: {id, name, avatar: url | null, coverBg, coverCss, bio, trainingSince: 'YYYY-MM' | null, tenure: {since, label, duration} | null,
 *   mine, isFollowing,                                   // isFollowing: the signed-in person follows them (always false for themselves)
 *   followerIds, followingIds, followerCount, followingCount,
 *   followers: [{id, name, avatar, isFollowing}], following: [{id, name, avatar, isFollowing}],   // the same people as the id lists, ready to show
 *   postCount, posts: [post]}}                           // posts: every visible post of theirs, newest first, in the same shape as getFeed() posts
 * Rejects (Error 'NOT_FOUND') for an unknown member. Posts an admin removed are left out.
 * Mock: follow lists come from MOCK.memberProfiles plus whatever the person changed (localStorage `kratos_follow_graph:<email>`).
 * Real mode returns community-visible details and one page of read-only posts.
 */
export async function getMemberProfile(userId, {cursor} = {}) {
  if (USE_MOCK) {
    await wait(250);
    const s = server();
    const me = currentPublicProfile();
    const mine = userId === s.me.id;
    const rec = MOCK.memberProfiles?.[userId];
    const person = s.people?.[userId];
    if (!mine && !rec && !person) throw new Error('NOT_FOUND');
    const src = mine ? {name: me.name, avatar: me.avatar, bio: me.bio, trainingSince: me.since, coverBg: me.coverBg}
      : {name: person?.name ?? rec.name, avatar: person?.avatar ?? rec?.avatar ?? null, bio: person?.bio ?? rec?.bio ?? '', trainingSince: person?.since ?? rec?.trainingSince ?? null, coverBg: rec?.coverBg ?? null};
    const brief = (id) => {
      const m = id === s.me.id ? me : (s.people?.[id] ?? MOCK.memberProfiles?.[id]);
      return m ? {id, name: m.name, avatar: m.avatar ?? null, isFollowing: id !== s.me.id && s.following.includes(id)} : null;
    };
    const {followerIds, followingIds} = followListsOf(userId);
    const h = hiddenNow();
    const posts = s.posts.filter((p) => (mine ? p.mine : p.authorId === userId) && !isHidden(p, h)).map((p) => view(p, h));
    return clone({profile: {
      id: userId, name: src.name, avatar: src.avatar, coverBg: src.coverBg ?? null, coverCss: coverCssOf(src.coverBg), bio: src.bio, trainingSince: src.trainingSince, tenure: tenureOf(src.trainingSince),
      mine, isFollowing: !mine && s.following.includes(userId),
      followerIds, followingIds, followerCount: followerIds.length, followingCount: followingIds.length,
      followers: followerIds.map(brief).filter(Boolean), following: followingIds.map(brief).filter(Boolean),
      postCount: posts.length, posts,
    }});
  }
  const query = cursor ? `?${new URLSearchParams({cursor})}` : '';
  const {profile, posts, nextCursor} = await api(`/community/authors/${encodeURIComponent(userId)}/profile${query}`);
  return {
    profile: {
      ...profile,
      coverCss: coverCssOf(Object.hasOwn(COVER_PRESETS, profile.coverBg) ? profile.coverBg : null),
      tenure: tenureOf(profile.trainingSince),
      mine: false,
      posts: posts.map(post => ({...post, author: profile.name, authorAvatar: profile.avatar, topic: 'Community'})),
    },
    nextCursor,
  };
}

export async function getMyCommunityProfilePosts() {
  if (USE_MOCK) {
    const {profile} = await getMemberProfile(currentPublicProfile().id);
    return {
      postCount: profile.postCount,
      posts: profile.posts,
    };
  }

  return api('/community/me/posts');
}

/**
 * Follow a member, or unfollow them if the person already follows them (one button, two states). `targetUserId` is the member's id.
 * Resolves {userId, isFollowing, followerCount, followingCount, followerIds, followingIds}: the member's NEW follower count and lists, and the person's new following count.
 * Rejects (Error) 'CANNOT_FOLLOW_SELF' or 'NOT_FOUND'. Saved in localStorage (`kratos_follow_graph:<email>`) and in the list the feed reads, so the Following tab agrees.
 * TODO: backend: POST /community/authors/:authorId/follow/toggle -> the shape above. Prefer PUT/DELETE /community/authors/:authorId/follow (see followAuthor) when the page knows the state:
 * they are safe to repeat, a toggle is not. A person cannot follow themselves.
 */
export async function toggleFollowUser(targetUserId) {
  if (USE_MOCK) {
    await wait(200);
    const s = server();
    if (targetUserId === s.me.id) throw new Error('CANNOT_FOLLOW_SELF');
    if (!s.people?.[targetUserId] && !MOCK.memberProfiles?.[targetUserId]) throw new Error('NOT_FOUND');
    const on = !s.following.includes(targetUserId);
    if (on) s.following.push(targetUserId); else s.following.splice(s.following.indexOf(targetUserId), 1);
    const {actor, target} = setFollowEdge(s.me.id, targetUserId, on);
    return {userId: targetUserId, isFollowing: on, followerCount: target.followerIds.length, followingCount: actor.followingIds.length, followerIds: target.followerIds, followingIds: actor.followingIds};
  }
  // TODO: backend: POST /community/authors/:authorId/follow/toggle -> {userId, isFollowing, followerCount, followingCount, followerIds, followingIds}.
  return api(`/community/authors/${targetUserId}/follow/toggle`, {method: 'POST'});
}

/**
 * A member's public profile for the profile view that opens from a post author's name or picture (or a commenter's). Works for the signed-in person too.
 * Resolves {member: {id, name, avatar: url | null, bio, tenure: {since, label, duration} | null, mine, following, postCount,
 *   posts: [{id, when, topic, text, likes, comments, hasImage}]}}. `posts` are their 3 most recent visible posts, newest first; `postCount` is all of them.
 * Rejects (Error 'NOT_FOUND') for an unknown member. Posts an admin removed are left out. Follow state is the person's own (a person cannot follow themselves).
 * TODO: backend: GET /community/authors/:authorId/profile?posts=3 -> the shape above. Only public fields: never an email or any private data.
 * Posts open from here with the existing comments view (#post-<id>), so the server may send full post objects instead and the page reads the fields above.
 */
export async function getMember({authorId}) {
  if (USE_MOCK) {
    await wait(250);
    const s = server();
    const me = currentPublicProfile();
    const mine = authorId === s.me.id;
    const x = s.people?.[authorId];
    if (!mine && !x) throw new Error('NOT_FOUND');
    const h = hiddenNow();
    const list = s.posts.filter((p) => (mine ? p.mine : p.authorId === authorId) && !isHidden(p, h));
    return clone({member: {
      id: authorId, mine,
      name: mine ? me.name : x.name, avatar: mine ? me.avatar : x.avatar ?? null, bio: (mine ? me.bio : x.bio) ?? '', tenure: mine ? me.tenure : tenureOf(x.since),
      following: !mine && s.following.includes(authorId), postCount: list.length,
      posts: list.slice(0, 3).map((p) => ({id: p.id, when: p.when, topic: p.topic, text: p.text, likes: p.likes, comments: p.comments.length, hasImage: !!p.image})),
    }});
  }
  // TODO: backend: GET /community/authors/:authorId/profile?posts=3 -> {member}. 404 when the member does not exist or was deleted.
  return api(`/community/authors/${authorId}/profile?posts=3`);
}

/** One post with ALL its comments (the comments view, 09e). Resolves {post} (same shape as getFeed). Rejects when the post is gone. */
export async function getPost({id}) {
  if (USE_MOCK) {
    await wait(250);
    const post = findPost(id);
    if (isHidden(post, hiddenNow())) throw new Error('NOT_FOUND'); // removed by an admin
    return clone({post: view(post)});
  }
  // TODO: backend: GET /community/posts/:id -> {post}. 404 when it was deleted.
  return api(`/community/posts/${id}`);
}

/** Like or unlike a post. Resolves {likes} (the new count). */
export async function likePost({id, on}) {
  if (USE_MOCK) {
    await wait(150);
    const p = findPost(id);
    if (p.liked !== on) { p.liked = on; p.likes += on ? 1 : -1; }
    return {likes: p.likes};
  }
  // TODO: backend: PUT /community/posts/:id/like {on: true|false} -> {likes}. Liking twice must not count twice.
  return api(`/community/posts/${id}/like`, {method: 'PUT', body: JSON.stringify({on})});
}

/** Follow or unfollow an author. Applies to every post by that author. Resolves {ok: true}. */
export async function followAuthor({authorId, on}) {
  if (USE_MOCK) {
    await wait(200);
    const list = server().following;
    const i = list.indexOf(authorId);
    if (on && i === -1) list.push(authorId);
    if (!on && i !== -1) list.splice(i, 1);
    setFollowEdge(server().me.id, authorId, on); // also save it in the member graph, so profile views and counts agree with the feed
    return {ok: true};
  }
  // TODO: backend: PUT /community/authors/:authorId/follow {on: true|false} -> {ok: true}. Following twice must not duplicate. A person cannot follow themselves.
  return api(`/community/authors/${authorId}/follow`, {method: 'PUT', body: JSON.stringify({on})});
}

/** Save or unsave a post for later. Resolves {saved: true|false}. */
export async function savePost({id, on}) {
  if (USE_MOCK) {
    await wait(200);
    findPost(id);
    const list = server().saved;
    const i = list.indexOf(id);
    if (on && i === -1) list.push(id);
    if (!on && i !== -1) list.splice(i, 1);
    return {saved: on};
  }
  // TODO: backend: PUT /community/posts/:id/save {on: true|false} -> {saved}. Saved posts are private to the person.
  return api(`/community/posts/${id}/save`, {method: 'PUT', body: JSON.stringify({on})});
}

/** The "Your saved posts" card. Resolves {count, posts: [{id, author, text}]} (newest saved first; the server may send only the first few). */
export async function getSavedPosts() {
  if (USE_MOCK) {
    await wait(200);
    const s = server();
    const h = hiddenNow();
    const all = [...s.saved].reverse().map((id) => s.posts.find((p) => p.id === id)).filter((p) => p && !isHidden(p, h));
    const me = currentPublicProfile();
    return {count: all.length, posts: all.slice(0, 3).map((p) => ({id: p.id, author: p.mine ? me.name : p.author, text: p.text}))};
  }
  // TODO: backend: GET /community/saved?limit=3 -> {count, posts}. Skip posts that were deleted.
  return api('/community/saved?limit=3');
}

/** The person's verified workout streak, for the "Add my verified streak badge" switch. Resolves {current}. 0 hides the switch. */
export async function getStreak() {
  if (USE_MOCK) { await wait(150); return {current: MOCK.schedule.streak.current}; }
  // TODO: backend: GET /community/streak -> {current}. Same number the schedule and workout complete screens use.
  return api('/community/streak');
}

/** Add a comment. Resolves {comment: {id, author, when, text, mine: true}}. */
export async function addComment({postId, text}) {
  if (USE_MOCK) {
    await wait(250);
    const p = findPost(postId);
    const me = currentPublicProfile();
    const comment = {id: `c${++nextId}`, authorId: me.id, author: me.name, authorAvatar: me.avatar, when: 'Just now', text, mine: true};
    p.comments.push(comment);
    return clone({comment});
  }
  // TODO: backend/AI: POST /community/posts/:id/comments {text} -> {comment}. Run the same moderation check as posts (kindness, unsafe advice, spam).
  return api(`/community/posts/${postId}/comments`, {method: 'POST', body: JSON.stringify({text})});
}


export async function deleteComment({postId, commentId}) {
  if (USE_MOCK) {
    await wait(150);

    const p = findPost(postId);
    const me = currentPublicProfile();

    const index = p.comments.findIndex(
      c => c.id === commentId && c.authorId === me.id
    );

    if (index === -1) {
      throw new Error('Comment unavailable');
    }

    p.comments.splice(index, 1);
    return {ok: true};
  }

  return api(`/community/comments/${commentId}`, {
    method: 'DELETE'
  });
}
/**
 * Upload the photo chosen in the New post dialog, before the post is shared. Resolves {id, url}.
 * `onProgress(0..100)` is called while it uploads; `signal` (AbortSignal) cancels it ("Cancel upload") and the call rejects with an AbortError.
 * Mock only: it fakes the progress and keeps the photo as an object URL for this page visit. Add ?uploadfail=1 to the page address to see the upload error.
 */
export async function uploadPhoto({file, onProgress, signal}) {
  if (USE_MOCK) {
    return new Promise((resolve, reject) => {
      const fail = new URLSearchParams(location.search).has('uploadfail');
      let pct = 0;
      const stop = (err) => { clearInterval(t); reject(err); };
      const t = setInterval(() => {
        if (signal?.aborted) return stop(new DOMException('Upload cancelled', 'AbortError'));
        pct = Math.min(100, pct + 12 + Math.random() * 10);
        if (fail && pct > 50) return stop(new Error('UPLOAD_FAILED'));
        onProgress?.(Math.round(pct));
        if (pct >= 100) { clearInterval(t); resolve({id: `ph${++nextId}`, url: URL.createObjectURL(file)}); }
      }, 160);
      signal?.addEventListener('abort', () => stop(new DOMException('Upload cancelled', 'AbortError')), {once: true});
    });
  }
  // TODO: backend: POST /community/photos (multipart: photo) -> {id, url}. Check the image type and size on the server and delete uploads that never get attached to a post.
  // NOTE: fetch cannot report upload progress. Use XMLHttpRequest here (upload.onprogress -> onProgress, xhr.abort() on `signal`) to drive the progress bar.
  const body = new FormData();
  body.append('photo', file);
  const res = await api('/community/photos', {method: 'POST', body, signal});
  onProgress?.(100);
  return res;
}

/**
 * Share a post. `photo` is what uploadPhoto resolved ({id, url}) or null. `streakBadge` asks for the verified streak badge on the post.
 * Resolves {post} (same shape as getFeed).
 */
export function getEligibleWorkouts({cursor, signal} = {}) {
  return api(`/community/workout-achievements?limit=10${cursor ? `&cursor=${encodeURIComponent(cursor)}` : ''}`, {signal});
}

export function getWorkoutAchievement(logId, {signal} = {}) {
  return api(`/community/workout-achievements/${encodeURIComponent(logId)}`, {signal});
}

export async function createPost({text, photo = null, streakBadge = false, achievement}) {
  if (USE_MOCK) {
    await wait(500);
    const post = {
      id: `p${++nextId}`, authorId: server().me.id, author: currentPublicProfile().name, when: 'Just now', topic: 'Community', mine: true, inFeed: true,
      likes: 0, liked: false, text, streak: streakBadge ? MOCK.schedule.streak.current : null,
      image: photo ? {src: photo.url, alt: 'Photo shared with this post'} : null,
      comments: [],
    };
    server().posts.unshift(post);
    return clone({post: view(post)});
  }
  // TODO: backend/AI: POST /community/posts {text, photoId, streakBadge} -> {post}. Run moderation on the text. The server works out the streak itself: never trust the number from the page.
  // The "Share to feed" button on the workout complete screen should use this same endpoint.
  return api('/community/posts', {method: 'POST', body: JSON.stringify({
    text, photoId: photo?.id ?? null, streakBadge, ...(achievement ? {achievement} : {}),
  })});
}

/** Edit the words of one of your own posts (photo and badge stay). Resolves {post}. */
export async function updatePost({id, text}) {
  if (USE_MOCK) {
    await wait(350);
    const p = server().posts.find((x) => x.id === id && x.mine);
    if (!p) throw new Error('NOT_FOUND');
    if (!text && !p.image) throw new Error('EMPTY');
    p.text = text;
    p.edited = true;
    return clone({post: view(p)});
  }
  // TODO: backend/AI: PATCH /community/posts/:id {text} -> {post} with edited: true. Only the author may edit. Run moderation again on the new text.
  return api(`/community/posts/${id}`, {method: 'PATCH', body: JSON.stringify({text})});
}

/** Delete one of your own posts. Resolves {ok: true}. */
export async function deletePost({id}) {
  if (USE_MOCK) {
    await wait(300);
    const s = server();
    const i = s.posts.findIndex((x) => x.id === id && x.mine);
    if (i === -1) throw new Error('NOT_FOUND');
    s.posts.splice(i, 1);
    s.saved = s.saved.filter((x) => x !== id);
    return {ok: true};
  }
  // TODO: backend: DELETE /community/posts/:id -> {ok: true}. Only the author (or an admin) may delete.
  return api(`/community/posts/${id}`, {method: 'DELETE'});
}

/**
 * Report someone else's post, or one comment on it (pass commentId). reason: 'spam' | 'unsafe' | 'harassment' | 'other'. Resolves {ok: true}.
 * Mock: the report is filed in the store shared with the admin pages (localStorage `kratos_admin_reports`, see services/admin.service.js),
 * so it shows on the admin "Reported posts" screen. Reporting the same post or comment twice does not make a second report.
 */
export async function reportPost({id, commentId = null, reason, details = ''}) {
  if (USE_MOCK) {
    await wait(400);
    const post = findPost(id);
    const comment = commentId ? post.comments.find((c) => c.id === commentId) : null;
    if (commentId && !comment) throw new Error('NOT_FOUND');
    addMockReport({
      post: {id: post.id, authorId: post.authorId, author: post.author, when: post.when, topic: post.topic, text: post.text, image: post.image},
      comment: comment ? {id: comment.id, author: comment.author, text: comment.text} : null,
      reason, details, reporter: currentPublicProfile().name,
    });
    return {ok: true};
  }
  // TODO: backend: POST /community/posts/:id/report {commentId?, reason, details} -> {ok: true}. It shows up on the admin "Reported posts" screen (GET /admin/reports).
  // Ignore a second open report from the same person about the same post or comment. A person cannot report their own post.
  return api(`/community/posts/${id}/report`, {method: 'POST', body: JSON.stringify({commentId, reason, details})});
}
