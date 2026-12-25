import { randomUUID } from "node:crypto";
import AxeBuilder from "@axe-core/playwright";
import { expect, type Browser, type BrowserContext, type Page } from "@playwright/test";
import pg from "pg";

export const PASSWORD = "flexit-test-pass";

const DATABASE_URL = process.env.DATABASE_URL ?? "postgresql://postgres:postgres@127.0.0.1:54322/postgres";

export type Person = { id: string; name: string; username: string; email: string };

/** Docker's port forwarding sometimes drops a new connection; nothing has run yet, so trying again is safe. */
async function connect(tries = 3): Promise<pg.Client> {
  const db = new pg.Client({ connectionString: DATABASE_URL });
  try {
    await db.connect();
    return db;
  } catch (error) {
    if (tries <= 1) throw error;
    return connect(tries - 1);
  }
}

/** Runs SQL as the database owner, for setting up states the site can't reach quickly (old or numerous rows). */
export async function sql<T extends pg.QueryResultRow = pg.QueryResultRow>(text: string, params: unknown[] = []) {
  const db = await connect();
  try {
    return (await db.query<T>(text, params)).rows;
  } finally {
    await db.end();
  }
}

/** An account that can sign in with PASSWORD, made in the database so tests don't use up the sign-up rate limit. */
export async function createPerson(name: string): Promise<Person> {
  const id = randomUUID();
  const username = `${name.toLowerCase().replace(/[^a-z]/g, "").slice(0, 8)}_${id.slice(0, 8)}`;
  const email = `${username}@example.com`;
  await sql(
    `insert into auth.users
       (instance_id, id, aud, role, email, encrypted_password, email_confirmed_at, created_at, updated_at,
        raw_app_meta_data, raw_user_meta_data, confirmation_token, recovery_token, email_change, email_change_token_new)
     values ('00000000-0000-0000-0000-000000000000', $1, 'authenticated', 'authenticated', $2,
        extensions.crypt($3, extensions.gen_salt('bf', 4)), now(), now(), now(),
        '{"provider":"email","providers":["email"]}', $4, '', '', '', '')`,
    [id, email, PASSWORD, JSON.stringify({ username, display_name: name })],
  );
  await sql(
    `insert into auth.identities (id, user_id, provider_id, provider, identity_data, last_sign_in_at, created_at, updated_at)
     values (gen_random_uuid(), $1::uuid, $1::text, 'email', $2, now(), now(), now())`,
    [id, JSON.stringify({ sub: id, email })],
  );
  return { id, name, username, email };
}

/** Adds flexes directly, spread over the last days so the hourly limit doesn't apply. */
export async function createFlexes(author: Person, titles: string[], skill = "writing", ageHours = 24) {
  const rows = await sql<{ id: string }>(
    `insert into public.posts (author_id, skill_slug, title, created_at)
     select $1, $2, title, now() - make_interval(hours => $4) - make_interval(secs => position::int)
     from unnest($3::text[]) with ordinality as t(title, position)
     order by position
     returning id`,
    [author.id, skill, titles, ageHours],
  );
  return rows.map((row) => row.id);
}

const sessions = new Map<string, Awaited<ReturnType<BrowserContext["storageState"]>>>();

/** A browser signed in as `person`. Signs in through the form once per person, then reuses the session. */
export async function openAs(browser: Browser, person: Person | null) {
  const context = await browser.newContext(person ? { storageState: sessions.get(person.id) } : {});
  const page = await context.newPage();
  if (person && !sessions.has(person.id)) {
    await signIn(page, person);
    sessions.set(person.id, await context.storageState());
  }
  return { context, page };
}

export async function signIn(page: Page, person: Person) {
  await page.goto("/sign-in");
  await fillSignIn(page, person);
  await expect(page.getByRole("banner").getByRole("link", { name: "Flex it" })).toBeVisible();
}

export async function fillSignIn(page: Page, person: Person) {
  await page.getByLabel("Email").filter({ visible: true }).fill(person.email);
  await page.getByLabel("Password").filter({ visible: true }).fill(PASSWORD);
  await page.getByRole("button", { name: "Sign in" }).click();
}

/** Opens the account menu and picks an entry: navigation inside the app, without a page load. */
export async function menu(page: Page, item: string) {
  await page.getByLabel("Account menu").click();
  await page.getByRole("banner").getByText(item, { exact: true }).click();
}

export async function expectAccessible(page: Page) {
  const results = await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa", "wcag21aa", "wcag22aa"]).analyze();
  const serious = results.violations.filter((v) => v.impact === "serious" || v.impact === "critical");
  expect(
    serious.map((v) => `${v.id}: ${v.nodes.map((n) => n.target.join(" ")).slice(0, 3).join(", ")}`),
  ).toEqual([]);
}
