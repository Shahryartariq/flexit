import { expect, test } from "@playwright/test";
import {
  createFlexes,
  createPerson,
  expectAccessible,
  fillSignIn,
  menu,
  openAs,
  PASSWORD,
  signIn,
  sql,
  type Person,
} from "./helpers";

// One test per bug from AUDIT.md. Moving between pages here always goes through
// links and menus: the app keeps visited pages alive in the background, and a
// page load would hide the bugs that causes.

let ada: Person;
let ben: Person;

test.beforeAll(async () => {
  ada = await createPerson("Ada Author");
  ben = await createPerson("Ben Reader");
});

test("F01 the new-flex form is empty and usable after posting", async ({ browser }) => {
  const { context, page } = await openAs(browser, ada);
  await page.goto("/");
  await page.getByRole("banner").getByRole("link", { name: "Flex it" }).click();
  await page.locator("label", { hasText: "Cooking" }).click();
  await page.getByLabel("What did you make, learn or achieve?").fill("Baked my first sourdough");
  await page.getByRole("button", { name: "Flex it" }).click();
  await expect(page.getByRole("heading", { level: 1, name: "Baked my first sourdough" })).toBeVisible();

  await page.getByRole("banner").getByRole("link", { name: "Flex it" }).click();
  await expect(page.getByRole("heading", { level: 1, name: "New flex" })).toBeVisible();
  await expect(page.getByRole("textbox", { name: "What did you make, learn or achieve?" })).toHaveValue("");
  await expect(page.getByRole("button", { name: "Flex it" })).toBeEnabled();
  await expect(page.getByRole("radio", { name: "Cooking" })).not.toBeChecked();
  await context.close();
});

test("F02 the sign-in form forgets the password and works again after signing out", async ({ browser }) => {
  const person = await createPerson("Olly Out");
  const { context, page } = await openAs(browser, null);
  await page.goto("/");
  await page.getByRole("link", { name: "Sign in" }).click();
  await fillSignIn(page, person);
  await expect(page.getByLabel("Account menu")).toBeVisible();
  await menu(page, "Sign out");

  await page.getByRole("link", { name: "Sign in" }).click();
  await expect(page.getByRole("button", { name: "Sign in" })).toBeEnabled();
  await expect(page.getByLabel("Password").filter({ visible: true })).toHaveValue("");
  await context.close();
});

test("F03 a new flex is on the home feed when you go back there", async ({ browser }) => {
  const title = `Beat the game ${crypto.randomUUID().slice(0, 8)}`;
  const { context, page } = await openAs(browser, ada);
  await page.goto("/");
  await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
  await page.getByRole("banner").getByRole("link", { name: "Flex it" }).click();
  await page.locator("label", { hasText: "Gaming" }).click();
  await page.getByLabel("What did you make, learn or achieve?").fill(title);
  await page.getByRole("button", { name: "Flex it" }).click();
  await expect(page.getByRole("heading", { level: 1, name: title })).toBeVisible();
  await page.getByRole("link", { name: "Flexit home" }).click();
  await expect(page.getByRole("link", { name: title })).toBeVisible();
  await context.close();
});

test("F04 a deleted flex is gone from a profile that was already open", async ({ browser }) => {
  const person = await createPerson("Dee Leter");
  await createFlexes(person, ["Keep this one", "Delete this one"]);
  const { context, page } = await openAs(browser, person);
  await page.goto(`/u/${person.username}`);
  await page.getByRole("link", { name: "Delete this one" }).focus();
  await page.keyboard.press("Enter");
  await expect(page.getByRole("heading", { level: 1, name: "Delete this one" })).toBeVisible();
  page.once("dialog", (dialog) => void dialog.accept());
  await page.getByRole("button", { name: "Delete this flex" }).click();
  await expect(page.getByRole("heading", { level: 1, name: "Dee Leter" })).toBeVisible();
  await expect(page.getByRole("link", { name: "Keep this one" })).toBeVisible();
  await expect(page.getByRole("link", { name: "Delete this one" })).toHaveCount(0);
  await context.close();
});

