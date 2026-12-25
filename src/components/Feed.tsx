"use client";

import Link from "next/link";
import { useEffect, useId, useRef, useState } from "react";
import type { RealtimePostgresChangesPayload } from "@supabase/supabase-js";
import { PostCard } from "./PostCard";
import { useNow } from "@/lib/clock";
import { isConfigured } from "@/lib/env";
import { mergeNewest } from "@/lib/merge";
import {
  fetchIsFollowing,
  fetchLikedIds,
  fetchPost,
  fetchPosts,
  friendlyError,
  PAGE_SIZE,
  type FeedSort,
} from "@/lib/queries";
import { useSession } from "@/lib/session";
import { supabaseBrowser } from "@/lib/supabase/browser";
import type { Post } from "@/lib/types";
import { useOnReturn } from "@/lib/use-on-return";

type Tab = "everyone" | "following";

/** A flex that arrived live and waits behind the "new" button. */
type Waiting = { post: Post; followed: boolean };

type PostRow = Pick<Post, "id" | "author_id" | "skill_slug" | "like_count" | "comment_count">;

/**
 * The live grid of flexes. Starts with what the server rendered, then keeps
 * itself current over Supabase Realtime: new posts wait behind a "show" pill,
 * like and comment counts update in place, deleted posts disappear. Coming back
 * to the page or reconnecting fetches whatever was missed.
 */
