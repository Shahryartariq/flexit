import type { SupabaseClient } from "@supabase/supabase-js";
import {
  COMMENT_SELECT,
  POST_FOLLOWED_SELECT,
  POST_SELECT,
  type Comment,
  type Post,
  type Profile,
} from "./types";

export const PAGE_SIZE = 12;
/** Comments loaded at a time, newest first. */
export const COMMENTS_PAGE = 200;
/** Ids per lookup: they travel in the address, which has a length limit. */
const IDS_PER_REQUEST = 100;

/** Points at the last row already shown; the id settles ties. */
type Cursor = { created_at: string; id: string };

export type FeedFilter = {
  skill?: string;
  authorId?: string;
  /** Only flexes by people this person follows. */
  followedBy?: string;
  /** The last post already shown; loads older ones (latest sort). */
  before?: Cursor;
  /** "top": most liked in the last 7 days; pages with `offset`. */
  sort?: FeedSort;
  offset?: number;
  limit?: number;
};

export type FeedSort = "latest" | "top";

export const TOP_WINDOW_DAYS = 7;

export async function fetchPosts(db: SupabaseClient, filter: FeedFilter = {}): Promise<Post[]> {
  const limit = filter.limit ?? PAGE_SIZE;
  let query = db.from("posts").select(filter.followedBy ? POST_FOLLOWED_SELECT : POST_SELECT);
  if (filter.sort === "top") {
    const since = new Date(Date.now() - TOP_WINDOW_DAYS * 24 * 3600 * 1000).toISOString();
    const offset = filter.offset ?? 0;
    query = query
      .gte("created_at", since)
      .order("like_count", { ascending: false })
      .order("created_at", { ascending: false })
      .order("id", { ascending: false })
      .range(offset, offset + limit - 1);
  } else {
    query = query.order("created_at", { ascending: false }).order("id", { ascending: false }).limit(limit);
    if (filter.before) query = olderThan(query, filter.before);
  }
  if (filter.skill) query = query.eq("skill_slug", filter.skill);
  if (filter.authorId) query = query.eq("author_id", filter.authorId);
  if (filter.followedBy) query = query.eq("author.follows.follower_id", filter.followedBy);
  const { data, error } = await query;
  if (error) throw new Error(error.message);
  return (data ?? []) as unknown as Post[];
}

/** Rows after `cursor` in newest-first order. The first condition lets Postgres use the index. */
function olderThan<Q extends { lte(column: string, value: string): Q; or(filters: string): Q }>(query: Q, cursor: Cursor) {
  return query.lte("created_at", cursor.created_at).or(`created_at.lt."${cursor.created_at}",id.lt.${cursor.id}`);
}

export async function fetchPost(db: SupabaseClient, id: string): Promise<Post | null> {
  if (!isUuid(id)) return null;
  const { data, error } = await db.from("posts").select(POST_SELECT).eq("id", id).maybeSingle();
  if (error) throw new Error(error.message);
  return data as unknown as Post | null;
}

/** The latest comments on a flex (or the ones before `before`), oldest first for reading. */
export async function fetchComments(db: SupabaseClient, postId: string, before?: Cursor): Promise<Comment[]> {
  let query = db
    .from("comments")
    .select(COMMENT_SELECT)
    .eq("post_id", postId)
    .order("created_at", { ascending: false })
    .order("id", { ascending: false })
    .limit(COMMENTS_PAGE);
  if (before) query = olderThan(query, before);
  const { data, error } = await query;
  if (error) throw new Error(error.message);
  return ((data ?? []) as unknown as Comment[]).reverse();
}

export async function fetchProfile(db: SupabaseClient, username: string): Promise<Profile | null> {
  const name = username.toLowerCase();
  if (!/^[a-z0-9_]{3,20}$/.test(name)) return null;
  const { data, error } = await db
    .from("profiles")
    .select("id, username, display_name, avatar_path, headline, bio, created_at")
    .eq("username", name)
    .maybeSingle();
  if (error) throw new Error(error.message);
  return data as Profile | null;
}

/** Which of these posts the signed-in user has liked. */
export async function fetchLikedIds(db: SupabaseClient, userId: string, postIds: string[]) {
  const batches: string[][] = [];
  for (let i = 0; i < postIds.length; i += IDS_PER_REQUEST) batches.push(postIds.slice(i, i + IDS_PER_REQUEST));
  const results = await Promise.all(
    batches.map((ids) => db.from("likes").select("post_id").eq("user_id", userId).in("post_id", ids)),
  );
  const liked = new Set<string>();
  for (const { data, error } of results) {
    if (error) throw new Error(error.message);
    for (const row of data ?? []) liked.add(row.post_id as string);
  }
  return liked;
}

export async function fetchIsFollowing(db: SupabaseClient, userId: string, profileId: string) {
  const { data, error } = await db
    .from("follows")
    .select("following_id")
    .eq("follower_id", userId)
    .eq("following_id", profileId)
    .maybeSingle();
  if (error) throw new Error(error.message);
  return Boolean(data);
}

export function isUuid(value: string) {
  return /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(value);
}

/** Turns a database error into a sentence a person can act on. */
export function friendlyError(message: string) {
  // Written for people in the database's rate-limit trigger.
  if (/^Slow down:/.test(message)) return message;
  if (/duplicate key|already exists/.test(message)) return "That's already done.";
  if (/row-level security|permission denied/.test(message)) return "You need to be signed in as the owner to do that.";
  if (/check constraint/.test(message)) return "Something in that form isn't allowed. Check the fields and try again.";
  if (/Failed to fetch|NetworkError|fetch failed|Load failed/i.test(message)) return "Couldn't reach the server. Check your connection.";
  return "Something went wrong. Please try again.";
}

/**
 * Strips characters that have meaning in PostgREST filters. "_" stays (usernames
 * use it); as a LIKE wildcard it only ever widens a match by one character.
 */
export function cleanSearch(raw: string) {
  return raw
    .replace(/[,()*%\\:"']/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 60);
}

export async function searchAll(db: SupabaseClient, raw: string) {
  const q = cleanSearch(raw);
  if (q.length < 2) return { q, people: [] as Profile[], posts: [] as Post[] };
  const pattern = `%${q}%`;
  const [people, posts] = await Promise.all([
    db
      .from("profiles")
      .select("id, username, display_name, avatar_path, headline, bio, created_at")
      .or(`username.ilike.${pattern},display_name.ilike.${pattern},headline.ilike.${pattern}`)
      .limit(12),
    db
      .from("posts")
      .select(POST_SELECT)
      .or(`title.ilike.${pattern},body.ilike.${pattern}`)
      .order("like_count", { ascending: false })
      .order("created_at", { ascending: false })
      .limit(24),
  ]);
  if (people.error) throw new Error(people.error.message);
  if (posts.error) throw new Error(posts.error.message);
  return { q, people: (people.data ?? []) as Profile[], posts: (posts.data ?? []) as unknown as Post[] };
}
