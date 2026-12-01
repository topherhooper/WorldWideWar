# The next top priority is to improve Quorum to create a party invite

## Why now

Said by Topher on 2026-12-01, straight after asking for Quorum to become its own app. Quorum
today finds a time and stops: once a time is locked there is nothing to send people, and when
the host already knows the date there is no reason to open Quorum at all. An invite is the
thing a host actually wants out of it.

## What would make it real

Topher makes an invite for a real get-together on his phone, pastes one link in the group
chat, and can see on that page who is coming without anyone texting him their answer.

## What we found

Asked one question, "what should creating a party invite produce?", with three choices:
an invite with RSVP when the date is known, a poll that becomes an invite once a time is
locked, or both. Topher chose **both**: a host can start either way.

The code this touches, by its paths on `main`. `web: Quorum is its own app` (#57, open) moves
the browser half from `packages/web/src/polls/` to `packages/quorum/src/polls/` unchanged, so
build on that branch if it has not merged.

- `packages/server/src/polls.ts:59` `createPoll`, `:230` `answerPoll`, `:263` `lockPoll`,
  `:219` `getPollPreview` (what a signed-out friend sees before signing in).
- `packages/server/src/api-types.ts:226` `PollStatus = 'open' | 'locked' | 'cancelled'`, and
  `:243` `PollView` with `lockedCandidateId`. A locked poll already knows its time and who
  said yes to it: that is most of an invite's data.
- `packages/web/src/polls/PollPage.tsx:159` draws a locked time as one result row with a
  "Locked" badge. Nothing on the page changes shape when a poll locks.
- `packages/web/src/polls/NewPoll.tsx` is the only way in, and it asks for candidate times.
- `packages/web/src/party/Invitation.tsx` is a different thing with a similar name: the
  dinner-party game's invitation, which deals a role. It is a precedent for a page that is
  read once from a group-chat link, not something to reuse.
- `docs/design/group-scheduler.md` is Quorum's design record. Its Q4 and Q5 put a sign-in in
  front of the first answer; an invite inherits that unless it is reopened.
- Open draft #50 (`web/poll-calendar-grid`) changes the new-poll form to an hourly grid and
  adds grid polls with no Yes/No answers yet. An invite that grows out of a locked poll has
  to work for both shapes of poll or say which.

Later the same day Topher added: "If possible it would be great to send some sort of confirmation
email." Read here as: a guest who answers gets an email confirming it, with the what, when and
where. Mail is switched off on the live site since #51 (no `MAIL_FROM`, so `LogMailer`), because
the game's turn alerts annoyed him. A confirmation email means turning the mailer back on for
this one kind of message without bringing the game alerts back with it; `notify()` in
`packages/server/src/notify.ts` is the one door all mail goes through.

## Assumed, not asked

- A "party invite" is an invitation to a real-world get-together (what, when, where, who is
  coming), not an invitation into one of the games on play.
- Answers are yes, no and maybe, from signed-in friends, the same accounts as polls.
- "Where" is free text. No maps, no address lookup.
- No calendar file, no reminders and no guest limit in the first version.
- The invite page should look like something worth sending, in the garden style, not like a
  results table.
- Alerts are off in production (#51), so nobody is told when an invite arrives or changes;
  the link in the chat is the whole delivery.
