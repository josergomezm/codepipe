# Today queue, lead nudges & stage images — plan

Status: **done** (phases 1–6), on the `today-queue` branch.
Updated: 2026-12-01.
Mockups: the "Lead & Action Items layouts" design canvas (rounds 2 and 3).

## Goal

The lead and your action items become the stars whenever something is
pending. You work through **one item at a time, in the lead's order**. The
lead pushes harder as the day goes on: in the app, on a floating button on
every page, and with phone banners. Each urgency stage shows an image you
choose.

## Ground rules (every phase)

- **No hard-coded name.** The lead is always named from its persona
  (`lead.name`). Nothing in code, copy or defaults uses a name.
- **Review before committing.** Review each phase against
  `docs/code-review.md`, then commit it.
- **Tests.** Server logic gets vitest tests. The client has no test setup, so
  keep the logic (stage math, order resolution, streak) on the server, or in
  plain functions the server tests cover, and check the UI by hand.
- **Live updates.** Today, the lead button and the sidebar badge update from
  the existing websocket events when an item changes anywhere. They never
  poll.
- **Local time.** All times (day start, cutoff, "today") use the server's
  local time through `dates.ts`, like due reminders.
- **Phone first.** Every surface is laid out for a phone first. That's where
  nudges are answered.

## Why the lead doesn't re-rank items today

1. **No memory between briefs.** Each brief starts from zero apart from the
   free-text memo, so the lead can't see "listed 3 times, nothing moved".
2. **Nothing to re-rank with.** Items have no rank. During a brief
   `update_action_item` can only reword, re-date or log progress, and it
   refuses snooze and blocking.
3. **`clean_up` is passive.** It only asks for items that "look stale or
   settled". Nothing compares your effort per project with the items in each
   project, and nothing requires the lead to push you or suggest dropping
   something.

## Phase 1 — The lead remembers and orders (server) — done

- **The cutoff** (when #1 is due) is `schedule.cutoffHour` in the brief
  schedule, default 18, always at least an hour after the brief. The day
  starts when the brief runs, and `weekdaysOnly` decides the days off, so
  there's no separate "day" setting. A schedule sent without a cutoff keeps
  the one already set. Today's view gives it as `cutoffAt` (none on a day
  off).
- **Item memory** lives in `lead-state.json` → `itemBriefs`, keyed by item id,
  not on the item. The item's own `updatedAt` is "last moved": any update
  before the brief (progress, an edit, a snooze, you touching it) starts the
  count over. During the brief only progress the lead logs from a chat does,
  so rewording an item can't dodge its verdict.
  - `days`: brief days in a row it sat open and didn't move. Several "Brief me
    now" runs in one day count once.
  - Only open, blocking, unsnoozed items are counted. The rest drop out of the
    record.
  - An item the brief hasn't counted yet starts from the brief days since it
    last moved (weekends skipped when the brief skips them). Items that sat
    for weeks before this existed are flagged at the first brief, not three
    briefs later.
  - A snooze that ran out counts as a move.
  - An item touched during the run starts at 1 if it was never counted; if
    it was, its creation date is the floor, so rewording doesn't reset it.
  - The prompt shows it on every item line: "quiet 3 days, last moved 6d
    ago". The card's "Not moving" badge says "3 days".
- **Effort next to items.** Open items are grouped under their project with
  your message counts there (24h / 7d).
- **Stalled rule.** An item quiet for 3+ brief days (this one included) is
  listed under "Stalled". The brief must give each one a `stalled` entry:
  `push`, `snooze`, `unblock` or `drop`, plus why.
  - If the lead leaves one out, `post_brief` refuses **once** per run and
    names it (`stalledRefusedAt`).
  - On the next try, code fills in `push` with a stock reason. A brief never
    fails, or loops, over this.
  - The brief card shows them under "Not moving", with Snooze and Drop;
    each item's own card shows the verdict too (see "After" below).
- **Today's order replaces `top3`.** `post_brief` takes `order`: up to 5
  entries, each exactly one open item or one open chat.
  - It's stored as `today: { date, setAt, order, cleared, skipped }`.
  - `top3` stays optional so old briefs still render, and the card shows
    whichever a brief has.
- **Where each entry stands is read live**, so clearing something anywhere
  clears it here:
  - **Cleared:** an item resolved; a chat you marked done (the Done button
    on #1, stored as `today.chatsDone`); a chat you deleted (deleting means
    done).
  - **Gone, not a win:** an item dismissed, snoozed or missing.
  - Re-running the brief the same day keeps what's already cleared.
  - On a later day with no new brief, the old order shows as `carried`: only
    what's still open.
