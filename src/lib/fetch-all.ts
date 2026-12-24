type Page<T> = PromiseLike<{ data: T[] | null; error: { message: string } | null }>;

/** Supabase answers with 1,000 rows at most, however many were asked for. */
const ROWS_PER_REQUEST = 1000;

/** Reads a list to its end, page by page, up to `most` rows. Keeps what it has if a later page fails. */
export async function fetchAllPages<T>(page: (from: number, to: number) => Page<T>, most: number) {
  const rows: T[] = [];
  while (rows.length < most) {
    const { data, error } = await page(rows.length, Math.min(rows.length + ROWS_PER_REQUEST, most) - 1);
    if (error || !data) break;
    rows.push(...data);
    if (data.length < ROWS_PER_REQUEST) break;
  }
  return rows;
}
