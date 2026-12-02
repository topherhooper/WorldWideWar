---
status: open
kind: task
area: web
priority: 1
blocked-by: ''
---

# New poll is a grid filled from your calendar

## Next step

The grid half is done: new poll and the poll page are the week board from Quorum's card
(`packages/quorum/src/polls/Board.tsx`), tapped by hand. What is left is the calendar. Add
"Use my calendar" to the new-poll board and to the poll page while answering: read Google
free/busy as `polls/CalendarProbe.tsx` does (`reauthenticateWithPopup` with the
`calendar.freebusy` scope, then `freeBusy` with the token from `credentialFromResult`), tap on
every slot no busy event overlaps, and leave every cell editable after. Then delete the probe
page and its route.

Done when the owner, in desktop Chrome, makes a poll and answers one without tapping a slot
by hand, and no raw JSON is on screen.

#50 built an hourly window for this before the board existed; its server shape is not what the
board uses, so read
[docs/design/calendar-availability.md](../docs/design/calendar-availability.md) ("The board")
before reviving any of it.
