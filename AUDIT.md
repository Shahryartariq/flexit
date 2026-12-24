# Audit, 24 December 2026

A review of every page, flow and database rule in Flexit, and what was done about each finding.

- **Lines** refer to `main` before this work (commit `89a84b4`).
- **Proof** names the test that failed before the fix and passes after it, or says how it was checked. `F..` tests are in [regressions.spec.ts](tests/e2e/regressions.spec.ts), database tests in [integrity.test.ts](tests/db/integrity.test.ts), unit tests next to the code in `src/lib`.
- **Status** is fixed, deferred (with the reason) or won't fix.

Many of the interface bugs share one cause. Next.js keeps the last few pages alive in the background and shows them again, state included, when someone returns. Flexit was written as if every visit started fresh.

## Findings

### High

| Id | Where | What's wrong | Fix | Proof | Status |
|---|---|---|---|---|---|
| F01 | `src/components/NewPostForm.tsx:160` | After posting, the form is never reset. Opening "New flex" again shows the old text and photo with the button stuck on "Posting…" until a reload. | Reset the form when it's left after posting. | F01 | Fixed |
| F02 | `src/components/SignInForm.tsx:40`, `src/components/SignUpForm.tsx:25` | After signing in and out, the sign-in form still holds the password and its button is stuck on "Signing in…". | Clear passwords and the busy state when the page is left. | F02 | Fixed |
| F03 | `src/components/Feed.tsx:53` | Feeds ignore newer data from the server. Your own new flex isn't on the home page when you go back to it. | Merge the newest page into the feed, and fetch it again on return. | F03, `merge.test.ts` | Fixed |
| F08 | `src/lib/queries.ts:39` | The Following tab puts the id of everyone you follow in the address. With a few hundred the request is too long and the tab fails; past 1,000 people are left out. | Let the database join on `follows`. | F08 | Fixed |
| F09 | `src/lib/queries.ts:57` | A flex loads its *oldest* 200 comments, so on a busy one new comments never show after a reload, and the count is wrong. | Load the latest 200, with "Show older comments". | F09 | Fixed |
| F11 | `src/lib/session.ts:88` | Signing out without a connection looks like it worked, but the session stays and the next reload is signed in again. | Forget the session on the device first. Other devices stay signed in. | F11 | Fixed |
| F22 | `supabase/migrations/20261115000000_hardening.sql:50` | Rate limits count the rows that still exist. Posting and deleting in a loop never hits them, and parallel requests all pass the check together. | Record each write in a private table, one at a time per person. | `integrity.test.ts` | Fixed, migration not applied to the live database |

### Medium

| Id | Where | What's wrong | Fix | Proof | Status |
|---|---|---|---|---|---|
| F04 | `src/components/Feed.tsx:53` | A flex you delete is still listed on a profile that was already open. | Same as F03. | F04 | Fixed |
| F05 | `src/components/NewPostForm.tsx:95` | A picked photo turns into a broken image after visiting another page. | Create the preview address each time it's shown. | F05 | Fixed |
| F07 | `src/components/Comments.tsx:71` | Pressing Enter twice posts the comment twice. | Ignore a second submit while one is being sent. | F07 | Fixed |
| F10 | `src/app/error.tsx:3`, `src/app/global-error.tsx:4` | "Try again" on the error page redraws the same error without asking the server. | Use Next.js's `retry`, which fetches again. | F10 | Fixed |
| F12 | `src/components/SignInForm.tsx:36` | Every failed sign-in says "Wrong email or password", also without a connection or after too many tries. | One place that explains sign-in errors. | F12, `auth-errors.test.ts` | Fixed |
| F13 | `src/components/LikeButton.tsx:71`, `src/components/FollowButton.tsx:67` | When a like or follow fails it silently flips back; the reason is only in a tooltip. | Show it as a message. | F13 | Fixed |
| F14 | `src/components/NotificationList.tsx:38` | A failed inbox says "All quiet" and marks everything as read. An open inbox doesn't update. | Error state with "Try again", live updates, and only mark as read what was shown. | F14 | Fixed |
| F16 | `src/components/PostCard.tsx:97` | With a keyboard, nothing shows which text-only flex has focus. | Outline the card. | F16 | Fixed |
| F18 | `src/components/NewPostForm.tsx:19` | A draft is shown to the next person who signs in on the same device. | Keep drafts per account. | F18 | Fixed |
| F19 | `src/components/Feed.tsx:159` | Someone you just followed is missing from the Following tab until a reload. | Same as F08. | F19 | Fixed |
| F23 | `supabase/migrations/20261113020000_features.sql:40` | Reports that arrive at the same moment don't see each other, so the third one may not hide the flex. | Count them one after the other. | `integrity.test.ts` | Fixed, migration not applied |
| F24 | `supabase/migrations/20261113000000_flexit.sql:45` | Two people signing up with the same username at once: one gets an error and no account. | Give the second one a free username. | `integrity.test.ts` | Fixed, migration not applied |
| F26 | `src/app/sitemap.ts:23` | The sitemap asks for 5,000 rows, but Supabase answers with 1,000 at most. Older flexes and people are left out. | Read page by page. | `fetch-all.test.ts` | Fixed |
| F27 | `src/lib/validation.ts:20` | `https://google.com@evil.example` is accepted as a link, and an email address becomes a broken one. | Refuse links with a name or password in them. | `lib.test.ts` | Fixed |
| F29 | `src/components/SettingsForm.tsx:212`, `src/components/PasswordResetForms.tsx:30` | Any failure says "Your current password isn't right", and a reset email that couldn't be sent says it was. | Same as F12. | F29 | Fixed |
| F30 | `src/lib/session.ts:27`, `src/components/SettingsForm.tsx:22` | If your profile can't be read once, settings show a grey box forever. | Say so and offer "Try again". | F30 | Fixed |
| F34 | `src/components/Feed.tsx:134`, `src/components/PostDetail.tsx:67`, `src/components/Comments.tsx:65` | Anything that happens while the live connection is down, or the page is in the background, is never caught up. | Fetch again after reconnecting and on return. | F34 | Fixed |
| F47 | `src/components/PostDetail.tsx:113` | On phones the page jumps when a flex photo loads, because its size isn't known (layout shift 0.26; Google calls anything over 0.1 a problem). | Keep the size in the photo's file name and reserve the space. Photos posted before this keep the old behaviour. | `lib.test.ts`, measurements below | Fixed |
| F52 | `src/lib/skills.ts:36` | In dark mode the white label of the chosen skill is hard to read, for all 12 skills (contrast 3.1 to 4.0, the minimum is 4.5). | A darker shade. | `colors.test.ts` | Fixed |
| F53 | `src/app/s/[skill]/page.tsx:32` | An unknown skill, such as `/s/knitting`, shows "not found" but answers 200, so search engines keep it. | A real 404. | F15 | Fixed |
| F36 | `supabase/migrations` | Search, the unread badge and deleting an account or a flex read whole tables. | Six indexes, and one duplicate removed. | Timings below | Fixed, migration not applied |

