# Group scheduler, a better WhenIsGood

The scheduler is a way for friends to pick a time for a social event: an organizer posts a
few candidate times, each friend confirms theirs from a phone, and the tool does the chasing
of whoever has not answered. It is built in this repo beside the game and reuses the
server's accounts, deadline sweeper and notification door. Two problems, and they are
different ones: sharing availability is too much work (the grid is the friction), and the
organizer ends up chasing the last one or two people (the poke is the friction).

What would make it real: five friends get one link in the group chat, each marks their
availability on a phone in under thirty seconds, and the last holdout answers after the tool
pokes them, without the organizer sending a single follow-up text. That is the same shape as
the repo's own spec sentence, which is part of why it fits here. One part of that shape did
not survive: Q4 and Q5 put an account and a sign-in in front of the first answer, so the
"without an account" half is given up on purpose.

## What WhenIsGood does, and does not

The reference product is WhenIsGood (`whenisgood.net`). Direct fetch of the site was blocked
by the sandbox egress proxy, so everything here comes from search-result summaries, not the
site itself. The organizer creates a date and time grid and shares a link, and respondents
paint the slots they are free. It is free and has no accounts; a $20 a year tier removes ads
and adds Excel export. It stops at collecting availability: no calendar invite, no payment,
no reminders at all, and thin timezone handling. It has run the same way for well over a
decade. So the gap is real and specific: WhenIsGood has no poke.

## Plans that change with headcount

A poll's outcome can be conditional on how many commit: each candidate time shows its
confirmed count and what that count unlocks ("3 -> Catan, 5+ -> Werewolf"). Decided for v1
as organizer-typed tiers (Q10). It matters beyond convenience for two reasons:

- It is a poke. "One more and Saturday becomes Werewolf night" makes the holdout pivotal,
  which is a sharper lever than "4 of 5 have answered." It names what the group gains from
  them rather than what they are failing to do.
- It ties back to this repo. The repo's own games run at different headcounts (the balance
  gate sweeps 2/4/6/8/12 players), so a scheduler that knows the confirmed count could
  suggest one of them. That is a link, not a dependency.

## Poke levers

Five levers survived the decisions: progress or social proof ("4 of 5 are in"), naming the
holdouts to the whole group (Q9), peer nudges that arrive from a named friend (Q9), the
pivotal-person line when a headcount tier is one person away (Q10), and deadline escalation
as an optional deadline nears. Default-with-an-out, where silence is read as a yes, was
dropped by Q8: only an explicit answer counts.

## Invites

Added 2026-12-01. A poll finds a time and stops; an invite is the thing a host sends. Topher's
words, in order: "improve Quorum to create a party invite"; "it would be great to send some
sort of confirmation email"; and, on seeing the first version, "each invite link should be a
static site with an associated button/link to rsvp with contact info".

So an invite is a public page. Anyone with the link reads what, when and where and who is
coming, and answers yes, maybe or no by leaving a name and an email. Nobody signs in to come
to a party. Making one needs the host's sign-in, and only the host sees the contact details.

There are two ways to make one, because he asked for both. When the host already knows the
date they make the invite directly. When they do not, they run a poll, lock a time, and the
locked poll offers "Make the invite": the time is the poll's, everyone on the poll is a guest,
and whoever said yes to that time is already down as coming.

