import { expect, test } from "@playwright/test";
import { createFlexes, createPerson, openAs, PASSWORD, sql, type Person } from "./helpers";

// What happens when input is wrong, limits are reached or the connection drops.

let mia: Person;

test.beforeAll(async () => {
  mia = await createPerson("Mia Tester");
});

test("a wrong password is refused and can be corrected", async ({ browser }) => {
  const { context, page } = await openAs(browser, null);
  await page.goto("/sign-in");
  await page.getByLabel("Email").fill(mia.email);
  await page.getByLabel("Password").fill("not-the-password");
  await page.getByRole("button", { name: "Show password" }).click();
  await expect(page.getByLabel("Password")).toHaveAttribute("type", "text");
  await page.getByRole("button", { name: "Sign in" }).click();
  await expect(page.locator("form").getByRole("alert")).toHaveText("Wrong email or password.");
  await page.getByLabel("Password").fill(PASSWORD);
  await page.getByRole("button", { name: "Sign in" }).click();
  await expect(page.getByLabel("Account menu")).toBeVisible();
  await context.close();
});

test("sign-up explains what's wrong with each field", async ({ browser }) => {
  const { context, page } = await openAs(browser, null);
  await page.goto("/sign-up");
  const alert = page.locator("form").getByRole("alert");
  const submit = page.getByRole("button", { name: "Create account" });
  await submit.click();
  await expect(alert).toHaveText("Add your name.");
  await page.getByLabel("Your name").fill("New Person");
  await page.getByLabel("Username").fill("no spaces!");
  await submit.click();
  await expect(alert).toHaveText(/3–20 lowercase letters/);
  await page.getByLabel("Username").fill(`new_${mia.id.slice(0, 8)}`);
  await page.getByLabel("Email").fill("not-an-email");
  await submit.click();
  await expect(alert).toHaveText("Enter a valid email.");
  await page.getByLabel("Email").fill(mia.email);
  await page.getByLabel("Password").fill("short");
  await submit.click();
  await expect(alert).toHaveText("Use at least 8 characters.");
  await page.getByLabel("Password").fill(PASSWORD);
  await submit.click();
  await expect(alert).toHaveText(/already an account with that email/);
  await context.close();
});

test("a flex needs a skill, a title and a real link", async ({ browser }) => {
  const { context, page } = await openAs(browser, mia);
  await page.goto("/new");
  const alert = page.locator("form").getByRole("alert");
  const submit = page.getByRole("button", { name: "Flex it" });
  const title = page.getByLabel("What did you make, learn or achieve?");
  await submit.click();
  await expect(alert).toHaveText("Pick a skill.");
  await page.locator("label", { hasText: "Writing" }).click();
  await title.fill("  ab  ");
  await submit.click();
  await expect(alert).toHaveText(/at least 3 characters/);
  await title.fill("A real title");
  await page.getByLabel(/^Link/).fill("javascript:alert(1)");
  await submit.click();
  await expect(alert).toHaveText("That doesn't look like a web link.");
  await page.getByTestId("photo-input").setInputFiles({ name: "notes.txt", mimeType: "text/plain", buffer: Buffer.from("hi") });
  await expect(alert).toHaveText("Use a JPG, PNG or WebP image.");
  await page
    .getByTestId("photo-input")
    .setInputFiles({ name: "huge.png", mimeType: "image/png", buffer: Buffer.alloc(12 * 1024 * 1024 + 1) });
  await expect(alert).toHaveText(/over 12 MB/);
  expect(await sql("select 1 from public.posts where author_id = $1", [mia.id])).toHaveLength(0);
  await context.close();
});

test("losing the connection while posting keeps the draft, and trying again posts once", async ({ browser }) => {
  const person = await createPerson("Lost Signal");
  const { context, page } = await openAs(browser, person);
  await page.goto("/new");
  await page.locator("label", { hasText: "Fitness" }).click();
  await page.getByLabel("What did you make, learn or achieve?").fill("Ran in the rain");
  await page.getByTestId("photo-input").setInputFiles("tests/e2e/fixtures/photo.png");
  await page.route("**/rest/v1/posts*", (route) => (route.request().method() === "POST" ? route.abort() : route.continue()));
  await page.getByRole("button", { name: "Flex it" }).click();
  await expect(page.locator("form").getByRole("alert")).toHaveText(/Check your connection/);
  // The photo that was uploaded for it is cleaned up.
  await expect
    .poll(async () => (await sql("select name from storage.objects where name like $1", [`${person.id}/%`])).length)
    .toBe(0);
  await page.unroute("**/rest/v1/posts*");
  await page.getByRole("button", { name: "Flex it" }).click();
  await expect(page.getByRole("heading", { level: 1, name: "Ran in the rain" })).toBeVisible();
  // Its size is known up front, so the page doesn't jump when it loads.
  await expect(page.getByRole("img", { name: "Ran in the rain" })).toHaveAttribute("height", /^\d+$/);
  expect(await sql("select 1 from public.posts where author_id = $1", [person.id])).toHaveLength(1);
  await context.close();
});

