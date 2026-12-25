"use client";

import { usePathname, useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { fetchIsFollowing, friendlyError } from "@/lib/queries";
import { useSession } from "@/lib/session";
import { supabaseBrowser } from "@/lib/supabase/browser";
import { toast } from "@/lib/toast";

export function FollowButton({
  profileId,
  compact = false,
  onChange,
}: {
  profileId: string;
  compact?: boolean;
  onChange?: (following: boolean) => void;
}) {
  const session = useSession();
  const router = useRouter();
  const pathname = usePathname();
  const userId = session.status === "signed-in" ? session.user.id : null;
  const [following, setFollowing] = useState<boolean | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!userId || userId === profileId) return;
    let active = true;
    fetchIsFollowing(supabaseBrowser(), userId, profileId).then(
      (value) => active && setFollowing(value),
      // Unknown: offer "Follow", which is harmless when they already do.
      () => active && setFollowing((value) => value ?? false),
    );
    return () => {
      active = false;
    };
  }, [userId, profileId]);

  if (userId === profileId) return null;

  async function toggle() {
    if (!userId) {
      router.push(`/sign-in?next=${encodeURIComponent(pathname)}`);
      return;
    }
    const next = !following;
    setBusy(true);
    const db = supabaseBrowser().from("follows");
    const { error: failure } = next
      ? await db.insert({ following_id: profileId })
      : await db.delete().eq("follower_id", userId).eq("following_id", profileId);
    setBusy(false);
    const already = failure && /duplicate key/.test(failure.message);
    if (failure && !already) {
      toast(friendlyError(failure.message), { tone: "error" });
      return;
    }
    setFollowing(next);
    if (!already) onChange?.(next);
  }

  const isFollowing = Boolean(userId && following);
  return (
    <button
      type="button"
      onClick={() => void toggle()}
      disabled={busy || (Boolean(userId) && following === null)}
      aria-pressed={isFollowing}
      className={`btn ${isFollowing ? "btn-ghost" : "btn-ink"} ${compact ? "px-3.5 py-1.5 text-sm" : ""}`}
    >
      {isFollowing ? "Following" : "Follow"}
    </button>
  );
}
