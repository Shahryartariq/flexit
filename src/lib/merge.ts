import type { Post } from "./types";

/**
 * Brings a feed up to date with its newest page, keeping older pages that were
 * already loaded. Within the span the new page covers, the new page is the
 * truth, so deleted flexes disappear. When it doesn't reach the old list there
 * is a gap in between, and the list starts over from the new page.
 *
 * `more` says whether older flexes can be loaded: true, false, or null for "as before".
 */
export function mergeNewest(current: Post[], newest: Post[], pageSize: number) {
  const last = newest.at(-1);
  if (!last || newest.length < pageSize) return { posts: newest, more: false };
  const ids = new Set(newest.map((post) => post.id));
  if (!current.some((post) => ids.has(post.id))) return { posts: newest, more: true };
  const older = current.filter((post) => !ids.has(post.id) && isOlder(post, last));
  return { posts: [...newest, ...older], more: null };
}

/** Feeds are sorted by time, newest first; the id settles ties. */
function isOlder(a: Post, b: Post) {
  const difference = Date.parse(a.created_at) - Date.parse(b.created_at);
  return difference === 0 ? a.id < b.id : difference < 0;
}
