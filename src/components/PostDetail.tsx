"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import type { RealtimePostgresChangesPayload } from "@supabase/supabase-js";
import { Avatar } from "./Avatar";
import { Comments } from "./Comments";
import { FollowButton } from "./FollowButton";
import { LikeButton } from "./LikeButton";
import { SkillChip } from "./SkillChip";
import { PostEditor } from "./PostEditor";
import { ReportButton } from "./ReportButton";
import { useNow } from "@/lib/clock";
import { isConfigured } from "@/lib/env";
import { fullDate, linkLabel, timeAgo } from "@/lib/format";
import { imageSize, publicImageUrl, thumbPath } from "@/lib/images";
import { fetchLikedIds, fetchPost, friendlyError } from "@/lib/queries";
import { useSession } from "@/lib/session";
import { getSkill, skillColors } from "@/lib/skills";
import { supabaseBrowser } from "@/lib/supabase/browser";
import { toast } from "@/lib/toast";
import type { Comment, Post } from "@/lib/types";
import { useOnReturn } from "@/lib/use-on-return";

export function PostDetail({
  initialPost,
  initialComments,
  serverNow,
}: {
  initialPost: Post;
  initialComments: Comment[];
  serverNow: number;
}) {
  const session = useSession();
  const router = useRouter();
  const now = useNow(serverNow);
  const [post, setPost] = useState(initialPost);
  // The server sent a newer copy (the page was kept in the background).
  const [seen, setSeen] = useState(initialPost);
  if (seen !== initialPost) {
    setSeen(initialPost);
    setPost(initialPost);
  }
  const [gone, setGone] = useState(false);
  const [liked, setLiked] = useState(false);
  const [editing, setEditing] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const userId = session.status === "signed-in" ? session.user.id : null;
  const isOwner = userId === post.author_id;
  const image = publicImageUrl("post-images", post.image_path);
  const skill = getSkill(post.skill_slug);
  const colors = skillColors(post.skill_slug);

  useEffect(() => {
    if (!userId) return;
    let active = true;
    fetchLikedIds(supabaseBrowser(), userId, [post.id]).then(
      (ids) => active && setLiked(ids.has(post.id)),
      () => {}, // Shown as not liked; liking again is harmless.
    );
    return () => {
      active = false;
    };
  }, [userId, post.id]);

  // Counts may have moved, or the flex may be gone, while the page wasn't shown.
  async function catchUp() {
    try {
      const latest = await fetchPost(supabaseBrowser(), post.id);
      if (latest) setPost(latest);
      else setGone(true);
    } catch {
      // Still readable as it was.
    }
  }
  const catchUpRef = useRef(catchUp);
  useEffect(() => {
    catchUpRef.current = catchUp;
  });
  useOnReturn(() => void catchUp());

  // Like and comment counts stay live while the page is open.
  useEffect(() => {
    if (!isConfigured) return;
    const db = supabaseBrowser();
    let joined = false;
    const channel = db
      .channel(`post-${post.id}-${Math.random().toString(36).slice(2)}`)
      .on(
        "postgres_changes",
        { event: "UPDATE", schema: "public", table: "posts", filter: `id=eq.${post.id}` },
        (payload: RealtimePostgresChangesPayload<Post>) => {
          const row = payload.new as Post;
          setPost((p) => ({ ...p, like_count: row.like_count, comment_count: row.comment_count }));
        },
      )
      .subscribe((status) => {
        if (status !== "SUBSCRIBED") return;
        if (joined) void catchUpRef.current(); // Reconnected: catch up on what was missed.
        joined = true;
      });
    return () => {
      void db.removeChannel(channel);
    };
  }, [post.id]);

  async function share() {
    const url = `${window.location.origin}/p/${post.id}`;
    if (navigator.share) {
      try {
        await navigator.share({ title: post.title, url });
        return;
      } catch (e) {
        if (e instanceof Error && e.name === "AbortError") return; // Closed the share sheet.
        // Sharing isn't available here: copy the link instead.
      }
    }
    try {
      await navigator.clipboard.writeText(url);
      toast("Link copied");
    } catch {
      toast("Couldn't copy the link", { tone: "error" });
    }
  }

  async function remove() {
    if (!window.confirm("Delete this flex? This can't be undone.")) return;
    setDeleting(true);
    setError(null);
    const db = supabaseBrowser();
    const { error: failure } = await db.from("posts").delete().eq("id", post.id);
    if (failure) {
      setError(friendlyError(failure.message));
      setDeleting(false);
      return;
    }
    if (post.image_path) await db.storage.from("post-images").remove([post.image_path, thumbPath(post.image_path)]);
    toast("Flex deleted");
    // Replaces this page, so Back doesn't return to a flex that's gone.
    router.replace(`/u/${post.author.username}`);
    router.refresh();
  }

  if (gone) {
    return (
      <div className="card mx-auto flex max-w-xl flex-col items-center gap-3 px-6 py-14 text-center">
        <h1 className="display text-2xl font-extrabold">This flex isn&apos;t available</h1>
        <p className="text-muted">It was deleted or hidden since you last saw it.</p>
        <Link href="/" className="btn btn-primary mt-2">
          Back to the feed
        </Link>
      </div>
    );
  }

  return (
    <article className="card grid overflow-hidden lg:grid-cols-[minmax(0,1.15fr)_minmax(0,1fr)]">
      <div className="relative bg-paper lg:min-h-[560px]">
        {image ? (
          // eslint-disable-next-line @next/next/no-img-element -- resized to 1600px on upload
          <img
            src={image}
            alt={post.title}
            {...imageSize(post.image_path)}
            fetchPriority="high"
            className="h-auto max-h-[80vh] w-full object-contain lg:h-full lg:max-h-none"
          />
        ) : (
          <div
            className="flex aspect-[4/3] size-full flex-col justify-between p-8 lg:aspect-auto"
            style={{ background: colors.background, color: colors.ink }}
          >
            <span className="text-6xl" aria-hidden="true">
              {skill.emoji}
            </span>
            <p className="display-tight text-4xl leading-none font-extrabold sm:text-5xl">{post.title}</p>
          </div>
        )}
      </div>

      <div className="flex min-w-0 flex-col">
        <header className="flex items-center gap-3 border-b border-line p-5">
          <Link href={`/u/${post.author.username}`} tabIndex={-1} aria-hidden="true">
            <Avatar name={post.author.display_name} username={post.author.username} path={post.author.avatar_path} />
          </Link>
          <div className="min-w-0 flex-1 leading-tight">
            <Link href={`/u/${post.author.username}`} className="block truncate font-semibold hover:underline">
              {post.author.display_name}
            </Link>
            <p className="truncate text-sm text-muted">{post.author.headline || `@${post.author.username}`}</p>
          </div>
          {!isOwner && <FollowButton profileId={post.author_id} compact />}
        </header>

        <div className="flex flex-col gap-4 p-5">
          {post.hidden && (
            <p role="status" className="rounded-xl border border-danger/30 bg-danger/10 px-4 py-3 text-sm text-danger">
              This flex is hidden from everyone else because several people reported it.
            </p>
          )}
          <div className="flex flex-wrap items-center gap-2 text-sm text-muted">
            <SkillChip slug={post.skill_slug} />
            <time dateTime={post.created_at} title={fullDate(post.created_at)} suppressHydrationWarning>
              {timeAgo(post.created_at, now)}
            </time>
            {post.edited_at && (
              <span title={`Edited ${fullDate(post.edited_at)}`}>· edited</span>
            )}
          </div>
          {editing ? (
            <PostEditor
              post={post}
              onCancel={() => setEditing(false)}
              onSaved={(changes) => {
                setPost((p) => ({ ...p, ...changes }));
                setEditing(false);
                toast("Changes saved");
              }}
            />
          ) : (
            <>
          <h1 className="display text-2xl leading-tight font-extrabold break-words sm:text-3xl">{post.title}</h1>
          {post.body && <p className="text-[1.02rem] break-words whitespace-pre-line">{post.body}</p>}
          {post.link && (
            <a
              href={post.link}
              target="_blank"
              rel="noopener noreferrer nofollow ugc"
              className="btn btn-ghost self-start"
            >
              Open {linkLabel(post.link)} ↗
            </a>
          )}
            </>
          )}

          <div className="-ml-2 flex flex-wrap items-center gap-1">
            <LikeButton
              postId={post.id}
              likes={post.like_count}
              liked={liked && userId !== null}
              onChange={(value, change) => {
                setLiked(value);
                setPost((p) => ({ ...p, like_count: Math.max(0, p.like_count + change) }));
              }}
            />
            <button type="button" onClick={() => void share()} className="rounded-full px-3 py-1 font-semibold hover:bg-paper">
              Share
            </button>
            {isOwner && !editing && (
              <button type="button" onClick={() => setEditing(true)} className="rounded-full px-3 py-1 font-semibold hover:bg-paper">
                Edit
              </button>
            )}
            {!isOwner && userId && <ReportButton postId={post.id} />}
            {isOwner && (
              <button
                type="button"
                onClick={() => void remove()}
                disabled={deleting}
                aria-label="Delete this flex"
                className="rounded-full px-3 py-1 font-semibold text-danger hover:bg-paper disabled:opacity-50"
              >
                {deleting ? "Deleting…" : "Delete"}
              </button>
            )}
          </div>
          {error && (
            <p role="alert" className="text-sm text-danger">
              {error}
            </p>
          )}
        </div>

        <Comments
          postId={post.id}
          postAuthorId={post.author_id}
          total={post.comment_count}
          initialComments={initialComments}
          now={now}
        />
      </div>
    </article>
  );
}
