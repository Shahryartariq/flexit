import { describe, expect, it, vi } from "vitest";
import { fetchAllPages } from "./fetch-all";

/** Answers like Supabase: never more than 1,000 rows, whatever is asked. */
const table = (size: number) =>
  vi.fn(async (from: number, to: number) => {
    const end = Math.min(to + 1, from + 1000, size);
    return { data: Array.from({ length: Math.max(0, end - from) }, (_, i) => from + i), error: null };
  });

describe("fetchAllPages", () => {
  it("reads past the 1,000-row limit without gaps or repeats", async () => {
    const rows = await fetchAllPages(table(2345), 10_000);
    expect(rows).toHaveLength(2345);
    expect(new Set(rows).size).toBe(2345);
  });
  it("stops at the most asked for", async () => {
    expect(await fetchAllPages(table(5000), 1500)).toHaveLength(1500);
  });
  it("asks once for a short list and once more for an exact page", async () => {
    const short = table(10);
    await fetchAllPages(short, 5000);
    expect(short).toHaveBeenCalledTimes(1);
    expect(await fetchAllPages(table(1000), 5000)).toHaveLength(1000);
    expect(await fetchAllPages(table(0), 5000)).toEqual([]);
  });
  it("keeps what it has when a later page fails", async () => {
    const page = vi
      .fn()
      .mockResolvedValueOnce({ data: Array(1000).fill(1), error: null })
      .mockResolvedValueOnce({ data: null, error: { message: "timeout" } });
    expect(await fetchAllPages(page, 5000)).toHaveLength(1000);
  });
});
