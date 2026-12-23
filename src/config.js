// Settings come from environment variables; see deploy/eunite-inbox.env.example.
import path from 'node:path';
import { normalizeMember, isTeamMember } from './mail/groups.js';

const LOOPBACK = new Set(['localhost', '127.0.0.1', '::1']);

export function loadConfig(env = process.env) {
  const problems = [];
  const text = (name, fallback) => {
    const value = env[name]?.trim();
    if (value) return value;
    if (fallback === undefined) problems.push(`${name} is required`);
    return fallback ?? '';
  };
  const number = (name, fallback) => {
    const value = Number(text(name, String(fallback)));
    if (!Number.isFinite(value) || value < 0) problems.push(`${name} must be a number`);
    return value;
  };
  const list = (name, fallback) => text(name, fallback).split(',').map((s) => s.trim()).filter(Boolean);

  const server = (prefix, securePort) => {
    const host = text(`${prefix}_HOST`, '127.0.0.1');
    const security = text(`${prefix}_SECURITY`, 'tls').toLowerCase();
    if (!['tls', 'starttls', 'none'].includes(security)) problems.push(`${prefix}_SECURITY must be tls, starttls or none`);
    if (security === 'none' && !LOOPBACK.has(host)) {
      problems.push(`${prefix}_SECURITY=none would send passwords unencrypted to ${host}; it is only allowed for 127.0.0.1`);
    }
    return { host, port: number(`${prefix}_PORT`, securePort), security };
  };

  const publicUrl = text('PUBLIC_URL');
  let origin = '';
  let secure = true;
  let loopback = false;
  try {
    const url = new URL(publicUrl);
    origin = url.origin;
    secure = url.protocol === 'https:';
    loopback = LOOPBACK.has(url.hostname.replace(/^\[|\]$/g, ''));
    if (!secure && !LOOPBACK.has(url.hostname)) problems.push('PUBLIC_URL must start with https://');
    if (url.pathname !== '/') problems.push('PUBLIC_URL must not contain a path; give eUnite Inbox its own host name');
  } catch {
    if (publicUrl) problems.push('PUBLIC_URL is not a valid address');
  }

  // Zimbra's web address, for Schedule send (src/mail/zimbra.js). Empty: the mail server cannot hold mail, and the feature is hidden.
  let zimbraUrl = text('ZIMBRA_URL', '');
  if (zimbraUrl) {
    try {
      const url = new URL(zimbraUrl);
      if (url.protocol !== 'https:' && !(url.protocol === 'http:' && LOOPBACK.has(url.hostname))) problems.push('ZIMBRA_URL must start with https://: passwords are sent to it');
      if (url.pathname !== '/' || url.search || url.username) problems.push('ZIMBRA_URL must be a plain address without a path, e.g. https://mail.example.com');
      zimbraUrl = url.origin;
    } catch { problems.push('ZIMBRA_URL is not a valid address'); }
  }

  const config = {
    origin,
    secureCookie: secure,
    // On a loopback address, refuse other Host headers so a web page cannot reach the app by DNS rebinding.
    hostCheck: text('HOST_CHECK', loopback ? 'true' : 'false') !== 'false',
    host: text('HOST', '127.0.0.1'),
    port: number('PORT', 8090),
    dataDir: path.resolve(text('DATA_DIR', './data')),
    allowedUsers: list('ALLOWED_USERS').map((s) => s.toLowerCase()),
    teamDomains: list('TEAM_DOMAINS').map((s) => s.toLowerCase().replace(/^@/, '')),
    imap: server('IMAP', 993),
    smtp: server('SMTP', 465),
    zimbraUrl,
    tlsName: text('MAIL_TLS_NAME', ''),
    loginName: text('LOGIN_NAME', 'full'),
    incomingFolders: list('INCOMING_FOLDERS', 'INBOX'),
    sentFolder: text('SENT_FOLDER', ''),
    saveSent: text('SAVE_SENT', 'true') !== 'false',
    autoDoneDays: number('AUTO_DONE_DAYS', 14),
    // Unanswered mail older than this many days before the first sign-in counts as Done.
    historyDays: number('HISTORY_DAYS', 30),
    maxAttachmentBytes: number('MAX_ATTACHMENT_MB', 25) * 1024 * 1024,
    pollSeconds: number('POLL_SECONDS', 60),
    // The groups every agent starts with, each given once by name: { name, members, filter, plain }.
    defaultGroups: [],
  };
  config.defaultGroups = defaultGroups(text('DEFAULT_GROUPS', ''), config.teamDomains, problems);
  if (config.port === 0 && !(loopback && !secure)) problems.push('PORT=0 picks a free port and is only allowed with PUBLIC_URL=http://127.0.0.1');
  if (problems.length) throw new Error(`Settings need fixing:\n  - ${problems.join('\n  - ')}`);
  return config;
}

const FILTERS = { '': { awaiting: false, answered: false }, waiting: { awaiting: true, answered: false }, responded: { awaiting: false, answered: true } };

/**
 * DEFAULT_GROUPS: a comma-separated list of domains or addresses, each its own group named after it
 * ("@abc.com,@xyz.com"), or a JSON array (desktop/settings.json) mixing those with named groups:
 * { "name": "Payroll", "members": ["@abc.com", "ann@xyz.com"], "filter": "waiting" | "responded" }.
 * `plain`: given as one member, the way versions before 0.12 gave every default group.
 */
function defaultGroups(value, teamDomains, problems) {
  let items;
  if (value.startsWith('[')) {
    try { items = JSON.parse(value); } catch { problems.push('DEFAULT_GROUPS is not valid JSON'); return []; }
    if (!Array.isArray(items)) { problems.push('DEFAULT_GROUPS must be a list'); return []; }
  } else items = value.split(',').map((s) => s.trim()).filter(Boolean);
  const groups = [];
  for (const item of items) {
    const plain = typeof item === 'string';
    const name = String(plain ? normalizeMember(item) ?? item : item?.name ?? '').replace(/\s+/g, ' ').trim();
    const members = [];
    for (const text of plain ? [item] : [].concat(item?.members ?? [])) {
      const member = normalizeMember(String(text));
      if (!member) problems.push(`DEFAULT_GROUPS: "${text}" is not a domain (@abc.com) or an email address`);
      else if (isTeamMember(member, teamDomains)) problems.push(`DEFAULT_GROUPS: ${member} is the team's own domain`);
      else if (!members.includes(member)) members.push(member);
    }
    const filter = FILTERS[plain ? '' : String(item?.filter ?? '').toLowerCase()];
    if (!name || name.length > 40) problems.push(`DEFAULT_GROUPS: every group needs a name of up to 40 characters ("${name}")`);
    else if (!filter) problems.push(`DEFAULT_GROUPS: the filter of "${name}" must be "waiting" or "responded", or left out`);
    else if (!members.length) problems.push(`DEFAULT_GROUPS: "${name}" has no domain or address`);
    else if (!groups.some((g) => g.name.toLowerCase() === name.toLowerCase())) groups.push({ name, members, filter, plain });
  }
  return groups;
}

export const isAllowed = (config, address) =>
  config.allowedUsers.some((rule) => (rule.startsWith('*@') ? address.endsWith(rule.slice(1)) : rule === address));

export const loginFor = (config, address) => (config.loginName === 'local' ? address.split('@')[0] : address);

/** The certificate is issued for the public mail host name, not for 127.0.0.1. */
export const tlsOptions = (config) => (config.tlsName ? { servername: config.tlsName } : {});
