import type { MetadataRoute } from "next";
import { connection } from "next/server";
import { fetchAllPages } from "@/lib/fetch-all";
import { isConfigured, SITE_URL } from "@/lib/env";
import { SKILLS } from "@/lib/skills";
import { supabasePublic } from "@/lib/supabase/public";

/** A sitemap holds 50,000 addresses at most. */
const MOST = 24_000;

export default async function sitemap(): Promise<MetadataRoute.Sitemap> {
  // New flexes and people appear in the sitemap right away.
  await connection();
  const pages: MetadataRoute.Sitemap = [
    { url: `${SITE_URL}/`, changeFrequency: "hourly", priority: 1 },
    ...SKILLS.map((skill) => ({
      url: `${SITE_URL}/s/${skill.slug}`,
      changeFrequency: "hourly" as const,
      priority: 0.7,
    })),
    { url: `${SITE_URL}/privacy`, changeFrequency: "yearly", priority: 0.2 },
  ];
  if (!isConfigured) return pages;

  const db = supabasePublic();
  const [posts, profiles] = await Promise.all([
    fetchAllPages(
      (from, to) =>
        db.from("posts").select("id, created_at, edited_at").order("created_at", { ascending: false }).order("id").range(from, to),
      MOST,
    ),
    fetchAllPages(
      (from, to) =>
        db.from("profiles").select("username, created_at").order("created_at", { ascending: false }).order("id").range(from, to),
      MOST,
    ),
  ]);
  for (const post of posts) {
    pages.push({ url: `${SITE_URL}/p/${post.id}`, lastModified: post.edited_at ?? post.created_at, priority: 0.6 });
  }
  for (const profile of profiles) {
    pages.push({ url: `${SITE_URL}/u/${profile.username}`, lastModified: profile.created_at, priority: 0.5 });
  }
  return pages;
}