### Low

| Id | Where | What's wrong | Fix | Proof | Status |
|---|---|---|---|---|---|
| F06 | `src/components/UserMenu.tsx:78` | The account menu stays open after picking something. | Close it. | F06 | Fixed |
| F15 | `src/proxy.ts:15` | A broken address such as `/u/%ff` can crash the check that runs before a page. | Answer 404. | F15 | Fixed |
| F25 | `src/lib/queries.ts:93`, `src/components/ReportButton.tsx:28` | The limits for follows and reports show "Something went wrong" instead of the reason. | Pass on every "Slow down" message. | `lib.test.ts` | Fixed |
| F31 | `src/components/SignUpForm.tsx:35` | "Nice, it's yours." also shows when the username couldn't be checked. | Say it couldn't be checked. | F31 | Fixed |
| F32 | `src/components/LikeButton.tsx:58` | Liking a flex you already liked on another device counts it twice on screen. | Take the extra one back. | F32 | Fixed |
| F33 | `src/components/PostDetail.tsx:80` | Closing the share sheet copies the link anyway, and shared links can end in `#comments`. | Do nothing on cancel; share the plain address. | F33 | Fixed |
| F35 | `src/lib/format.ts:18` | "2 hr. ago" after 90 minutes, and "in 2 min." when a device's clock is behind. | Count whole units, never the future. | `lib.test.ts` | Fixed |
| F37 | `src/components/PostDetail.tsx:113`, `src/app/layout.tsx:50` | The main photo of a flex loads at normal priority, and the browser connects to Supabase late. | High priority and an early connection. | Checked in the page source | Fixed |
| F38 | `src/components/Feed.tsx:256`, `src/app/s/[skill]/page.tsx:45`, `src/components/PostCard.tsx:106`, `src/components/NotificationList.tsx:107` | Feed tabs ignore the arrow keys, skill pages skip a heading level, "1 comments", and the "new" dot has a label screen readers may skip. | Complete the tab pattern, add the heading, fix the labels. | F38, axe checks | Fixed |
| F39 | `src/components/Feed.tsx:153`, `src/components/Feed.tsx:234` | On a tall screen the feed stops after one more page. Picking a tab while something loads is ignored. | Watch again after each page; the last pick wins. | `unhappy.spec.ts` | Fixed |
| F40 | `src/components/Feed.tsx:178` | Raw database errors are shown in the feed. | Plain sentences. | Covered by `friendlyError` tests | Fixed |
| F41 | `src/app/manifest.ts:12` | No PNG icons, so an installed Flexit gets a blank icon on iPhones and some Android phones. | Add 180, 192 and 512 px icons. | `unhappy.spec.ts` | Fixed |
| F42 | `src/lib/compress.ts:13` | A damaged photo shows the browser's own error text. | "We couldn't read that image." | F42 | Fixed |
| F54 | `src/lib/validation.ts:1` | On pages with a form, zod checks whether it may generate code. The Content Security Policy blocks that and reports a violation. | Turn the check off. | Counted violations: 1 before, 0 after | Fixed |
| F44 | `src/components/Comments.tsx:157` | Enter posts a half-typed comment when writing Japanese, Chinese or Korean. | Leave Enter to the keyboard while it's composing. | Not tested: Chromium can't simulate it reliably | Fixed |
| F45 | `src/app/auth/callback/route.ts:11`, `src/components/GitHubButton.tsx:18` | The sign-in callback crashes when Supabase isn't set up, and a failed GitHub sign-in leaves its button stuck. | Go to the sign-in page; show the error. | Not tested: no GitHub sign-in locally | Fixed |
| F46 | `src/lib/queries.ts:35` | Two flexes from the same instant at a page break: one is skipped. | Use the id as a tie-breaker. | `unhappy.spec.ts` | Fixed |
| F48 | `src/lib/server-queries.ts:53` | The skill counts on a profile stop at 1,000 flexes. | Count in the database. | | Deferred: nobody is near it. Proposal 1 |
| F49 | `supabase/migrations/20261113020000_features.sql:40` | If a hidden flex is made visible again by hand, the next report hides it again. | Needs a "reviewed" mark and somewhere to set it. | | Deferred: part of proposal 2 |
| F50 | `next.config.ts` | The Content Security Policy allows inline scripts. | None: a nonce would make every page dynamic and slower, and React escapes all text. | `unhappy.spec.ts` checks scripts in text | Won't fix |
| F51 | `src/lib/queries.ts:29` | "Top this week" pages by position, so a like at the wrong moment can hide one flex while scrolling. | None: the next load shows it. | | Won't fix |