test("F05 a picked photo survives leaving the form and coming back", async ({ browser }) => {
  const { context, page } = await openAs(browser, ada);
  await page.goto("/new");
  await page.getByTestId("photo-input").setInputFiles("tests/e2e/fixtures/photo.png");
  const preview = page.getByAltText("Your photo");
  await expect(preview).toBeVisible();
  await page.getByRole("link", { name: "Search" }).click();
  await expect(page.getByRole("heading", { level: 1, name: "Search" })).toBeVisible();
  await page.goBack();
  await expect(preview).toBeVisible();
  // Reload the picture from its address: a freed one can't be read again.
  expect(
    await preview.evaluate(async (img: HTMLImageElement) => {
      const again = new Image();
      again.src = img.src;
      return again.decode().then(() => "readable", () => "gone");
    }),
  ).toBe("readable");
  await context.close();
});

test("F06 the account menu closes when you pick something", async ({ browser }) => {
  const { context, page } = await openAs(browser, ada);
  await page.goto("/");
  await menu(page, "Your profile");
  await expect(page.getByRole("heading", { level: 1, name: ada.name })).toBeVisible();
  await expect(page.getByRole("banner").getByText("Sign out")).toBeHidden();
  await context.close();
});

test("F07 pressing Enter twice posts one comment", async ({ browser }) => {
  const [id] = await createFlexes(ada, ["Double comment check"]);
  const { context, page } = await openAs(browser, ben);
  await page.goto(`/p/${id}`);
  await page.route("**/rest/v1/comments*", async (route) => {
    if (route.request().method() === "POST") await new Promise((resolve) => setTimeout(resolve, 500));
    await route.continue();
  });
  const box = page.getByLabel("Add a comment");
  await box.fill("Only once please");
  await box.press("Enter");
  await box.press("Enter");
  await expect(box).toHaveValue("");
  await page.waitForTimeout(1500);
  const rows = await sql("select 1 from public.comments where post_id = $1", [id]);
  expect(rows).toHaveLength(1);
  await context.close();
});

test("F08 the Following tab works for someone who follows hundreds of people", async ({ browser }) => {
  const person = await createPerson("Many Follows");
  const crowd = person.id.slice(0, 8);
  await sql(
    `with people as (
       insert into auth.users (instance_id, id, aud, role, email, raw_user_meta_data)
       select '00000000-0000-0000-0000-000000000000', gen_random_uuid(), 'authenticated', 'authenticated',
              'crowd_' || $1::text || g || '@example.com',
              jsonb_build_object('username', 'c_' || $1::text || '_' || g)
       from generate_series(1, 600) g returning id)
     select count(*) from people`,
    [crowd],
  );
  await sql(
    `insert into public.follows (follower_id, following_id, created_at)
     select $1, p.id, now() - interval '3 hours' - make_interval(secs => (row_number() over ())::int * 60)
     from public.profiles p join auth.users u on u.id = p.id
     where u.email like 'crowd_' || $2::text || '%'`,
    [person.id, crowd],
  );
  await sql("insert into public.follows (follower_id, following_id) values ($1, $2)", [person.id, ada.id]);
  await createFlexes(ada, ["Seen by my followers"], "art", 1);
  const { context, page } = await openAs(browser, person);
  await page.goto("/");
  await page.getByRole("tab", { name: "Following" }).click();
  await expect(page.getByRole("tab", { name: "Following" })).toHaveAttribute("aria-selected", "true");
  await expect(page.getByRole("link", { name: "Seen by my followers" })).toBeVisible();
  await context.close();
});

test("F09 the newest comments show on a flex with hundreds of them", async ({ browser }) => {
  const [id] = await createFlexes(ada, ["Popular flex"]);
  await sql("alter table public.comments disable trigger comments_rate_limit");
  try {
    await sql(
      `insert into public.comments (post_id, author_id, body, created_at)
       select $1, $2, 'Comment number ' || g || '.', now() - make_interval(secs => 1000 - g) from generate_series(1, 230) g`,
      [id, ben.id],
    );
  } finally {
    await sql("alter table public.comments enable trigger comments_rate_limit");
  }
  const { context, page } = await openAs(browser, null);
  await page.goto(`/p/${id}`);
  await expect(page.getByText("Comment number 230.")).toBeVisible();
  await expect(page.getByRole("heading", { name: "Comments · 230" })).toBeVisible();
  await page.getByRole("button", { name: "Show older comments" }).click();
  await expect(page.getByText("Comment number 1.", { exact: true })).toBeVisible();
  await context.close();
});

