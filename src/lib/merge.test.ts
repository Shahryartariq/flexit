import { describe, expect, it } from "vitest";
import { mergeNewest } from "./merge";
import type { Post } from "./types";

/** Posts named a, b, c…; a higher minute is newer. */
const post = (id: string, minute: number, likes = 0) =>
  ({ id, created_at: new Date(Date.UTC(2026, 10, 1, 12, minute)).toISOString(), like_count: likes }) as Post;
const ids = (posts: Post[]) => posts.map((p) => p.id).join("");

describe("mergeNewest", () => {
  const list = [post("e", 5), post("d", 4), post("c", 3), post("b", 2), post("a", 1)];

  it("puts new flexes on top and keeps older pages", () => {
    const result = mergeNewest(list, [post("f", 6), post("e", 5), post("d", 4)], 3);
    expect(ids(result.posts)).toBe("fedcba");
    expect(result.more).toBeNull();
  });
  it("drops flexes deleted inside the new page's span, and only those", () => {
    const result = mergeNewest(list, [post("e", 5), post("c", 3), post("b", 2)], 3);
    expect(ids(result.posts)).toBe("ecba");
  });
  it("takes new counts from the new page", () => {
    const result = mergeNewest(list, [post("e", 5, 7), post("d", 4), post("c", 3)], 3);
    expect(result.posts[0].like_count).toBe(7);
  });
  it("starts over when more than a page was missed, so there's no silent gap", () => {
    const result = mergeNewest(list, [post("z", 30), post("y", 29), post("x", 28)], 3);
    expect(ids(result.posts)).toBe("zyx");
    expect(result.more).toBe(true);
  });
  it("trusts a short page as the whole list", () => {
    expect(mergeNewest(list, [post("e", 5)], 3)).toEqual({ posts: [post("e", 5)], more: false });
    expect(mergeNewest(list, [], 3)).toEqual({ posts: [], more: false });
  });
  it("settles equal times by id, like the database", () => {
    const tied = [post("c", 1), post("b", 1), post("a", 1)];
    expect(ids(mergeNewest(tied, [post("c", 1), post("b", 1)], 2).posts)).toBe("cba");
  });
});