### Suspected, checked, and not bugs

The first reading of the code suggested these. Tests against the old build showed they already work, so they aren't counted as findings. The tests for the first four were kept.

- F17: hearts staying red after visiting another page.
- F20: the previous person's inbox showing after switching accounts.
- F21: Back returning to a flex that was just deleted.
- F28: other devices being signed out when the password changes. Supabase does this itself.
- F43: the search box keeping the words of an earlier search.

## Missing features

### Necessary

| Feature | Status |
|---|---|
| Reading older comments (F09) | Added |
| An error state with a retry for the inbox and settings (F14, F30) | Added |
| An inbox that updates while it's open (F14) | Added |
| Forgot password | Already built, switched off. It needs an email service: see README, Deploy, step 4 |

### Recommended

| Feature | Status |
|---|---|
| Show or hide the password while typing | Added |
| Remove your profile photo | Added |
| Home-screen icons (F41) | Added |
| Everything under Proposals | Not built |

## Proposals

Not built. Times are for one developer, tests included.

1. **Profile numbers from the database** (half a day). One function that returns the flex count, skills and followers. Fixes F48 and makes profiles lighter.
2. **Moderation page** (2 to 3 days). A list of reported flexes for you, with "keep" and "remove". Today a hidden flex can only be reviewed in the Supabase dashboard. Worth doing before promoting the site.
3. **Blocking someone** (2 days). Hides both people's flexes and comments from each other. Touches every read rule, so it needs care.
4. **Follower and following lists** (1 day). The numbers are on every profile, but can't be opened.
5. **Changing your username** (1 day). Needs a redirect from the old address and a limit on how often.
6. **Changing or adding a photo on a posted flex** (1 day). Only the text can be edited now.
7. **Weekly email with the top flexes** (2 to 3 days). Needs an email service and an unsubscribe link.

## Measurements

### Database

Postgres 17 with 100,000 flexes, 300,000 comments, 300,000 notifications and 20,000 people. Second run of each query, so the data was in memory.

| Query | Before | After |
|---|---|---|
| Search flexes | 521 ms | 1.4 ms |
| Search people | 57 ms | 0.9 ms |
| Delete a flex | 167 ms | 1.2 ms |
| Delete an account | 1,464 ms | 6.7 ms |

### Pages

Lighthouse 13, phone settings, production build and Supabase on the same PC, middle of three runs (two for the old flex page). The PC was busy with other work, so the timings and performance scores say little and are left out. These numbers don't depend on speed:

| Page | Layout shift before | After | Accessibility | Best practices | SEO | Downloaded before | After |
|---|---|---|---|---|---|---|---|
| Home | 0.002 | 0.002 | 100 | 100 | 100 | 416 KiB | 423 KiB |
| Flex with a photo | 0.261 | 0.004 | 100 | 96 | 92 | 424 KiB | 429 KiB |

- Best practices on the flex page was 96 because of F54, fixed after this run.
- SEO on the flex page is 92 because Next.js sends the description after the first part of the page. It is in the HTML that arrives, and Next.js puts it in the head for crawlers that don't run scripts.
- The skill page had two accessibility failures before: F38 (heading order) and F52 (contrast). It scores 100 now.
- The extra 5 to 7 KiB is the new code for returning to pages, error messages and older comments.