test("F10 'Try again' on the error page loads the page again", async ({ browser }) => {
  const { context, page } = await openAs(browser, null);
  await page.goto("/");
  // Break the author join for the server, so the profile page throws while rendering.
  await sql("alter table public.profiles rename column headline to headline_away");
  await sql("notify pgrst, 'reload schema'");
  try {
    await page.waitForTimeout(1000);
    await page.goto("/s/art");
    await expect(page.getByRole("heading", { name: "Something broke" })).toBeVisible();
  } finally {
    await sql("alter table public.profiles rename column headline_away to headline");
    await sql("notify pgrst, 'reload schema'");
  }
  await page.waitForTimeout(1500);
  await page.getByRole("button", { name: "Try again" }).click();
  await expect(page.getByRole("heading", { level: 1, name: "Art" })).toBeVisible();
  await expect(page.getByRole("heading", { name: "Something broke" })).toHaveCount(0);
  await context.close();
});

test("F11 signing out offline still signs this browser out", async ({ browser }) => {
  const person = await createPerson("Cafe User");
  const { context, page } = await openAs(browser, person);
  await page.goto("/");
  await expect(page.getByLabel("Account menu")).toBeVisible();
  await page.route("**/auth/v1/logout*", (route) => route.abort());
  await menu(page, "Sign out");
  await expect(page.getByRole("link", { name: "Join" })).toBeVisible();
  await page.reload();
  await expect(page.getByRole("link", { name: "Join" })).toBeVisible();
  expect((await context.cookies()).filter((cookie) => /auth-token/.test(cookie.name))).toEqual([]);
  await context.close();
});

test("F12 signing in without a connection says so", async ({ browser }) => {
  const { context, page } = await openAs(browser, null);
  await page.goto("/sign-in");
  await page.route("**/auth/v1/token*", (route) => route.abort());
  await fillSignIn(page, ben);
  await expect(page.locator("form").getByRole("alert")).toContainText("connection");
  await context.close();
});

test("F13 a like that fails is explained", async ({ browser }) => {
  const [id] = await createFlexes(ada, ["Like limit check"]);
  const { context, page } = await openAs(browser, ben);
  await page.goto(`/p/${id}`);
  await page.route("**/rest/v1/likes*", (route) =>
    route.request().method() === "POST"
      ? route.fulfill({
          status: 400,
          contentType: "application/json",
          headers: { "access-control-allow-origin": "*" },
          body: JSON.stringify({ code: "P0001", message: "Slow down: you can like 300 flexes an hour." }),
        })
      : route.continue(),
  );
  await expect(page.getByLabel("Account menu")).toBeVisible();
  await page.getByRole("button", { name: "Like" }).click();
  await expect(page.getByText("Slow down: you can like 300 flexes an hour.")).toBeVisible();
  await expect(page.getByRole("button", { name: "Like" })).toContainText("0");
  await context.close();
});

test("F14 the inbox says when it can't load, and updates while it's open", async ({ browser }) => {
  const person = await createPerson("Ivy Inbox");
  const { context, page } = await openAs(browser, person);
  await page.route("**/rest/v1/notifications*", (route) => route.abort());
  await page.goto("/notifications");
  await expect(page.getByText("Couldn't load your notifications")).toBeVisible();
  await expect(page.getByText("All quiet")).toHaveCount(0);

  await page.unroute("**/rest/v1/notifications*");
  await page.getByRole("button", { name: "Try again" }).click();
  await expect(page.getByText("All quiet")).toBeVisible();
  await page.waitForTimeout(1500); // Realtime needs a moment to connect.
  await sql("insert into public.follows (follower_id, following_id) values ($1, $2)", [ben.id, person.id]);
  await expect(page.getByTestId("notifications").getByText(`${ben.name} started following you`)).toBeVisible();
  await context.close();
});

test("F15 odd addresses get a 404, not a server error", async ({ request }) => {
  for (const path of ["/u/%E0%A4%A", "/p/%E0%A4%A", "/u/%ff", "/s/knitting", "/nope"]) {
    const { status } = await request.get(path).then((r) => ({ status: r.status() }));
    expect([400, 404], `${path} → ${status}`).toContain(status);
  }
});