- **Changing the order:**
  - The lead tool `set_today_order` works only on your word; it's refused
    inside a brief.
  - Both refuse a snoozed item, the same thing twice, and a change to an order
    that was replaced meanwhile.
  - `PUT /api/lead/today/order` takes every open entry once, in the new order,
    plus an optional `moved` and `reason`. The reason goes into the next
    brief's prompt, never into the chat.
  - `GET /api/lead/today` returns the view.
- Phase 2 added the client callers, "It's blocked" and the cutoff picker.

## Phase 2 — Today page (client) — done

- **`/today` and the sidebar.** A "Today" entry tops the sidebar, with a
  `cleared / total` badge. It turns orange once #1 is past its cutoff or the
  order is left over from an earlier day, and green when everything is
  cleared. The app opens on Today when it starts at `/`; chat deep links
  (`?session=`) and workspace URLs stay as they are.
- **App-icon shortcuts.** The manifest has "Today" (`/today`) and "Message
  the lead" (`/today#lead`, which opens the lead's tab and focuses its
  composer). They have no icons of their own (the app has no PNGs yet), so
  Android shows the app icon. Android picks shortcuts up only when the PWA is
  reinstalled or updated: check on the phone.
- **The card for #1:**
  - `CountdownRing` drains toward `cutoffAt`, going violet → amber → orange →
    red when late. It writes the time out ("40m left") and has an
    `aria-label`. Its animation is `motion-safe` only.
  - **An item:** the card is the item's own `ActionItemCard` (answer options,
    steps, snooze, won't do). No second set of actions.
  - **A chat:** the card quotes its question and has a big "Open" button.
  - **Skip for now:** quick reasons ("It's blocked", "Not today", "Waiting on
    someone") or your own words. #1 moves to the end and the reason goes to
    the next brief. "It's blocked" is a skip reason, not a change to the item:
    *non-blocking* means "blocks nothing", which is the opposite.
- **Below the card:** items 2–5, fading, each with "Do first". Then a folded
  "Cleared today" list.
- **Above the card:** the progress bar. The streak joins it in phase 6.
- **The lead's thread** (`LeadThread`, which borrows the active session as the
  lead's page does) sits beside the order from `lg` up. On narrower screens
  it's behind a tab with an unread dot, and mounted only while that tab is
  open: an open chat counts as read.
- **Cutoff picker** ("#1 due by 6 PM") in the lead's toolbar.
- **Live updates.** The lead store holds `today`, and refetches on `lead`,
  `actions` change events. A `sessions` event refetches only when a chat is
  on the order, 2 s after things settle. A read that started before a reorder
  is dropped.
  `useNow` is one shared 30-second clock for countdowns.
- Checked in the app at 375 px and 1280 px, with a sample order put into the
  page's store (no brief run).

## Phase 3 — Lead button on every other page — done

- **`LeadFab`** (mounted in `App.vue`) shows on every page but Today and the
  lead's own page (both already show the lead), while
  something on the order is open. It holds the lead's avatar inside the
  countdown ring (`CountdownRing small`, with the avatar in its slot) and a
  badge with how many are left; the badge turns red when #1 is late. It sits
  higher on the chat page, clear of the message box.
- **Stages.** `useCountdown` (shared with `CountdownRing`) turns the cutoff
  into a tone: calm, then warn under 3h, urgent under 1h, then late. The tone
  is the nudge stage. Phase 4's phone banners use the same thresholds.
- **The bubble** shows one line about #1 with **Do it now** (opens Today) and
  **Later**. It shows once per `date : #1 : stage`, so:
  - it appears on the first page you go to after opening the app (which opens
    on Today, where the button is hidden), while #1 is open and not
    dismissed at its stage
  - it reappears when the stage changes or a new #1 comes up
  - "Later" is kept in `localStorage`
  
  Opening the sheet counts as answering it. Its border takes the stage
  colour. A screen reader hears it once per stage, from a live region that's
  always mounted. It's never a pop-up that blocks the screen.
- **The sheet** (`SheetModal`) has two tabs:
  - **Needs you:** the open entries in order; tapping one goes to Today.
  - **Chat:** the lead's latest finished reply to you (`MarkdownContent`,
    never raw HTML; not the brief's own sign-off) and a box that sends
    through `POST /api/lead/message`. While a brief is being written it
    answers 409 "try again in a minute": a message queued behind the brief
    would be dropped if the brief timed out. The server queues it
    on the lead's thread with `handleInput`, so the active chat doesn't
    switch. "Full thread" opens `/today#lead`.
- **Not doing: native Android chat bubbles.** They need a native app with its
  own push setup (Firebase); a PWA can't post one. Revisit only if the banners
  and this bubble prove easy to ignore.
- Checked in the app with a sample order put into the page's store: 1280 px
  (40m left, orange; sheet and Chat tab) and 375 px on a chat page (late, red;
  clear of the composer; "Later" quiets it). No message was sent.

## Phase 4 — Nudge stages and phone banners — done

- **Stages are the countdown's tones:** calm, warn (3h left), urgent (1h),
  late. `stageAt` in `server/src/lead/nudges.ts` mirrors the client's
  `useCountdown`, and each points at the other. Calm *is* the brief: its own
  notification is stage 1, so the morning brings the brief's push and, if
  anything is due, the due reminder. Due reminders are left as they are; each
  banner adds "(+N due)" for other items due today.
- **`LeadNudgeService`** ticks every 5 minutes (like `due-reminders.ts`) and
  sends **one push per stage per #1**. The key `date:#1:stage` is persisted in
  `lead-state.json` (`nudgeSent`), so a restart never repeats one, and a new
  #1 gets its own banners.
  - The key is recorded before sending, so a failed send isn't retried every
    tick.
  - Nothing goes out without push or a lead, on a day off, before today's
    brief, or for an order carried over from an earlier day.
- **The banner** has:
  - a title with the time ("Lead: 2h left on #1", "… 40m left — #1 is still
    waiting", "… #1 is 1h 30m late")
  - the lead's avatar as its icon
  - `tag: 'lead-nudge'`, so it replaces the last banner
  - `url: /today`
  - two buttons: **Do it now** and **In 30 min**
- **The lead's own voice.** `post_brief` takes `nudge_lines` (`warn`,
  `urgent`, `late`): one line each about #1, more insistent each time, with no
  time in it, at most 110 characters each. They're kept in `today.nudgeLines`
  with #1's ref and used as the banner's text while that ref is still #1.
  Otherwise the item's text is used. A reorder keeps them, and so does the
  lead re-setting the order while #1 stays the same. No extra AI calls.
- **`sw.js`:**
  - passes `image` and `actions` through
  - drops a `lead-nudge` push while any CodePipe window is focused (the
    in-app bubble already shows it)
  - on **In 30 min**, POSTs `/api/lead/nudges/later`. That holds nudges for 30
    minutes (`nudgesHeldUntil`) and clears `nudgeSent`, so the same stage comes
    back once the 30 minutes are up.
  - on **Do it now**, or a tap, opens `/today`
- Phase 5 added the stage image and the off switch.
- **The lead's look.** Every banner from the lead (nudges, and its replies in
  chats) starts with a colored dot and carries a crown as its status-bar
  badge (`leadBanner` in `server/src/push.ts`, `client/public/lead-badge.png`).
  The dot is the lead's purple on replies, and the countdown's color on nudges:
  yellow at 3h, orange at 1h, red when late. A web app can't tint the
  notification itself; Android picks that color.
