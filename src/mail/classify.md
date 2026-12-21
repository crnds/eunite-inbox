# How conversations are sorted

Every conversation is in one of five categories, based on whose turn it is to write next.

| Category | Code | Meaning | How a conversation gets there |
|---|---|---|---|
| New | `new` | A new request: the client wrote once and nobody has answered | The only turn is the client's |
| Waiting for Respond | `waiting` | The client is waiting for us | The last turn is from the client, and it is not their only turn |
| Responded | `responded` | We are waiting for the client | The last turn is our reply to the client |
| Done | `done` | Finished | Marked done by hand, or no new turn for 14 days after our reply |
| Other | `other` | Nobody needs a reply | There are no turns, only newsletters or automated mail |

A **turn** is a message from the client, or a reply from the team that is addressed to the client. Automated mail and internal mail are not turns and never change the category.

Example: a client writes on Monday (New). We reply on Tuesday (Responded). If the client writes again, it is Waiting. Had the client written again on Monday evening, before our reply, it would have gone from New straight to Waiting. If nobody writes, it is Done after 14 days.

The rules are in [`classify.js`](classify.js), automated mail is detected in [`auto.js`](auto.js), and the category names shown on screen are in [`public/js/labels.js`](../../public/js/labels.js).

## Step 1: label each message

`labelMessages()` sorts the messages by the time the server received them. A mail found twice, such as a copy to yourself, is counted once. Each message then gets one label:

| Label | Given to | Is a turn |
|---|---|---|
| `auto` | Newsletters and automated mail | No |
| `client` | Mail from the client | Yes |
| `reply` | Mail from the team with the client in To or Cc | Yes |
| `internal` | Mail from the team without the client in To or Cc | No |

**The team** is the signed-in agent plus every address in `TEAM_DOMAINS`.

**The client** is the first of these that exists:

1. People outside the team who wrote in the conversation, including their Reply-To addresses.
2. People outside the team we wrote to.
3. In purely internal mail, the colleague.

What this means in practice:

- Forwarding a client's mail to a colleague or a supplier is not a reply. The client stays in New or Waiting.
- A colleague's reply to the client counts, if the agent received a copy. Each agent's mailbox is sorted separately.
- A conversation started by the agent is Responded.
- Mail between colleagues follows the same turns.

### Automated mail

`detectAuto()` looks only at the headers and the sender's address.

| Value | Kind | Detected by |
|---|---|---|
| `AUTOMATIC` (2) | Out-of-office replies, bounces, no-reply senders | `Auto-Submitted` (except `no`), empty `Return-Path`, `X-Autoreply`, `X-Autorespond`, `Precedence: auto_reply`, or an address such as `no-reply@` or `mailer-daemon@` |
| `BULK` (1) | Newsletters and marketing | `Precedence: bulk` or `junk`, or `List-Unsubscribe` without `List-Post` |
| `PERSON` (0) | Written by a person | Everything else |

`AUTOMATIC` mail is always labelled `auto`. `BULK` mail is labelled `auto` only until the team has written in the conversation, because some clients send personal mail through CRM tools that add newsletter headers. Mail sent by the agent is never `auto`.

## Step 2: choose the category

`classify()` uses the first rule that matches:

1. **Moved by hand, and no new turn since:** the category chosen by hand. A snooze (`snoozed`) keeps the conversation out of the categories until its time, then puts it in Waiting with `reason: 'snooze-ended'` until the agent acts. A conversation set to Responded this way still becomes Done after 14 days.
2. **No turns:** Other.
3. **The newest mail is from before the agent's history start:** Done. The app shows the whole mailbox, and without this rule years of unanswered old mail would fill New. The history start is the first sign-in minus `HISTORY_DAYS` (30), stored per account as `accounts.since`.
4. **The only turn is from the client:** New. An automatic reply, a newsletter or an internal forward is not a turn, so it does not change this.
5. **The last turn is from the client:** Waiting (they wrote more than once, or wrote again after our reply).
6. **The last turn is our reply, more than 14 days old:** Done.
7. **The last turn is our reply:** Responded.

Apart from rule 3, New and Waiting never close by themselves, however old they are.

The 14 days are set with `AUTO_DONE_DAYS`.

### Result

`classify()` returns `{ status, since, reason }`.

| `reason` | Meaning |
|---|---|
| `rule` | Sorted by the last turn |
| `manual` | Moved by hand |
| `auto-closed` | Became Done because the 14 days passed |
| `history` | Done because it is from before the agent started using the app |

`since` is the time the category started. For New and Waiting, it is the **first unanswered** client mail, not the latest reminder: if a client writes on Monday and again on Wednesday, they have waited since Monday. The New and Waiting lists show the longest wait first. The other lists show the newest mail first.

## Moves made by hand

Agents can move a conversation to Waiting, Done or Other, never to New: New comes only from the mail itself. "Send and mark done" also counts as a move to Done. The app itself records a move to Responded in one case: a reply was sent, but its copy could not be saved in the Sent folder.

A move ends at the next turn, from either side, and the rules apply again. Automated and internal mail do not end it. Neither does older mail that the app loads after the click (`backfilled`): a big mailbox loads newest first, so an older part of a conversation can appear after the agent has moved it.

The database stores three values for each move:

| Column | Meaning |
|---|---|
| `manual_state` | The chosen category |
| `manual_through` | The highest message id the agent could see when they clicked |
| `manual_at` | The time of the click |

When two conversations turn out to be one and are merged, the move is kept only if both had the same one.

## Rules to keep when changing this

- **All sorting stays in `classify.js`, and it stays pure:** no database, network or clock. The current time is passed in as `now`.
- **Never store the category.** It is calculated on every read, which is why Done after 14 days needs no background job.
- **Compare message ids, not times, to decide whether a move has ended.** A mail can arrive before the click but appear in the app after it. It must still reopen the conversation. For the same reason, message ids must never be reused.
- **Add a test first** in [`test/unit/classify.test.js`](../../test/unit/classify.test.js), then run `npm test`.
- **Run `npm run build:demo` afterwards.** The demo contains a copy of these rules, and `npm test` fails if it is out of date.

## Known limit

If a client and an outside supplier have both written in the same conversation, both count as the client. A reply to either one makes it Responded.
