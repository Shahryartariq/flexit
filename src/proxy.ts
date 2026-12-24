import { NextResponse, type NextRequest } from "next/server";
import { findSkill } from "@/lib/skills";

const SUPABASE_URL = process.env.FLEXIT_SUPABASE_URL ?? "";
const SUPABASE_KEY = process.env.FLEXIT_SUPABASE_KEY ?? "";
const isConfigured = Boolean(SUPABASE_URL && SUPABASE_KEY);

/**
 * Pages stream, so once rendering starts the status is 200. This check runs
 * first, so a missing flex, person or skill gets a real 404 (and
 * search engines drop dead links). Mixed-case usernames redirect to lowercase.
 * If Supabase is slow or down, the page renders as usual.
 */
export async function proxy(request: NextRequest) {
  const [, kind, raw] = request.nextUrl.pathname.split("/");
  let value: string;
  try {
    value = decodeURIComponent(raw ?? "");
  } catch {
    return missing(request); // Broken escapes, such as /u/%ff.
  }

  if (kind === "s") return findSkill(value) ? NextResponse.next() : missing(request);
  if (!isConfigured || request.headers.get("next-router-prefetch")) return NextResponse.next();

  if (kind === "u") {
    const username = value.toLowerCase();
    if (!/^[a-z0-9_]{3,20}$/.test(username)) return missing(request);
    if (username !== value) {
      const url = request.nextUrl.clone();
      url.pathname = `/u/${username}`;
      return NextResponse.redirect(url, 308);
    }
    const rows = await rest<unknown[]>(`profiles?select=id&username=eq.${username}&limit=1`);
    return rows && rows.length === 0 ? missing(request) : NextResponse.next();
  }

  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(value)) return missing(request);
  const exists = await rest<boolean>("rpc/flex_exists", { flex_id: value });
  return exists === false ? missing(request) : NextResponse.next();
}

function missing(request: NextRequest) {
  return NextResponse.rewrite(new URL("/_missing", request.url), { status: 404 });
}

async function rest<T>(path: string, body?: unknown): Promise<T | null> {
  try {
    const response = await fetch(`${SUPABASE_URL}/rest/v1/${path}`, {
      method: body ? "POST" : "GET",
      headers: {
        apikey: SUPABASE_KEY,
        "content-type": "application/json",
        accept: "application/json",
      },
      body: body ? JSON.stringify(body) : undefined,
      signal: AbortSignal.timeout(1500),
      cache: "no-store",
    });
    if (!response.ok) return null;
    return (await response.json()) as T;
  } catch {
    return null;
  }
}

export const config = {
  matcher: ["/p/:id", "/u/:username", "/s/:skill"],
};