test("F16 keyboard users can see which text-only flex has focus", async ({ browser }) => {
  const person = await createPerson("Kay Board");
  await createFlexes(person, ["Focus me"]);
  const { context, page } = await openAs(browser, null);
  await page.goto(`/u/${person.username}`);
  const card = page.getByTestId("post-card");
  await expect(card).toBeVisible();
  const outline = () => card.evaluate((node) => getComputedStyle(node).outlineStyle);
  expect(await outline()).toBe("none");
  await page.getByRole("link", { name: "Kay Board" }).first().focus();
  for (let i = 0; i < 40; i += 1) {
    await page.keyboard.press("Tab");
    if ((await page.evaluate(() => document.activeElement?.textContent)) === "Focus me") break;
  }
  expect(await page.evaluate(() => document.activeElement?.textContent)).toBe("Focus me");
  expect(await outline()).toBe("solid");
  await context.close();
});

test("liked flexes still show as liked after visiting another page", async ({ browser }) => {
  const [id] = await createFlexes(ada, ["Liked before leaving"], "photography", 2);
  await sql("insert into public.likes (user_id, post_id) values ($1, $2)", [ben.id, id]);
  const { context, page } = await openAs(browser, ben);
  await page.goto("/s/photography");
  const card = page.getByTestId("post-card").filter({ hasText: "Liked before leaving", visible: true });
  await expect(card.getByRole("button", { name: "Unlike" })).toBeVisible();
  await page.getByRole("link", { name: "Search" }).click();
  await expect(page.getByRole("heading", { level: 1, name: "Search" })).toBeVisible();
  await page.goBack();
  await expect(page.getByRole("heading", { level: 1, name: "Photography" })).toBeVisible();
  await page.waitForTimeout(1500); // Long enough for a wrong answer to settle.
  await expect(card.getByRole("button", { name: "Unlike" })).toBeVisible();
  await context.close();
});

test("F18 one person's draft isn't shown to the next person on the same device", async ({ browser }) => {
  const first = await createPerson("First Person");
  const second = await createPerson("Second Person");
  const { context, page } = await openAs(browser, first);
  await page.goto("/new");
  await page.getByLabel("What did you make, learn or achieve?").fill("My private plan");
  await expect(page.getByText("Draft saved on this device")).toBeVisible();
  await page.waitForTimeout(600);
  await menu(page, "Sign out");
  await page.getByRole("link", { name: "Sign in" }).click();
  await fillSignIn(page, second);
  await page.getByRole("banner").getByRole("link", { name: "Flex it" }).click();
  await expect(page.getByRole("textbox", { name: "What did you make, learn or achieve?" })).toHaveValue("");
  await context.close();
});

test("F19 following someone new shows up in the Following tab right away", async ({ browser }) => {
  const reader = await createPerson("Rae Reader");
  const maker = await createPerson("Max Maker");
  await sql("insert into public.follows (follower_id, following_id) values ($1, $2)", [reader.id, ada.id]);
  await createFlexes(maker, ["Followed a minute ago"], "design", 0);
  const { context, page } = await openAs(browser, reader);
  await page.goto("/");
  await page.getByRole("tab", { name: "Following" }).click();
  await expect(page.getByRole("tab", { name: "Following" })).toHaveAttribute("aria-selected", "true");
  await page.getByRole("tab", { name: "Everyone" }).click();
  await page.getByRole("link", { name: "Followed a minute ago" }).focus();
  await page.keyboard.press("Enter");
  await page.getByRole("button", { name: "Follow", exact: true }).click();
  await expect(page.getByRole("button", { name: "Following" })).toBeVisible();
  await page.getByRole("link", { name: "Flexit home" }).click();
  await page.getByRole("tab", { name: "Following" }).click();
  await expect(page.getByRole("tab", { name: "Following" })).toHaveAttribute("aria-selected", "true");
  await expect(page.getByRole("link", { name: "Followed a minute ago" })).toBeVisible();
  await context.close();
});

test("the next person on this device never sees the last one's inbox", async ({ browser }) => {
  const first = await createPerson("Pat Private");
  const second = await createPerson("Nia Next");
  await sql("insert into public.follows (follower_id, following_id) values ($1, $2)", [ada.id, first.id]);
  const { context, page } = await openAs(browser, first);
  await page.goto("/notifications");
  await expect(page.getByText(`${ada.name} started following you`)).toBeVisible();
  await menu(page, "Sign out");
  await page.getByRole("link", { name: "Sign in" }).click();
  await fillSignIn(page, second);
  await expect(page.getByLabel("Account menu")).toBeVisible();
  // Hold the second person's list back, so anything on screen is left over.
  await page.route("**/rest/v1/notifications?select=id%2Ckind*", async (route) => {
    await new Promise((resolve) => setTimeout(resolve, 4000));
    await route.continue();
  });
  await menu(page, "Notifications");
  await expect(page.getByRole("heading", { level: 1, name: "Notifications" })).toBeVisible();
  await page.waitForTimeout(1000);
  await expect(page.getByTestId("notifications").filter({ visible: true })).toHaveCount(0);
  await expect(page.getByText("All quiet")).toBeVisible();
  await context.close();
});