- **Platform limits:**
  - Web Push can't show a live ticking countdown (native apps can). The time
    left is written in when the push is sent.
  - iOS shows neither images nor action buttons. There it's title, text and a
    tap that opens the app.

## Phase 5 — Your images per stage — done

- **Four fixed stages, not "up to 6".** The stages are the countdown's tones,
  so there's nothing to configure but the image. In the app they're named
  Calm (with the brief), Uneasy (3h left), Panicking (last hour) and Melted
  (late).
- **Nudges sheet** (the "Nudges" button in the lead's toolbar,
  `NudgeSettings`):
  - a **Phone nudges** switch (`nudgesOff`; the in-app bubble stays either
    way)
  - per stage: a preview (the lead's avatar until you set one), **Choose /
    Replace**, **Remove**, and a paste box
- **Upload straight from the phone keyboard.** The paste box takes a paste
  (Ctrl+V, or long-press Paste after Gboard copies a GIF), a drop, or a
  keyboard inserting the image itself (rich content). A paste never lands in
  the box: pasted text gets a hint, and pasted web content can't make the
  browser fetch from another site. An inserted image is
  read only when it's local (`blob:` / `data:`): the app never fetches another
  site. A video (some keyboards send MP4) gets "pick the GIF instead".
  **Test on the phone (Chrome and the installed PWA).**
- **Storage.**
  - Images go to `data/nudge-images` through the shared `image-upload.ts`
    (persona avatars now use it too): PNG, JPEG, GIF or WebP, up to 5 MB.
  - They're served at `/api/lead/nudge-images/<file>` with a fresh name per
    upload, so they cache safely.
  - The file's extension comes from its type, never its uploaded name, and
    image files (avatars too) are served with `nosniff`, so an upload can't
    come back as a page.
  - Replacing or removing an image deletes the old file.
  - Routes: `PUT /api/lead/nudges {off}`, `POST` and `DELETE
    /api/lead/nudges/images/:stage`. The settings come back in
    `GET /api/lead` as `nudges`.
- **Where they show:**
  - the Today card, as a 2:1 banner above #1
  - the lead button: inside the ring, in place of the avatar
  - the bubble, as a 2:1 picture
  - the phone banner: the `image` that shows when you expand it
  
  GIFs move in the app; phone banners show their first frame.
- Checked in the app at 375 px: the sheet, and a pasted MP4 refused. No image
  was uploaded to your real settings; the upload path is covered by server
  tests.

## Phase 6 — Light game layer — done

- **Streak** (`server/src/lead/streak.ts`): working days in a row on which
  today's #1 was cleared by its cutoff. Days off follow `weekdaysOnly`, so a
  weekend never breaks it. A missed working day resets it, including one with
  no brief. The best is kept.
  - **#1** is the first entry of the order as last set that's still in play
    (not dismissed, snoozed or gone). Skipping it ("It's blocked", "Not
    today") or "Do first" moves it, and clearing the new #1 still counts. So
    a blocked #1 never costs the day.
  - **When it was cleared** is exact:
    - an item: `resolvedAt`, which storage stamps on → done and clears on
      reopen, so a later edit doesn't move it
    - a chat: your first reply after the order was set
    - a deleted chat: when it's found gone
  - **When it's recorded:** every read of today's order settles it, writing
    only when it changes. That's `GET /api/lead/today`, which refetches on
    every item, chat or lead change, plus the 5-minute nudge tick, which runs
    whether or not push is on. Every write that replaces the order (a
    reorder, a re-run brief, `set_today_order`) settles it first.
  - **Storage:** `lead-state.json` → `streak: { count, best, lastDay }`.
    `GET /api/lead/today` returns `streak: { count, best, today }`. Chats are
    loaded only when a chat is on the order.
- **Nudge text:**
  - "2h left on #1 · 4-day streak"
  - "47m left on your 4-day streak"
  - "#1 is 10m late — your 4-day streak is gone"
  
  Never for a day already earned.
- **Today:** a streak line above the progress bar ("5-day streak · today's
  done", or "Clear #1 by 6:00 PM to keep it"). A short celebration shows when
  something is cleared while you watch, and a bigger one when it earns the
  streak day. It's `motion-safe`, `role="status"`, and gone after 2.6 s.
- **Not doing:** points, XP, badges, levels or leaderboards. They reward
  closing small items over the important one.
- Checked in the app at 375 px with a sample order and streak put into the
  page's store.

## After: Action items show the lead's view — done

Today is what to do now; Action items stays the full list. They're tied by
what each item's card shows:

- **"Today #N"** on an item in today's order (it opens Today). It's left off
  on Today itself.
- **"Not moving · N days"** on a stalled item, with the lead's verdict and why
  (`Snooze it: …`). `post_brief` keeps its verdicts in `today.stalled`. A lead
  re-setting the order keeps them, and so does a reorder. `TodayView.stalled`
  sends only those whose item is still open and not snoozed, until the next
  brief replaces them.
- **The sidebar count** for Action items is every open item, in grey. The
  Today badge is the one that pushes.

## Decisions (were open questions)

- **A waiting chat counts as cleared when you mark it done** (Done on #1) or
  delete it. Waiting for it to end without a question would leave the day
  hostage to the agent. It used to clear on any reply, but a reply may be
  "not yet", and that earned the streak for nothing.
- **#1 has a Done button.** An item is resolved (with an undo); a decision
  says to answer it on its card instead, since a tick would leave the team
  without an answer.
- **When #1 is skipped, the streak follows the new #1.**
- **Settings live in the lead's toolbar** (on Today and the lead's page): the
  brief time, the #1 cutoff, Focus, and Nudges.