export function Feed({
  initialPosts,
  serverNow,
  skill,
  authorId,
  showTabs = false,
  showSort = false,
  live = true,
  pageable = true,
  empty,
}: {
  initialPosts: Post[];
  serverNow: number;
  skill?: string;
  authorId?: string;
  showTabs?: boolean;
  /** Offer "Latest / Top this week". */
  showSort?: boolean;
  /** Listen for new flexes and count changes over Realtime. */
  live?: boolean;
  /** Load older flexes as the person scrolls. */
  pageable?: boolean;
  empty: React.ReactNode;
}) {
  const session = useSession();
  const now = useNow(serverNow);
  const panelId = useId();
  const userId = session.status === "signed-in" ? session.user.id : null;

  const [tab, setTab] = useState<Tab>("everyone");
  const [sort, setSort] = useState<FeedSort>("latest");
  const [posts, setPosts] = useState(initialPosts);
  const [waiting, setWaiting] = useState<Waiting[]>([]);
  const [fresh, setFresh] = useState<Set<string>>(() => new Set());
  const [hasMore, setHasMore] = useState(pageable && initialPosts.length === PAGE_SIZE);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [liked, setLike] = useLikes(userId, posts);
  const sentinel = useRef<HTMLDivElement>(null);
  /** Goes up with every full load, so answers to an older request are ignored. */
  const turn = useRef(0);

  function showNewest(list: Post[], newest: Post[]) {
    if (!pageable) {
      setPosts(newest);
      return;
    }
    const merged = mergeNewest(list, newest, PAGE_SIZE);
    setPosts(merged.posts);
    if (merged.more !== null) setHasMore(merged.more);
    setWaiting((all) => all.filter((w) => !newest.some((p) => p.id === w.post.id)));
  }

  // The server sent a newer page: this feed was kept in the background, or something called refresh().
  const [seen, setSeen] = useState(initialPosts);
  if (seen !== initialPosts) {
    setSeen(initialPosts);
    if (tab === "everyone" && sort === "latest") showNewest(posts, initialPosts);
  }

  const filter = { skill, authorId, sort, followedBy: tab === "following" && userId ? userId : undefined };

  /** Fetches the first page again without disturbing what's on screen. */
  async function catchUp() {
    if (!isConfigured || !live) return;
    const started = turn.current;
    try {
      const newest = await fetchPosts(supabaseBrowser(), filter);
      if (started !== turn.current) return;
      if (sort === "latest") showNewest(current.current.posts, newest);
      else {
        setPosts(newest);
        setHasMore(pageable && newest.length === PAGE_SIZE);
      }
    } catch {
      // Nothing was asked for, so there's nothing to report: the old list stays.
    }
  }
  useOnReturn(() => void catchUp());

  // What the live connection needs to know, without reconnecting when it changes.
  const current = useRef({ posts, userId, showTabs, catchUp });
  useEffect(() => {
    current.current = { posts, userId, showTabs, catchUp };
  });

  // Live updates.
  useEffect(() => {
    if (!isConfigured || !live) return;
    const db = supabaseBrowser();
    const channel = db.channel(`feed-${skill ?? "all"}-${authorId ?? "everyone"}-${Math.random().toString(36).slice(2)}`);
    const serverFilter = skill ? `skill_slug=eq.${skill}` : authorId ? `author_id=eq.${authorId}` : undefined;
    let joined = false;

    async function add(row: PostRow) {
      const me = current.current.showTabs ? current.current.userId : null;
      const [post, followed] = await Promise.all([
        fetchPost(db, row.id),
        me ? fetchIsFollowing(db, me, row.author_id) : false,
      ]);
      if (post) setWaiting((list) => (list.some((w) => w.post.id === post.id) ? list : [{ post, followed }, ...list]));
    }

    channel
      .on(
        "postgres_changes",
        { event: "INSERT", schema: "public", table: "posts", filter: serverFilter },
        (payload: RealtimePostgresChangesPayload<PostRow>) => {
          // A flex that can't be read right now turns up with the next catch-up.
          add(payload.new as PostRow).catch(() => {});
        },
      )
      .on(
        "postgres_changes",
        { event: "UPDATE", schema: "public", table: "posts", filter: serverFilter },
        (payload: RealtimePostgresChangesPayload<PostRow>) => {
          const row = payload.new as PostRow;
          const patch = (p: Post) =>
            p.id === row.id ? { ...p, like_count: row.like_count, comment_count: row.comment_count } : p;
          setPosts((list) => list.map(patch));
          setWaiting((list) => list.map((w) => ({ ...w, post: patch(w.post) })));
        },
      )
      .on(
        "postgres_changes",
        { event: "DELETE", schema: "public", table: "posts" },
        (payload: RealtimePostgresChangesPayload<PostRow>) => {
          const id = (payload.old as Partial<PostRow>).id;
          if (!id) return;
          setPosts((list) => list.filter((p) => p.id !== id));
          setWaiting((list) => list.filter((w) => w.post.id !== id));
        },
      )
      .subscribe((status) => {
        if (status !== "SUBSCRIBED") return;
        if (joined) void current.current.catchUp();
        joined = true;
      });

    return () => {
      void db.removeChannel(channel);
    };
  }, [skill, authorId, live]);

  const visibleWaiting = sort === "top" ? [] : waiting.filter((w) => tab === "everyone" || w.followed).map((w) => w.post);

  function showWaiting() {
    const ids = new Set(visibleWaiting.map((p) => p.id));
    setFresh(ids);
    setPosts((list) => [...visibleWaiting, ...list.filter((p) => !ids.has(p.id))]);
    setWaiting((list) => list.filter((w) => !ids.has(w.post.id)));
    window.scrollTo({ top: 0, behavior: "smooth" });
  }

  async function reload(nextTab: Tab, nextSort: FeedSort) {
    const mine = ++turn.current; // The last pick wins, however slow the ones before it are.
    setError(null);
    if (nextTab === tab && nextSort === sort) {
      setLoading(false);
      return;
    }
    setLoading(true);
    try {
      const list = await fetchPosts(supabaseBrowser(), {
        skill,
        authorId,
        sort: nextSort,
        followedBy: nextTab === "following" && userId ? userId : undefined,
      });
      if (mine !== turn.current) return;
      setTab(nextTab);
      setSort(nextSort);
      setPosts(list);
      setFresh(new Set());
      setWaiting((all) => all.filter((w) => !list.some((p) => p.id === w.post.id)));
      setHasMore(pageable && list.length === PAGE_SIZE);
    } catch (e) {
      if (mine === turn.current) setError(friendlyError(e instanceof Error ? e.message : String(e)));
    } finally {
      if (mine === turn.current) setLoading(false);
    }
  }

  const loadMoreRef = useRef(loadMore);
  const reloadRef = useRef(reload);
  useEffect(() => {
    loadMoreRef.current = loadMore;
    reloadRef.current = reload;
  });

  // Signing out (or switching account) leaves the Following tab: it belonged to the old account.
  const lastUser = useRef(userId);
  useEffect(() => {
    if (lastUser.current === userId) return;
    const wasSignedIn = lastUser.current !== null;
    lastUser.current = userId;
    if (!wasSignedIn) return;
    setWaiting((list) => list.map((w) => ({ ...w, followed: false })));
    if (tab === "following") void reloadRef.current("everyone", sort);
  }, [userId, tab, sort]);

  async function loadMore() {
    const last = posts.at(-1);
    if (!last || loading) return;
    const mine = turn.current;
    setLoading(true);
    setError(null);
    try {
      const more = await fetchPosts(
        supabaseBrowser(),
        sort === "top" ? { ...filter, offset: posts.length } : { ...filter, before: last },
      );
      if (mine !== turn.current) return;
      setPosts((list) => [...list, ...more.filter((p) => !list.some((q) => q.id === p.id))]);
      setHasMore(more.length === PAGE_SIZE);
    } catch (e) {
      if (mine === turn.current) setError(friendlyError(e instanceof Error ? e.message : String(e)));
    } finally {
      if (mine === turn.current) setLoading(false);
    }
  }

  // Load the next page when the bottom of the grid scrolls into view. Watching
  // again after each page keeps going on screens taller than one page.
  useEffect(() => {
    const node = sentinel.current;
    if (!node || !hasMore) return;
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((e) => e.isIntersecting)) void loadMoreRef.current();
      },
      { rootMargin: "600px 0px" },
    );
    observer.observe(node);
    return () => observer.disconnect();
  }, [hasMore, posts.length]);

  function like(post: Post, isLiked: boolean, change: number) {
    setLike(post.id, isLiked);
    // Count changes arrive over Realtime too; this keeps the click instant.
    setPosts((list) =>
      list.map((p) => (p.id === post.id ? { ...p, like_count: Math.max(0, p.like_count + change) } : p)),
    );
  }

  function onTabKey(event: React.KeyboardEvent<HTMLDivElement>) {
    if (event.key !== "ArrowRight" && event.key !== "ArrowLeft") return;
    const other = event.currentTarget.querySelector<HTMLButtonElement>('[role="tab"][aria-selected="false"]:not(:disabled)');
    if (!other) return;
    event.preventDefault();
    other.focus();
    other.click();
  }

  return (
    <div className="flex flex-col gap-5">
      {(showTabs || showSort) && (
        <div className="flex flex-wrap items-center justify-between gap-3">
          {showTabs ? (
            <div className="flex items-center gap-2" role="tablist" aria-label="Whose flexes" onKeyDown={onTabKey}>
              {(["everyone", "following"] as const).map((name) => {
                const disabled = name === "following" && !userId;
                return (
                  <button
                    key={name}
                    type="button"
                    role="tab"
                    id={`${panelId}-${name}`}
                    aria-selected={tab === name}
                    aria-controls={panelId}
                    tabIndex={tab === name ? 0 : -1}
                    disabled={disabled}
                    title={disabled ? "Sign in to see people you follow" : undefined}
                    onClick={() => void reload(name, sort)}
                    className={`btn px-4 py-2 text-sm ${tab === name ? "btn-ink" : "btn-ghost"}`}
                  >
                    {name === "everyone" ? "Everyone" : "Following"}
                  </button>
                );
              })}
            </div>
          ) : (
            <span />
          )}
          {showSort && (
            <div className="flex items-center rounded-full border-[1.5px] border-line bg-card p-1 text-sm" role="group" aria-label="Sort flexes">
              {(["latest", "top"] as const).map((name) => (
                <button
                  key={name}
                  type="button"
                  aria-pressed={sort === name}
                  onClick={() => void reload(tab, name)}
                  className={`rounded-full px-3 py-1.5 font-semibold transition-colors ${sort === name ? "bg-ink text-paper" : "text-muted hover:text-ink"}`}
                >
                  {name === "latest" ? "Latest" : "Top this week"}
                </button>
              ))}
            </div>
          )}
        </div>
      )}

      {visibleWaiting.length > 0 && (
        <div className="sticky top-20 z-20 flex justify-center">
          <button type="button" onClick={showWaiting} className="btn btn-primary rise-in shadow-card">
            ↑ {visibleWaiting.length} new {visibleWaiting.length === 1 ? "flex" : "flexes"}
          </button>
        </div>
      )}

      {error && (
        <p role="status" className="rounded-xl border border-danger/30 bg-danger/10 px-4 py-3 text-sm text-danger">
          {error}
        </p>
      )}

      <div
        id={panelId}
        className="flex flex-col gap-5"
        aria-busy={loading}
        {...(showTabs ? { role: "tabpanel", "aria-labelledby": `${panelId}-${tab}` } : {})}
      >
        {posts.length === 0 ? (
          sort === "top" ? (
            <div className="card px-6 py-12 text-center">
              <p className="display text-xl font-bold">Nothing in the last 7 days yet.</p>
              <p className="mt-2 text-muted">Switch to Latest to see older flexes.</p>
            </div>
          ) : tab === "following" ? (
            <div className="card px-6 py-12 text-center">
              <p className="display text-xl font-bold">Nothing from people you follow yet.</p>
              <p className="mt-2 text-muted">Follow makers from their profile to fill this tab.</p>
            </div>
          ) : (
            empty
          )
        ) : (
          <ul className="grid grid-cols-1 gap-5 sm:grid-cols-2 lg:grid-cols-3" data-testid="feed">
            {posts.map((post, index) => (
              <li key={post.id} className="flex">
                <div className="flex w-full">
                  <PostCardSlot
                    post={post}
                    priority={index < 3}
                    liked={liked.has(post.id)}
                    onLike={(value, change) => like(post, value, change)}
                    now={now}
                    fresh={fresh.has(post.id)}
                  />
                </div>
              </li>
            ))}
          </ul>
        )}

        {hasMore && posts.length > 0 && (
          <div ref={sentinel} className="flex justify-center">
            <button type="button" className="btn btn-ghost" onClick={() => void loadMore()} disabled={loading}>
              {loading ? "Loading…" : "Load more"}
            </button>
          </div>
        )}
        {!hasMore && posts.length > PAGE_SIZE && (
          <p className="text-center text-sm text-muted">You&apos;re all caught up.</p>
        )}
      </div>
    </div>
  );
}