test("Back skips a flex that was just deleted", async ({ browser }) => {
  const person = await createPerson("Una Undo");
  await createFlexes(person, ["Going away"]);
  const { context, page } = await openAs(browser, person);
  await page.goto(`/u/${person.username}`);
  await page.getByRole("link", { name: "Going away" }).focus();
  await page.keyboard.press("Enter");
  await expect(page.getByRole("heading", { level: 1, name: "Going away" })).toBeVisible();
  page.once("dialog", (dialog) => void dialog.accept());
  await page.getByRole("button", { name: "Delete this flex" }).click();
  await expect(page.getByRole("heading", { level: 1, name: person.name })).toBeVisible();
  await page.goBack();
  await page.waitForTimeout(1000);
  await expect(page.getByRole("heading", { level: 1, name: person.name })).toBeVisible();
  await context.close();
});

test("changing the password signs out other devices", async ({ browser }) => {
  const person = await createPerson("Sam Safe");
  const phone = await openAs(browser, person);
  await phone.page.goto("/settings");
  await expect(phone.page.getByLabel("Current password")).toBeVisible();
  const laptop = await browser.newContext();
  const page = await laptop.newPage();
  await signIn(page, person);
  await page.goto("/settings");
  await page.getByLabel("Current password").fill(PASSWORD);
  await page.getByLabel("New password", { exact: true }).fill("another-long-pass");
  await page.getByLabel("Repeat new password").fill("another-long-pass");
  await page.getByRole("button", { name: "Change password" }).click();
  await expect(page.getByText("Password changed.")).toBeVisible();
  const sessions = await sql("select id from auth.sessions where user_id = $1", [person.id]);
  expect(sessions).toHaveLength(1);
  await expect(page.getByLabel("Account menu")).toBeVisible();
  await laptop.close();
  await phone.context.close();
});

test("F29 settings don't blame the password for a lost connection", async ({ browser }) => {
  const { context, page } = await openAs(browser, ben);
  await page.goto("/settings");
  await expect(page.getByLabel("Current password")).toBeVisible();
  await page.route("**/auth/v1/token*", (route) => route.abort());
  await page.getByLabel("Current password").fill(PASSWORD);
  await page.getByLabel("New password", { exact: true }).fill("another-long-pass");
  await page.getByLabel("Repeat new password").fill("another-long-pass");
  await page.getByRole("button", { name: "Change password" }).click();
  await expect(page.getByText(/Check your connection/)).toBeVisible();
  await expect(page.getByText("Your current password isn't right.")).toHaveCount(0);
  await context.close();
});

test("F30 settings offer another try when the profile can't be loaded", async ({ browser }) => {
  const { context, page } = await openAs(browser, ben);
  await page.route("**/rest/v1/profiles*", (route) => route.abort());
  await page.goto("/settings");
  await expect(page.getByText("Couldn't load your profile")).toBeVisible();
  await page.unroute("**/rest/v1/profiles*");
  await page.getByRole("button", { name: "Try again" }).click();
  await expect(page.getByLabel("Name", { exact: true })).toHaveValue(ben.name);
  await context.close();
});

test("F31 sign-up doesn't call a username free when it couldn't check", async ({ browser }) => {
  const { context, page } = await openAs(browser, null);
  await page.route("**/rest/v1/profiles*", (route) => route.abort());
  await page.goto("/sign-up");
  await page.getByLabel("Username").fill(ada.username);
  await expect(page.getByText("Couldn't check if it's free")).toBeVisible();
  await expect(page.getByText("Nice, it's yours.")).toHaveCount(0);
  await context.close();
});