test("the hourly limit is explained and nothing is posted", async ({ browser }) => {
  const person = await createPerson("Pia Prolific");
  await createFlexes(person, Array.from({ length: 10 }, (_, i) => `Flex number ${i + 1}`), "art", 0);
  const { context, page } = await openAs(browser, person);
  await page.goto("/new");
  await page.locator("label", { hasText: "Writing" }).click();
  await page.getByLabel("What did you make, learn or achieve?").fill("One too many");
  await page.getByRole("button", { name: "Flex it" }).click();
  await expect(page.locator("form").getByRole("alert")).toHaveText("Slow down: you can post 10 flexes an hour.");
  expect(await sql("select 1 from public.posts where author_id = $1", [person.id])).toHaveLength(10);
  await context.close();
});

test("text is shown as text, and long words don't break the page on a phone", async ({ browser }) => {
  const person = await createPerson("Rex Script");
  const title = `<img src=x onerror="window.hacked=1">`;
  const [id] = await createFlexes(person, [title]);
  await sql("update public.posts set body = $2 where id = $1", [id, `${"w".repeat(400)}\n</script><script>window.hacked=1</script>`]);
  await sql("insert into public.comments (post_id, author_id, body) values ($1, $2, $3)", [id, mia.id, "m".repeat(500)]);
  const context = await browser.newContext({ viewport: { width: 360, height: 740 } });
  const page = await context.newPage();
  for (const path of [`/p/${id}`, `/u/${person.username}`]) {
    await page.goto(path);
    await expect(page.getByText(title).first()).toBeAttached();
    expect(await page.evaluate(() => (window as unknown as { hacked?: number }).hacked)).toBeUndefined();
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
    expect(overflow, `${path} scrolls sideways`).toBeLessThanOrEqual(0);
  }
  await context.close();
});

test("the feed keeps loading older flexes without repeats", async ({ browser }) => {
  const person = await createPerson("Oli Old");
  const titles = Array.from({ length: 30 }, (_, i) => `Older flex ${String(i + 1).padStart(2, "0")}`);
  await createFlexes(person, titles, "learning", 48);
  // All from the same instant, so only the id decides where one page ends and the next begins.
  await sql("update public.posts set created_at = now() - interval '2 days' where author_id = $1", [person.id]);
  const { context, page } = await openAs(browser, null);
  await page.goto(`/u/${person.username}`);
  const cards = page.getByTestId("post-card");
  await expect(cards.first()).toBeVisible();
  await expect
    .poll(async () => {
      await page.mouse.wheel(0, 4000);
      return cards.count();
    })
    .toBe(30);
  const links = await page.getByTestId("feed").locator("h3 a").allTextContents();
  expect(new Set(links).size).toBe(30);
  await expect(page.getByText("You're all caught up.")).toBeVisible();
  await context.close();
});

test("a slow feed shows the tab that was picked last", async ({ browser }) => {
  const { context, page } = await openAs(browser, null);
  await page.goto("/s/art");
  await page.route("**/rest/v1/posts*", async (route) => {
    await new Promise((resolve) => setTimeout(resolve, /like_count.desc/.test(route.request().url()) ? 1500 : 100));
    await route.continue();
  });
  await page.getByRole("button", { name: "Top this week" }).click();
  await page.getByRole("button", { name: "Latest" }).click();
  await page.waitForTimeout(2000);
  await expect(page.getByRole("button", { name: "Latest" })).toHaveAttribute("aria-pressed", "true");
  await context.close();
});

test("a profile photo can be added and removed", async ({ browser }) => {
  const person = await createPerson("Ava Tar");
  const { context, page } = await openAs(browser, person);
  await page.goto("/settings");
  await expect(page.getByRole("button", { name: "Remove photo" })).toHaveCount(0);
  await page.getByLabel("Choose a profile photo").setInputFiles("tests/e2e/fixtures/photo.png");
  await expect(page.getByText("Photo updated.")).toBeVisible();
  await page.getByRole("button", { name: "Remove photo" }).click();
  await expect(page.getByText("Photo removed.")).toBeVisible();
  expect(await sql("select avatar_path from public.profiles where id = $1", [person.id])).toEqual([{ avatar_path: null }]);
  expect(await sql("select 1 from storage.objects where name like $1", [`${person.id}/%`])).toHaveLength(0);
  await context.close();
});

test("the inbox can be cleared", async ({ browser }) => {
  const person = await createPerson("Cleo Clean");
  await sql("insert into public.follows (follower_id, following_id) values ($1, $2)", [mia.id, person.id]);
  const { context, page } = await openAs(browser, person);
  await page.goto("/notifications");
  await expect(page.getByText(`${mia.name} started following you`)).toBeVisible();
  await page.getByRole("button", { name: "Clear all" }).click();
  await expect(page.getByText("All quiet")).toBeVisible();
  expect(await sql("select 1 from public.notifications where recipient_id = $1", [person.id])).toHaveLength(0);
  await context.close();
});

test("home-screen icons are real pictures", async ({ request }) => {
  const manifest = await (await request.get("/manifest.webmanifest")).json();
  for (const { src, type } of [...manifest.icons, { src: "/apple-icon.png", type: "image/png" }]) {
    const icon = await request.get(src);
    expect(icon.status(), src).toBe(200);
    expect(icon.headers()["content-type"], src).toContain(type);
  }
});
