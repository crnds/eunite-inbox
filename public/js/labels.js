// The wording of the categories. Change a name here and it changes everywhere (and in i18n/th.js).
import { t } from './i18n.js';

/** An object whose texts are read in the agent's language each time they are used. */
const words = (texts) => Object.defineProperties({}, Object.fromEntries(Object.entries(texts).map(([key, text]) => [key, { get: () => t(text), enumerable: true }])));

export const CATEGORIES = {
  new: words({ name: 'New', short: 'New', empty: 'No new requests. A client’s first mail appears here until you reply.' }),
  waiting: words({ name: 'Waiting for Respond', short: 'Waiting', empty: 'No one is waiting for a reply.' }),
  responded: words({ name: 'Responded', short: 'Responded', empty: 'No answered conversations are open. They appear here after you reply.' }),
  done: words({ name: 'Done', short: 'Done', empty: 'Nothing is done yet. Conversations appear here when you mark them done.' }),
  other: words({ name: 'Other', short: 'Other', empty: 'No newsletters or automated mail.' }),
};

/** Not a category: every conversation, newest first, like a plain inbox. */
export const ALL_MAIL = words({ name: 'All mail', empty: 'There is no mail in this mailbox yet.' });

/** Not a category either: conversations put away until a set time. */
/**
 * How mail is sorted, in words, for Settings and the sidebar tooltips. Must say what src/mail/classify.js does:
 * change both together. `days` is the team's AUTO_DONE_DAYS, `history` its HISTORY_DAYS.
 */
export function sortingRules(days = 14, history = 30) {
  return {
    turn: t('A turn is a mail from a client, or a reply from you or your team. Newsletters and automated mail are not turns.'),
    rules: {
      other: t('No turns at all.'),
      new: t('Only one turn, from the client: their first mail, with no reply yet.'),
      waiting: t('The last turn is from the client, and it is not their first mail with no reply: they wrote again.'),
      done: t('The last turn is our reply, {days} or more days ago.', { days }),
      responded: t('The last turn is our reply, less than {days} days ago.', { days }),
    },
    order: ['other', 'new', 'waiting', 'done', 'responded'],
    exception: t('If you moved a conversation by hand (to Done, or any category), it stays there until a newer turn comes. A newer mail from the client sends it to New or Waiting for Respond, by the rules above; a newer reply from you, to Responded.'),
    also: [
      t('Snoozed conversations come back to Waiting for Respond at the time you chose.'),
      t('When you first sign in, client mail more than {history} days old with no reply goes to Done, so old mail does not fill New and Waiting for Respond.', { history }),
    ],
    byHand: t('Or you moved it here by hand: it stays until a newer turn comes.'),
    allMail: t('Every conversation, whatever its category.'),
    snoozed: t('Put away until the time you chose, then back in Waiting for Respond.'),
  };
}

export const SCHEDULED = words({ name: 'Scheduled', short: 'Scheduled', empty: 'Nothing is scheduled. Choose the arrow next to Send to send a mail later.' });
export const SNOOZED = words({ name: 'Snoozed', short: 'Snoozed', empty: 'Nothing is snoozed. Snooze a conversation to put it away until later.' });

/** Folders on the mail server that have a known job. */
export const FOLDER_ROLES = words({ inbox: 'Inbox', sent: 'Sent', drafts: 'Drafts', junk: 'Spam', trash: 'Trash', archive: 'Archive' });

/** The move buttons for each category: [target, label]. Read in the agent's language each time. */
const MOVE_LABELS = {
  new: [['done', 'Mark done'], ['other', 'Move to Other']],
  waiting: [['done', 'Mark done'], ['other', 'Move to Other']],
  responded: [['done', 'Mark done'], ['waiting', 'Move to Waiting']],
  done: [['waiting', 'Reopen']],
  other: [['waiting', 'Move to Waiting'], ['done', 'Mark done']],
  snoozed: [['waiting', 'Unsnooze'], ['done', 'Mark done']],
};
const MOVED_LABELS = { done: 'Marked done', waiting: 'Moved to Waiting', other: 'Moved to Other', snoozed: 'Snoozed' };
export const MOVES = new Proxy(MOVE_LABELS, { get: (all, key) => all[key]?.map(([to, label]) => [to, t(label)]) });
export const MOVED = words(MOVED_LABELS);
/** The client is waiting for us: their first mail (New), or they wrote again (Waiting). */
export const unanswered = (status) => status === 'new' || status === 'waiting';
