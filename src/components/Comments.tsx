"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import type { RealtimePostgresChangesPayload } from "@supabase/supabase-js";
import { Avatar } from "./Avatar";
import { isConfigured } from "@/lib/env";
import { count, timeAgo } from "@/lib/format";
import { COMMENTS_PAGE, fetchComments, friendlyError } from "@/lib/queries";
import { useSession } from "@/lib/session";
import { supabaseBrowser } from "@/lib/supabase/browser";
import { COMMENT_SELECT, type Comment } from "@/lib/types";
import { useOnReturn } from "@/lib/use-on-return";
import { commentSchema, firstIssue } from "@/lib/validation";

/** Adds comments that aren't in the list yet and keeps it in reading order, oldest first. */
function withComments(list: Comment[], more: Comment[]) {
  const known = new Set(list.map((c) => c.id));
  const added = more.filter((c) => !known.has(c.id));
  if (!added.length) return list;
  return [...list, ...added].sort((a, b) => Date.parse(a.created_at) - Date.parse(b.created_at));
}

export function Comments({
  postId,
  postAuthorId,
  total,
  initialComments,
  now,
}: {
  postId: string;
  postAuthorId: string;
  /** All comments on the flex; `initialComments` are only the latest ones. */
  total: number;
  initialComments: Comment[];
  now: number;
}) {
  const session = useSession();
  const pathname = usePathname();
  const [comments, setComments] = useState(initialComments);
  const [hasOlder, setHasOlder] = useState(initialComments.length === COMMENTS_PAGE);
  const [loadingOlder, setLoadingOlder] = useState(false);
  const [draft, setDraft] = useState("");
  const [sending, setSending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const userId = session.status === "signed-in" ? session.user.id : null;

  // An unsent comment belongs to the person who typed it.
  const [draftOwner, setDraftOwner] = useState(userId);
  if (draftOwner !== userId) {
    setDraftOwner(userId);
    setDraft("");
    setError(null);
  }

  /** Reads the latest comments again: some were missed, or deleted, while nobody was listening. */
  async function catchUp() {
    try {
      const latest = await fetchComments(supabaseBrowser(), postId);
      const full = latest.length === COMMENTS_PAGE;
      const from = full ? Date.parse(latest[0].created_at) : -Infinity;
      setComments((list) => withComments(latest, list.filter((c) => Date.parse(c.created_at) < from)));
      if (!full) setHasOlder(false);
    } catch {
      // Still readable as it was.
    }
  }
  const catchUpRef = useRef(catchUp);
  useEffect(() => {
    catchUpRef.current = catchUp;
  });
  useOnReturn(() => void catchUp());

  useEffect(() => {
    if (!isConfigured) return;
    const db = supabaseBrowser();
    let joined = false;
    const channel = db
      .channel(`comments-${postId}-${Math.random().toString(36).slice(2)}`)
      .on(
        "postgres_changes",
        { event: "INSERT", schema: "public", table: "comments", filter: `post_id=eq.${postId}` },
        (payload: RealtimePostgresChangesPayload<{ id: string }>) => {
          const id = (payload.new as { id: string }).id;
          void db
            .from("comments")
            .select(COMMENT_SELECT)
            .eq("id", id)
            .maybeSingle()
            .then(({ data }) => {
              if (!data) return;
              setComments((list) => withComments(list, [data as unknown as Comment]));
            });
        },
      )
      .on(
        "postgres_changes",
        { event: "DELETE", schema: "public", table: "comments" },
        (payload: RealtimePostgresChangesPayload<{ id: string }>) => {
          const id = (payload.old as { id?: string }).id;
          if (id) setComments((list) => list.filter((c) => c.id !== id));
        },
      )
      .subscribe((status) => {
        if (status !== "SUBSCRIBED") return;
        if (joined) void catchUpRef.current();
        joined = true;
      });
    return () => {
      void db.removeChannel(channel);
    };
  }, [postId]);

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    if (sending) return; // Enter submits even while the button is disabled.
    const parsed = commentSchema.safeParse(draft);
    if (!parsed.success) {
      setError(firstIssue(parsed.error));
      return;
    }
    setSending(true);
    setError(null);
    const { data, error: failure } = await supabaseBrowser()
      .from("comments")
      .insert({ post_id: postId, body: parsed.data })
      .select(COMMENT_SELECT)
      .single();
    setSending(false);
    if (failure) {
      setError(friendlyError(failure.message));
      return;
    }
    setComments((list) => withComments(list, [data as unknown as Comment]));
    setDraft("");
  }

  async function loadOlder() {
    const oldest = comments[0];
    if (!oldest) return;
    setLoadingOlder(true);
    setError(null);
    try {
      const older = await fetchComments(supabaseBrowser(), postId, oldest);
      setComments((list) => withComments(list, older));
      setHasOlder(older.length === COMMENTS_PAGE);
    } catch (e) {
      setError(friendlyError(e instanceof Error ? e.message : String(e)));
    } finally {
      setLoadingOlder(false);
    }
  }

  // With everything loaded the list is the count; otherwise trust the database's.
  const shown = hasOlder ? Math.max(total, comments.length) : comments.length;

  async function remove(id: string) {
    const { error: failure } = await supabaseBrowser().from("comments").delete().eq("id", id);
    if (failure) setError(friendlyError(failure.message));
    else setComments((list) => list.filter((c) => c.id !== id));
  }

  return (
    <section id="comments" className="flex flex-1 flex-col border-t border-line" aria-labelledby="comments-title">
      <h2 id="comments-title" className="px-5 pt-4 text-sm font-semibold text-muted">
        {shown === 0 ? "No comments yet" : `Comments · ${count(shown)}`}
      </h2>
      <ol className="flex max-h-[420px] flex-col gap-4 overflow-y-auto px-5 py-4" data-testid="comments">
        {hasOlder && (
          <li className="flex justify-center">
            <button type="button" className="btn btn-ghost text-sm" onClick={() => void loadOlder()} disabled={loadingOlder}>
              {loadingOlder ? "Loading…" : "Show older comments"}
            </button>
          </li>
        )}
        {comments.map((comment) => (
          <li key={comment.id} className="flex gap-3">
            <Link href={`/u/${comment.author.username}`} className="shrink-0" tabIndex={-1} aria-hidden="true">
              <Avatar
                name={comment.author.display_name}
                username={comment.author.username}
                path={comment.author.avatar_path}
                size="sm"
              />
            </Link>
            <div className="min-w-0 flex-1 text-sm">
              <p>
                <Link href={`/u/${comment.author.username}`} className="font-semibold hover:underline">
                  {comment.author.display_name}
                </Link>{" "}
                <span className="break-words whitespace-pre-line">{comment.body}</span>
              </p>
              <p className="mt-0.5 flex gap-3 text-xs text-muted">
                <time dateTime={comment.created_at} suppressHydrationWarning>
                  {timeAgo(comment.created_at, now)}
                </time>
                {userId && (userId === comment.author_id || userId === postAuthorId) && (
                  <button
                    type="button"
                    className="hover:text-danger"
                    aria-label="Delete comment"
                    onClick={() => void remove(comment.id)}
                  >
                    Delete
                  </button>
                )}
              </p>
            </div>
          </li>
        ))}
      </ol>

      <div className="mt-auto border-t border-line p-4">
        {session.status === "signed-in" ? (
          <form onSubmit={submit} className="flex items-end gap-2">
            <label htmlFor="comment" className="sr-only">
              Add a comment
            </label>
            <textarea
              id="comment"
              rows={1}
              maxLength={500}
              value={draft}
              onChange={(e) => setDraft(e.target.value)}
              onKeyDown={(e) => {
                // While composing (Japanese, Chinese…), Enter picks a word.
                if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
                  e.preventDefault();
                  e.currentTarget.form?.requestSubmit();
                }
              }}
              placeholder="Say something nice…"
              className="field min-h-11 resize-none"
            />
            <button type="submit" className="btn btn-ink" disabled={sending || !draft.trim()}>
              {sending ? "…" : "Post"}
            </button>
          </form>
        ) : session.status === "signed-out" ? (
          <p className="text-sm text-muted">
            <Link href={`/sign-in?next=${encodeURIComponent(pathname)}`} className="font-semibold text-ink underline">
              Sign in
            </Link>{" "}
            to comment.
          </p>
        ) : null}
        {error && (
          <p role="alert" className="mt-2 text-sm text-danger">
            {error}
          </p>
        )}
      </div>
    </section>
  );
}
