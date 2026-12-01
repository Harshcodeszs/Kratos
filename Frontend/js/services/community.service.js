// community data layer. Pages call these functions; swap mock for real API here.
import {USE_MOCK} from '../core/config.js';
import {MOCK} from '../mock/mock-data.js';
import {api} from '../core/api.js';

const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const clone = (x) => structuredClone(x);
const PAGE = 2; // mock page size, so "Show more posts" has something to load

// Mock "server copy" so likes, comments, posts and deletes survive tab changes within one page visit.
let db = null;
const server = () => (db ??= clone(MOCK.community));
let nextId = 100;

const inTab = (p, tab) => (tab === 'mine' ? p.mine : tab === 'following' ? p.following && !p.mine : p.inFeed);

/**
 * One page of posts for a tab: 'foryou' | 'following' | 'mine'. `cursor` is what the previous call returned (null for the first page).
 * Resolves {posts, nextCursor | null, summary}. `summary` is {posts, likes} for ALL of the person's posts on the 'mine' tab (not just this page), otherwise null. Expected post shape (the page only reads these fields):
 * {id, author, when, topic, text, image: {src, alt} | null, likes, liked, mine,
 *  comments: [{id, author, when, text}]}
 * `when` is already worded ("2 hours ago", "Yesterday"). Comments may be paged by the server later; the page only needs the count and the first few.
 * Mock only: add ?offline=1 to the page address to make "Show more posts" fail, to see the "Couldn't load more posts" card.
 */
export async function getFeed({tab, cursor = null}) {
  if (USE_MOCK) {
    await wait(250);
    const start = cursor ? Number(cursor) : 0;
    if (start > 0 && new URLSearchParams(location.search).has('offline')) throw new Error('OFFLINE');
    const list = server().posts.filter((p) => inTab(p, tab));
    const page = list.slice(start, start + PAGE);
    const summary = tab === 'mine' ? {posts: list.length, likes: list.reduce((n, x) => n + x.likes, 0)} : null;
    return clone({posts: page, nextCursor: start + PAGE < list.length ? String(start + PAGE) : null, summary});
  }
  // TODO: backend: GET /community/posts?tab=:tab&cursor=:cursor -> {posts, nextCursor}. "following" = people the person follows; "mine" = their own posts.
  return api(`/community/posts?tab=${encodeURIComponent(tab)}${cursor ? `&cursor=${encodeURIComponent(cursor)}` : ''}`);
}

/** Like or unlike a post. Resolves {likes} (the new count). */
export async function likePost({id, on}) {
  if (USE_MOCK) {
    await wait(150);
    const p = server().posts.find((x) => x.id === id);
    if (!p) throw new Error('NOT_FOUND');
    if (p.liked !== on) { p.liked = on; p.likes += on ? 1 : -1; }
    return {likes: p.likes};
  }
  // TODO: backend: PUT /community/posts/:id/like {on: true|false} -> {likes}. Liking twice must not count twice.
  return api(`/community/posts/${id}/like`, {method: 'PUT', body: JSON.stringify({on})});
}

/** Add a comment. Resolves {comment: {id, author, when, text}}. */
export async function addComment({postId, text}) {
  if (USE_MOCK) {
    await wait(250);
    const p = server().posts.find((x) => x.id === postId);
    if (!p) throw new Error('NOT_FOUND');
    const comment = {id: `c${++nextId}`, author: server().me.name, when: 'Just now', text};
    p.comments.push(comment);
    return clone({comment});
  }
  // TODO: backend/AI: POST /community/posts/:id/comments {text} -> {comment}. Run the same moderation check as posts (kindness, unsafe advice, spam).
  return api(`/community/posts/${postId}/comments`, {method: 'POST', body: JSON.stringify({text})});
}

/**
 * Share a post. `file` is an optional image File chosen with "Add photo". Resolves {post} (same shape as getFeed).
 * Mock: the photo is only shown for this page visit (an object URL), nothing is uploaded.
 */
export async function createPost({text, file = null}) {
  if (USE_MOCK) {
    await wait(500);
    const post = {
      id: `p${++nextId}`, author: server().me.name, when: 'Just now', topic: 'Community', mine: true, inFeed: true, following: false,
      likes: 0, liked: false, text,
      image: file ? {src: URL.createObjectURL(file), alt: 'Photo shared with this post'} : null,
      comments: [],
    };
    server().posts.unshift(post);
    return clone({post});
  }
  // TODO: backend/AI: POST /community/posts (multipart: text, photo?) -> {post}. Check the image type and size on the server, and run moderation on the text.
  // The "Share to feed" button on the workout complete screen should use this same endpoint.
  // NOTE: js/core/api.js always sends Content-Type: application/json. For FormData it must skip that header so the browser sets the multipart one.
  const body = new FormData();
  body.append('text', text);
  if (file) body.append('photo', file);
  return api('/community/posts', {method: 'POST', body});
}

/** Delete one of your own posts. Resolves {ok: true}. */
export async function deletePost({id}) {
  if (USE_MOCK) {
    await wait(300);
    const s = server();
    const i = s.posts.findIndex((x) => x.id === id && x.mine);
    if (i === -1) throw new Error('NOT_FOUND');
    s.posts.splice(i, 1);
    return {ok: true};
  }
  // TODO: backend: DELETE /community/posts/:id -> {ok: true}. Only the author (or an admin) may delete.
  return api(`/community/posts/${id}`, {method: 'DELETE'});
}

/** Report someone else's post. reason: 'spam' | 'unsafe' | 'harassment' | 'other'. Resolves {ok: true}. */
export async function reportPost({id, reason, details = ''}) {
  if (USE_MOCK) { await wait(400); return {ok: true}; }
  // TODO: backend: POST /community/posts/:id/report {reason, details} -> {ok: true}. It shows up on the admin "Reported posts" screen.
  return api(`/community/posts/${id}/report`, {method: 'POST', body: JSON.stringify({reason, details})});
}