| Decision                                                                   | Rejected                                                         | Why                                                                                                                                                                                                                                                                          |
| -------------------------------------------------------------------------- | ---------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Answer with a name and an email, no account                                | Sign in with Google before answering, as polls do (Q4, Q5)       | The first version did that and Topher overruled it the same hour. The people at a party are not all people who will sign in to a scheduling tool, and an invite that asks for an account before it shows the address is not an invite.                                       |
| The whole invitation is public to anyone with the link                     | Show the place only after sign-in                                | It follows from the row above: with no sign-in there is nobody to show it to later. The link is an unguessable id and is only as public as the chat it is pasted into. A host who minds can leave "where" vague.                                                             |
| Guest names are public; emails are for the host alone                      | Hide who is coming; or show everything                           | "Who else is going" is half of why people answer. An email address is not the group's to see.                                                                                                                                                                                |
| A returning guest is recognised by a token in their browser, then by email | A link per guest; or a new line every time someone answers       | A token needs nothing from the guest. Email catches the second device and the person carried over from the poll. The cost: anyone who knows a guest's email can change that guest's answer. Among friends that is acceptable, and the guest is mailed every time it happens. |
| An invite is its own document (`invites`), linked back by `fromPollId`     | A locked poll changes shape and becomes the invite               | The direct way in has no poll at all. A poll also carries one yes/no per candidate time, which leaves "maybe" nowhere to go.                                                                                                                                                 |
| A yes on the locked time carries over as a yes on the invite               | Everyone starts unanswered                                       | They already said they can make it. Asking again is the chasing this tool exists to remove. A no does not carry over: declining a time is not declining the party.                                                                                                           |
| Each answer mails that guest a confirmation                                | Mail the host on every answer; mail everyone when details change | It is what was asked for. It goes straight through the mailer, not `notify()`: it is a receipt for something the guest just did, not an alert, so it has no preference switch.                                                                                               |

What it does not do yet: edit an invite after making it, remind anyone, cap the guest list
below 40, or hand out a calendar file.

**The answer route is open to the internet and sends mail.** `POST /api/invites/:id/rsvp`
takes no sign-in and mails whatever address it is given, so someone with an invite link can
make the site send that invite's confirmation to an address that never asked for it. What
bounds it today: only a signed-in host can create an invite, an invite holds at most 40
guests, and the mail says why it arrived. There is no rate limit and no check that the address
belongs to the person typing it. If invites ever go beyond a circle of friends, that needs
one.

The confirmation is the one kind of mail the live site sends. Mail had been off since #51
because the game's turn alerts annoyed Topher, and both went through one mailer. Topher's
call on 2026-12-01 was to split them: game alerts have their own switch (`GAME_ALERTS`, off)
and `MAIL_FROM` is back so a confirmation goes out.

## Assumptions still standing

- The group is small, 2 to 12, and everyone is reachable through the organizer's group chat.
- These are social events among friends, not work meetings, so no calendar-sync integration
  is needed for v1. The standing availability profile from Q6 stands in for it until the
  phone app.
- "Effective psychology" means the poke should get a reply, not maximize engagement. It must
  not feel like a dark pattern to a friend.

## Decisions

