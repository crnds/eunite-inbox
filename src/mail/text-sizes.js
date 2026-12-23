// The text sizes of a message, in points. This is the only list: the page gets it with the session (GET /api/session),
// cleanMessage() lets through exactly these, and buildMail() writes the default into the mail.
// The seven are the ones of TinyMCE, the editor in Zimbra, and HTML's own sizes 1 to 7; Zimbra's list
// (fontSizes in its AjxMsg.properties) has them all. Zimbra's default is 12; the team chose 14.
export const TEXT_SIZES = { sizes: [8, 10, 12, 14, 18, 24, 36], standard: 14 };
