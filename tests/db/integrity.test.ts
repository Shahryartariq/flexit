import { afterAll, describe, expect, it } from "vitest";
import { actAs, closePool, createUser, getPool, inTransaction, tryQuery, type Db } from "./helpers";

afterAll(closePool);

/** A second connection whose work is committed, for tests about simultaneous requests. */
async function withConnections(count: number, fn: (connections: Db[]) => Promise<void>) {
  const connections = await Promise.all(Array.from({ length: count }, () => getPool().connect()));
  try {
    await fn(connections);
  } finally {
    for (const db of connections) {
      await db.query("rollback").catch(() => undefined);
      await db.query("reset role").catch(() => undefined);
      db.release();
    }
  }
}

async function deleteUsers(ids: string[]) {
  await getPool().query("delete from auth.users where id = any($1::uuid[])", [ids]);
}

/** Runs one statement as a signed-in person in its own committed transaction, like an API request does. */
async function request(db: Db, userId: string, sql: string, params: unknown[] = []) {
  await db.query("begin");
  try {
    await actAs(db, userId);
    const result = await db.query(sql, params);
    // Hold the transaction open long enough for the others to overlap it.
    await db.query("select pg_sleep(0.05)");
    await db.query("commit");
    return result;
  } catch (error) {
    await db.query("rollback");
    throw error;
  }
}

const POST = "insert into public.posts (skill_slug, title) values ('art', $1) returning id";

describe("rate limits", () => {
  it("still count flexes that were deleted", () =>
    inTransaction(async (db) => {
      const me = await createUser(db);
      await actAs(db, me);
      for (let i = 0; i < 10; i += 1) {
        const { rows } = await db.query(POST, [`Throwaway ${i}`]);
        await db.query("delete from public.posts where id = $1", [rows[0].id]);
      }
      expect(await tryQuery(db, POST, ["One too many"])).toMatch(/10 flexes an hour/);
    }));

  it("still count comments that were deleted, so nobody can be flooded with notifications", () =>
    inTransaction(async (db) => {
      const author = await createUser(db);
      const pest = await createUser(db);
      await actAs(db, author);
      const id = (await db.query(POST, ["Quiet flex"])).rows[0].id;
      await actAs(db, pest);
      for (let i = 0; i < 30; i += 1) {
        await db.query("insert into public.comments (post_id, body) values ($1, 'ping')", [id]);
        await db.query("delete from public.comments where author_id = $1", [pest]);
      }
      expect(await tryQuery(db, "insert into public.comments (post_id, body) values ($1, 'ping')", [id])).toMatch(
        /30 comments every 10 minutes/,
      );
    }));

  it("don't count requests that were refused", () =>
    inTransaction(async (db) => {
      const me = await createUser(db);
      await actAs(db, me);
      for (let i = 0; i < 15; i += 1) expect(await tryQuery(db, POST, ["no"])).toMatch(/check constraint/);
      expect(await tryQuery(db, POST, ["A real title"])).toBeNull();
    }));

  it("open up again once the window has passed", () =>
    inTransaction(async (db) => {
      const me = await createUser(db);
      await actAs(db, me);
      for (let i = 0; i < 10; i += 1) await db.query(POST, [`Flex ${i}`]);
      expect(await tryQuery(db, POST, ["Too soon"])).toMatch(/10 flexes an hour/);
      await db.query("reset role");
      await db.query("update private.recent_writes set created_at = now() - interval '61 minutes' where user_id = $1", [me]);
      await actAs(db, me);
      expect(await tryQuery(db, POST, ["An hour later"])).toBeNull();
    }));

  it("hold when many requests arrive at the same moment", async () => {
    let me = "";
    try {
      await withConnections(4, async (connections) => {
        me = await createUser(connections[0]);
        for (let i = 0; i < 9; i += 1) await request(connections[0], me, POST, [`Flex ${i}`]);
        const results = await Promise.allSettled(connections.map((db, i) => request(db, me, POST, [`Parallel ${i}`])));
        expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(1);
      });
      const { rows } = await getPool().query("select count(*)::int as n from public.posts where author_id = $1", [me]);
      expect(rows[0].n).toBe(10);
    } finally {
      await deleteUsers([me]);
    }
  });

  it("keep their records out of reach", () =>
    inTransaction(async (db) => {
      const me = await createUser(db);
      await actAs(db, me);
      expect(await tryQuery(db, "select 1 from private.recent_writes")).toMatch(/permission denied/);
      expect(await tryQuery(db, "delete from private.recent_writes")).toMatch(/permission denied/);
      await actAs(db, null);
      expect(await tryQuery(db, "select 1 from private.recent_writes")).toMatch(/permission denied/);
    }));
});