test("F32 liking a flex that was already liked elsewhere doesn't count twice", async ({ browser }) => {
  const [id] = await createFlexes(ada, ["Two devices"]);
  const { context, page } = await openAs(browser, ben);
  await page.goto(`/p/${id}`);
  await expect(page.getByRole("button", { name: "Report" })).toBeVisible();
  await page.waitForTimeout(500);
  // Another device liked it first, and this page hasn't heard about it.
  await page.route("**/rest/v1/likes*", async (route) => {
    if (route.request().method() === "POST") {
      await route.fulfill({
        status: 409,
        contentType: "application/json",
        headers: { "access-control-allow-origin": "*" },
        body: JSON.stringify({ code: "23505", message: 'duplicate key value violates unique constraint "likes_pkey"' }),
      });
    } else await route.continue();
  });
  await page.getByRole("button", { name: "Like" }).click();
  await expect(page.getByRole("button", { name: "Unlike" })).toContainText("0");
  await context.close();
});

test("F33 closing the share sheet copies nothing, and shared links have no #comments", async ({ browser }) => {
  const [id] = await createFlexes(ada, ["Share me"]);
  const { context, page } = await openAs(browser, null);
  await page.addInitScript(() => {
    const shared: string[] = [];
    Object.assign(window, { shared });
    navigator.share = async (data) => {
      shared.push(data?.url ?? "");
      throw new DOMException("Share canceled", "AbortError");
    };
  });
  await page.goto(`/p/${id}#comments`);
  await page.getByRole("button", { name: "Share" }).click();
  await expect.poll(() => page.evaluate(() => (window as unknown as { shared: string[] }).shared)).toEqual([
    `${new URL(page.url()).origin}/p/${id}`,
  ]);
  await expect(page.getByText("Link copied")).toHaveCount(0);
  await expect(page.getByText("Couldn't copy the link")).toHaveCount(0);
  await context.close();
});

test("F34 comments written while you were on another page are there when you come back", async ({ browser }) => {
  const [id] = await createFlexes(ada, ["Busy thread"], "business", 2);
  const { context, page } = await openAs(browser, null);
  await page.goto(`/p/${id}`);
  await expect(page.getByText("No comments yet")).toBeVisible();
  await page.getByRole("link", { name: "Search" }).click();
  await expect(page.getByRole("heading", { level: 1, name: "Search" })).toBeVisible();
  await sql("insert into public.comments (post_id, author_id, body) values ($1, $2, 'While you were away')", [id, ben.id]);
  await page.goBack();
  await expect(page.getByTestId("comments").getByText("While you were away")).toBeVisible();
  await expect(page.getByRole("heading", { name: "Comments · 1" })).toBeVisible();
  await context.close();
});

test("F38 the feed tabs work with the arrow keys", async ({ browser }) => {
  const { context, page } = await openAs(browser, ben);
  await page.goto("/");
  await expect(page.getByRole("tab", { name: "Following" })).toBeEnabled();
  await page.getByRole("tab", { name: "Everyone" }).focus();
  await page.keyboard.press("ArrowRight");
  await expect(page.getByRole("tab", { name: "Following" })).toHaveAttribute("aria-selected", "true");
  await expect(page.getByRole("tab", { name: "Following" })).toBeFocused();
  await expect(page.getByRole("tabpanel", { name: "Following" })).toBeVisible();
  await context.close();
});

test("F42 a broken photo gets a clear message and doesn't lose the text", async ({ browser }) => {
  const { context, page } = await openAs(browser, ada);
  await page.goto("/new");
  await page.locator("label", { hasText: "Art" }).click();
  await page.getByLabel("What did you make, learn or achieve?").fill("Photo trouble");
  await page.getByTestId("photo-input").setInputFiles({ name: "broken.png", mimeType: "image/png", buffer: Buffer.from("not a picture") });
  await page.getByRole("button", { name: "Flex it" }).click();
  await expect(page.locator("form").getByRole("alert")).toHaveText("We couldn't read that image. Try another one.");
  await expect(page.getByLabel("What did you make, learn or achieve?")).toHaveValue("Photo trouble");
  await page.getByLabel("What did you make, learn or achieve?").fill("");
  await context.close();
});

test("the main pages have no accessibility problems on a phone, light and dark", async ({ browser }) => {
  for (const colorScheme of ["light", "dark"] as const) {
    const context = await browser.newContext({ colorScheme, viewport: { width: 375, height: 812 } });
    const page = await context.newPage();
    for (const path of ["/", "/s/art", `/u/${ada.username}`, "/search?q=ada", "/sign-in", "/sign-up", "/privacy", "/nope"]) {
      await page.goto(path);
      await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
      await expectAccessible(page);
      const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
      expect(overflow, `${path} scrolls sideways`).toBeLessThanOrEqual(0);
    }
    await context.close();
  }
});