/**
 * Which of these posts the signed-in person has liked. Checks again when the
 * page comes back from the background, and never mixes two accounts.
 */
function useLikes(userId: string | null, posts: Post[]) {
  const [likes, setLikes] = useState<{ userId: string | null; ids: Set<string> }>({ userId: null, ids: new Set() });
  const checked = useRef(new Set<string>());
  /** Clicked here, so this page knows better than an answer that was on its way. */
  const clicked = useRef(new Set<string>());

  useEffect(() => {
    checked.current = new Set();
    clicked.current = new Set();
  }, [userId]);

  useEffect(() => {
    if (!userId) return;
    const unchecked = posts.map((p) => p.id).filter((id) => !checked.current.has(id));
    if (!unchecked.length) return;
    const asked = checked.current;
    for (const id of unchecked) asked.add(id);
    fetchLikedIds(supabaseBrowser(), userId, unchecked).then(
      (found) => {
        const answered = unchecked.filter((id) => !clicked.current.has(id));
        setLikes((state) => {
          const ids = new Set(state.userId === userId ? state.ids : []);
          for (const id of answered) {
            if (found.has(id)) ids.add(id);
            else ids.delete(id);
          }
          return { userId, ids };
        });
      },
      () => {
        // Ask again with the next change to the list.
        for (const id of unchecked) asked.delete(id);
      },
    );
  }, [posts, userId]);

  function setLike(id: string, isLiked: boolean) {
    clicked.current.add(id);
    setLikes((state) => {
      const ids = new Set(state.userId === userId ? state.ids : []);
      if (isLiked) ids.add(id);
      else ids.delete(id);
      return { userId, ids };
    });
  }

  return [likes.userId === userId ? likes.ids : NONE, setLike] as const;
}

const NONE: ReadonlySet<string> = new Set();

function PostCardSlot(props: React.ComponentProps<typeof PostCard>) {
  return (
    <div className="w-full [&>article]:h-full">
      <PostCard {...props} />
    </div>
  );
}

export function EmptyFeed({ skillName }: { skillName?: string }) {
  return (
    <div className="card flex flex-col items-center gap-4 px-6 py-14 text-center">
      <p className="display text-2xl font-extrabold">
        {skillName ? `No ${skillName.toLowerCase()} flexes yet.` : "No flexes yet."}
      </p>
      <p className="max-w-sm text-muted">Be the first. Post something you made, learned or finally finished.</p>
      <Link href="/new" className="btn btn-primary">
        Flex it
      </Link>
    </div>
  );
}