describe("simultaneous requests", () => {
  it("hide a flex when its third and last reports land together", async () => {
    const ids: string[] = [];
    try {
      await withConnections(3, async (connections) => {
        for (let i = 0; i < 4; i += 1) ids.push(await createUser(connections[0]));
        const [author, ...reporters] = ids;
        await connections[0].query("update public.profiles set created_at = now() - interval '2 days' where id = any($1::uuid[])", [ids]);
        const post = (await request(connections[0], author, POST, ["Reported by three"])).rows[0].id;
        await Promise.all(
          connections.map((db, i) =>
            request(db, reporters[i], "insert into public.reports (post_id, reason) values ($1, 'spam')", [post]),
          ),
        );
        const { rows } = await connections[0].query("select hidden from public.posts where id = $1", [post]);
        expect(rows[0].hidden).toBe(true);
      });
    } finally {
      await deleteUsers(ids);
    }
  });

  it("give both people an account when they pick the same username at once", async () => {
    const name = `race_${Date.now().toString(36)}`;
    const ids: string[] = [];
    try {
      await withConnections(2, async (connections) => {
        await Promise.all(connections.map((db) => db.query("begin")));
        ids.push(await createUser(connections[0], { username: name }));
        const second = createUser(connections[1], { username: name });
        await new Promise((resolve) => setTimeout(resolve, 100));
        await connections[0].query("commit");
        ids.push(await second);
        await connections[1].query("commit");
        const { rows } = await connections[0].query("select username from public.profiles where id = any($1::uuid[])", [ids]);
        expect(rows).toHaveLength(2);
        expect(rows.filter((row) => row.username === name)).toHaveLength(1);
      });
    } finally {
      await deleteUsers(ids);
    }
  });

  it("count every like exactly once", async () => {
    const ids: string[] = [];
    try {
      await withConnections(4, async (connections) => {
        for (let i = 0; i < 5; i += 1) ids.push(await createUser(connections[0]));
        const [author, ...fans] = ids;
        const post = (await request(connections[0], author, POST, ["Liked by four"])).rows[0].id;
        await Promise.all(
          connections.map((db, i) => request(db, fans[i], "insert into public.likes (post_id) values ($1)", [post])),
        );
        const { rows } = await connections[0].query("select like_count from public.posts where id = $1", [post]);
        expect(rows[0].like_count).toBe(4);
      });
    } finally {
      await deleteUsers(ids);
    }
  });
});

describe("edge cases in the rules", () => {
  it("accept content at the limit and refuse one character more, counting emoji as one", () =>
    inTransaction(async (db) => {
      const me = await createUser(db);
      await actAs(db, me);
      const insert = "insert into public.posts (skill_slug, title, body) values ('art', $1, $2)";
      expect(await tryQuery(db, insert, ["🎸".repeat(100), "🎸".repeat(1000)])).toBeNull();
      expect(await tryQuery(db, insert, ["x".repeat(101), ""])).toMatch(/check constraint/);
      expect(await tryQuery(db, insert, ["Fine", "x".repeat(1001)])).toMatch(/check constraint/);
      expect(await tryQuery(db, insert, ["🎸🎸", ""])).toMatch(/check constraint/);
      expect(await tryQuery(db, insert, ["   ", ""])).toMatch(/check constraint/);
      expect(await tryQuery(db, insert, [null, ""])).toMatch(/null value/);
    }));

  it("refuse likes, comments and reports on flexes that don't exist", () =>
    inTransaction(async (db) => {
      const me = await createUser(db);
      await actAs(db, me);
      const missing = "00000000-0000-4000-8000-000000000000";
      for (const sql of [
        "insert into public.likes (post_id) values ($1)",
        "insert into public.comments (post_id, body) values ($1, 'hello?')",
        "insert into public.reports (post_id, reason) values ($1, 'spam')",
      ]) {
        expect(await tryQuery(db, sql, [missing])).toMatch(/row-level security|foreign key/);
      }
    }));

  it("refuse the same like and the same follow twice", () =>
    inTransaction(async (db) => {
      const author = await createUser(db);
      const fan = await createUser(db);
      await actAs(db, author);
      const id = (await db.query(POST, ["Like me once"])).rows[0].id;
      await actAs(db, fan);
      expect(await tryQuery(db, "insert into public.likes (post_id) values ($1)", [id])).toBeNull();
      expect(await tryQuery(db, "insert into public.likes (post_id) values ($1)", [id])).toMatch(/duplicate key/);
      expect(await tryQuery(db, "insert into public.follows (following_id) values ($1)", [author])).toBeNull();
      expect(await tryQuery(db, "insert into public.follows (following_id) values ($1)", [author])).toMatch(/duplicate key/);
    }));

  it("keep upload folders private to their owner", () =>
    inTransaction(async (db) => {
      const me = await createUser(db);
      const other = await createUser(db);
      await actAs(db, me);
      await db.query("insert into storage.objects (bucket_id, name) values ('avatars', $1)", [`${me}/face12345.webp`]);
      expect((await db.query("select name from storage.objects where bucket_id = 'avatars'")).rows).toHaveLength(1);
      await actAs(db, other);
      expect((await db.query("select name from storage.objects where bucket_id = 'avatars'")).rows).toHaveLength(0);
      await actAs(db, null);
      expect(await tryQuery(db, "insert into storage.objects (bucket_id, name) values ('avatars', $1)", [`${me}/x1234567.webp`])).toMatch(
        /row-level security|permission denied/,
      );
    }));

  it("tell the site whether a flex exists without revealing hidden ones", () =>
    inTransaction(async (db) => {
      const me = await createUser(db);
      await actAs(db, me);
      const id = (await db.query(POST, ["Soon hidden"])).rows[0].id;
      await db.query("reset role");
      await db.query("update public.posts set hidden = true where id = $1", [id]);
      await actAs(db, null);
      const { rows } = await db.query("select public.flex_exists($1) as here, public.flex_exists(gen_random_uuid()) as missing", [id]);
      expect(rows[0]).toEqual({ here: true, missing: false });
      expect((await db.query("select 1 from public.posts where id = $1", [id])).rows).toHaveLength(0);
    }));
});