| Decision                                                                                                                                                                                                          | Rejected                                                                                                                                                                                                                            | Why                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                |
| ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Pokes arrive as push notifications from an app every respondent installs (Q2).                                                                                                                                    | Paid SMS (Twilio etc.); email via the existing `notify()`; organizer's own phone sending texts (Android SMS gateway, iOS Shortcuts automation); one-tap prefilled `sms:` links the organizer sends; carrier email-to-text gateways. | Texting is the best channel but must cost nothing, which rules out paid SMS. Email is not where friends are. The organizer-phone options keep the organizer in the loop or depend on one person's handset. Carrier gateways are being shut down (AT&T's included). Accepted cost: a holdout who never installs cannot be poked at all — the install is now the first poke.                                                                                                                                                                                                                                                                                                                         |
| Ship a full web app first, then a separate native phone app; no Capacitor wrap (Q4). In the web phase, "installs an app" means Add to Home Screen and web push.                                                   | Capacitor wrapping the web app; native (Expo/React Native) from day one; web app only, forever.                                                                                                                                     | A real phone app is the long-term goal, but the web app is free and reuses `packages/web` and the server. The owner chose a separate native app over a wrapped web view. Native-only features (reading the phone calendar to pre-fill availability, Yes/No buttons on iPhone notifications) wait for the phone app.                                                                                                                                                                                                                                                                                                                                                                                |
| Accounts from the start, one account shared and synced across web and phone app (Q4).                                                                                                                             | Anonymous respondents with no account (WhenIsGood's model); separate per-platform identities.                                                                                                                                       | Sync across devices needs a server-side identity, and Firebase Auth already provides one (`packages/web/src/auth.tsx`, `packages/server/src/auth.ts`). Cost: sign-in now sits in front of a first answer, the friction WhenIsGood avoids. Consequence for later: if the iOS app offers Google sign-in, App Store review requires Sign in with Apple too.                                                                                                                                                                                                                                                                                                                                           |
| Sign in before seeing or answering a poll (Q5).                                                                                                                                                                   | Firebase anonymous guest on link-open, answer first, upgrade to a real account after (`linkWithCredential` keeps the uid).                                                                                                          | One kind of user and no upgrade path to build or test. Accepted cost: every invitee meets a sign-in screen before the poll, which is the drop-off point WhenIsGood avoids, so sign-in must be one tap and the poll's title and who asked should show behind it.                                                                                                                                                                                                                                                                                                                                                                                                                                    |
| Each account keeps a standing weekly availability profile; every poll arrives pre-filled from it, and answering is confirming or fixing exceptions (Q6).                                                          | Painting a fresh grid per poll (WhenIsGood); tapping Yes/Maybe/No on organizer options with nothing pre-filled (Doodle).                                                                                                            | Accounts exist now, so availability can outlive one poll. After the first poll, answering is one tap. It also gives the poke a default-with-an-out to say ("we think you're free Saturday — confirm?"), and lets a poll show a likely answer before anyone responds. Cost: the first-time setup is a bigger ask than one poll, so it must be skippable or built from the first answer.                                                                                                                                                                                                                                                                                                             |
| An organizer creates a poll as a few candidate times; each respondent's profile pre-ticks Yes/No on each, and they confirm (Q7).                                                                                  | A date range where the tool proposes the best times by overlaying everyone's profiles.                                                                                                                                              | Cheapest version that works, phone-friendly, and keeps the organizer in charge of what is on the table. The date-range version is the more ambitious product and stays open as a later "suggest times" button on the create screen; it needs no change to the profile data, only a reader over it.                                                                                                                                                                                                                                                                                                                                                                                                 |
| Only an explicit answer counts. The profile pre-fills, but silence is never an answer; a holdout stays "not answered" until they commit (Q8).                                                                     | The profile answering for a silent respondent at the deadline (default-with-an-out); a per-poll organizer toggle for it.                                                                                                            | Owner: "They must commit." A pre-filled guess the friend never confirmed is not a plan anyone can hold them to. Consequence: pokes have to move people by pressure (progress, deadline, who is still missing) rather than by defaults, and a holdout can still stall the group, so the pokes carry the whole weight. The default-with-an-out candidate in the strategy list is dropped.                                                                                                                                                                                                                                                                                                            |
| Everyone in the poll sees who hasn't answered, by name, and any member can send a holdout a nudge that arrives as from them ("Alex is waiting on you for Saturday") (Q9).                                         | Organizer sees names while the group sees only a count; counts only, every poke sent by the app.                                                                                                                                    | Since silence never answers (Q8), pressure is the only lever left, and a nudge from a named friend lands harder than one from an app. It also spreads the chasing across the group instead of leaving it all to the organizer. Risk: it becomes a shaming tool, so peer nudges need a rate limit (proposed: one per friend per holdout per day).                                                                                                                                                                                                                                                                                                                                                   |
| v1 polls carry optional headcount tiers the organizer types ("3+: Catan", "5+: Werewolf"); each candidate time shows its confirmed count and the tier reached, and pokes can say "1 more unlocks Werewolf" (Q10). | A catalog of games with player ranges that suggests automatically; leaving tiers out of v1.                                                                                                                                         | Text plus a number is cheap, and it powers the pivotal-person poke from day one, which matters because pressure is the only lever (Q8). A catalog needs curating and covers only games, while tiers cover any plan that scales with headcount.                                                                                                                                                                                                                                                                                                                                                                                                                                                     |
| The scheduler lives in this repo, beside the game, importing the existing server code (Q11).                                                                                                                      | A new repo seeded with copies of `tick.ts`, `notify.ts`, `unsub.ts` and the auth pieces.                                                                                                                                            | Owner: "I would like to continue to maintain this fairly functional project." One repo keeps the game maintained alongside the new product, with no copied code to drift. What this costs: (1) `CLAUDE.md`'s one-sentence spec is about the game, so the scheduler needs its own; (2) `tools/ci/src/changed-areas.ts:44` knows only engine/server/web/tools, and a path outside them counts as root and runs every sweep, so a new `packages/scheduler` would drag the game's mapgen and balance runs along unless it is added there (code in `packages/server` and `packages/web` already skips both — see Route); (3) shipping means relighting the mothballed site (#40, `docs/deployment.md`). |
| A holdout is a member who has not confirmed; members are everyone who opened the link signed in, plus people the organizer adds from past polls, who get a push invite (Q12).                                     | Link-openers only; an organizer-entered expected headcount ("2 haven't opened it").                                                                                                                                                 | Q9 names holdouts, but nobody can be named who never opened the link. Adding from past polls makes the second poll better than the first, and its invite is the only push that reaches a friend who missed the group chat.                                                                                                                                                                                                                                                                                                                                                                                                                                                                         |
| Every member sees every member's Yes/No on every time, as in Doodle (Q13).                                                                                                                                        | Counts plus named holdouts only; the organizer alone seeing names.                                                                                                                                                                  | Holdouts are already named publicly (Q9), so hiding who said No would be an odd half-measure, and visible answers give the group something to argue about.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         |
| The organizer locks the final time by hand; nothing auto-locks, and the deadline only escalates pokes (Q14).                                                                                                      | Auto-lock at the deadline on the most Yes votes; auto-lock the moment the last member answers.                                                                                                                                      | Follows Q8: nothing is decided on anyone's behalf. Cost: a poll whose organizer goes quiet stays open, so the organizer is the one person the app cannot replace.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| App pokes: at most three per member per poll, spaced by the deadline (halfway, last 24 h, last 3 h; 24 h and 72 h without one), never 21:00–09:00 in the recipient's zone (Q15).                                  | At most two, leaning on friend nudges; daily until answered.                                                                                                                                                                        | Enough to reach someone who missed one, few enough not to read as nagging from an app. Friend nudges (Q9) carry the rest of the pressure.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          |
| The availability profile is hourly: 7 days × 24 hours, each free, busy or unknown, learned from answers and editable (Q16).                                                                                       | 7 days × 4 parts of day (recommended); weekday/weekend × 4 parts.                                                                                                                                                                   | The owner chose precision. Cost: 168 cells do not fit a phone as one grid, so the editor needs day tabs, a paint gesture and copy-this-day, and a few answers teach it less per answer. A No teaches only the span's first hour, since it says they cannot start then, not that every hour is taken.                                                                                                                                                                                                                                                                                                                                                                                               |
| A candidate time has a start and an end, at most 24 hours long (Q17).                                                                                                                                             | Start time only (recommended).                                                                                                                                                                                                      | It matches how plans are made ("Sat 7–11pm") and lets the hourly profile check the whole span. Cost: three inputs per row on the create screen instead of one, softened by each new row copying the previous row's times.                                                                                                                                                                                                                                                                                                                                                                                                                                                                          |
| The product is called Quorum (Q18).                                                                                                                                                                               | Holdout; Nudge; deciding later.                                                                                                                                                                                                     | Quorum names the outcome — enough people for the plan — which is exactly what headcount tiers show. Open: it shares the game's hostname and home-screen icon until someone decides otherwise before launch.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        |

## Route

The order is set by risk, not by the order a user meets the features. Everything after the
Decisions table hangs on one assumption from Q2: that a push notification reliably reaches a
friend's phone from a web app, including an iPhone that has added the site to its home screen.
Nothing in this repo has ever sent a push. So the first piece of work is the push channel
itself, and nothing about polls is built until a nudge has visibly buzzed a real iPhone and a
real Android phone.

That first piece is worth having even if the scheduler stopped there, which is why it is safe to
start with: the game's own turn reminders and "turn resolved" mail (`tick.ts:151`,
`resolve.ts:140`) would arrive as pushes too. Concretely it is a web app manifest and a service
worker in `packages/web`, Firebase Cloud Messaging on the same Firebase project, device tokens
stored on the user doc as an optional field (old user docs have none, and every reader treats
absence as "no devices"), and a push transport inside `notify()` beside the email one, so the
per-kind preferences and the one-door rule in `notify.ts:64-69` cover pushes without a second
gate. The iPhone needs an Add to Home Screen walkthrough, because without it iOS never offers
the permission prompt at all. Testing needs HTTPS on a real phone, so it rides a Firebase
Hosting preview channel against the existing Cloud Run service rather than relighting the
mothballed site.

If the push does not arrive reliably on an iPhone, stop and reopen Q2 before building anything
else: the organizer-sent prefilled `sms:` links are the rejected option most likely to come back.

With pushes proven, the poll comes next, as its own `polls` collection rather than a fourth
member of the `GameDoc` union in `store.ts:90`. A poll has no seats, turns, seed or redaction,
and forcing it into the game base type would make every game reader learn to skip it. It shares
users, auth and `notify()`, and nothing else. Its code lives in `packages/server` and
`packages/web` rather than a new package, which keeps CI as it is: the changed-areas table
already runs server tests for server changes and skips the mapgen and balance sweeps unless the
engine or tools change. The poll needs one route outside the `RequireAuth` wall in
`packages/web/src/main.tsx:29`, so that a friend opening the link sees the poll's title and who
asked before the sign-in button (Q5). Answering is Yes/No per candidate time. The organizer locks
the final time by hand.

The availability profile comes third, as another optional field on the user doc, a weekly
pattern of free and busy blocks. It is filled from a person's first answers rather than by a
setup screen, so the bigger first-time ask from Q6 never appears as a form: answer one poll and
the next one arrives pre-ticked. Pre-ticks are only ever suggestions (Q8), and a poll records
nothing until the person confirms.

Headcount tiers follow, because they are only text and a threshold on the poll, and their
payoff is in the pokes, which come last. A poke is composed by one pure function of the poll and
the recipient, with no clock or I/O in it, so the whole psychology layer is unit-testable the way
the engine is: progress ("4 of 5 are in"), naming who is missing, the pivotal-person line when a
tier is one person away, and the deadline. The app's own pokes are driven by the existing
minute tick in `tick.ts:39`, escalating as an optional deadline nears. Peer nudges are a POST
from a friend, rate-limited on the poll document at one per friend per holdout per day, and
delivered as from that friend.

Two things happen at the end of the web phase rather than along the way. `CLAUDE.md` gets the
scheduler's own spec sentence beside the game's, and the site is relit by following the
mothball runbook in `docs/deployment.md` in reverse. The phone app is a separate project after
that, on the same accounts: Expo, Sign in with Apple alongside Google (App Store review requires
both if Google is offered), and the two features held back for native, reading the phone's
calendar to pre-fill the profile and Yes/No buttons on the iPhone notification itself.

## Superseded in part (2026-10-02)

Availability now comes from each member's Google Calendar or a painted grid, a poll is a date
range with a heatmap rather than organizer-typed candidate times, and the profile learned from
Yes/No answers is replaced by a remembered weekly pattern. Q4's deferral of calendar reading,
Q7, Q16 and the "no calendar-sync" assumption above are overturned there, with the reasons:
[calendar-availability.md](calendar-availability.md).
