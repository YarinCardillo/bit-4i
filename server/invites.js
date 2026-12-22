import { createHash, randomBytes, randomInt } from 'node:crypto';
import { domainOf, isCompanyDomain, isPlainAddress, mailboxOf } from './mail-domains.js';

const DAY = 86_400_000;
const ID_LENGTH = 12;
export const DEFAULT_INVITE_DAYS = 7;
export const MAX_INVITE_DAYS = 90;
const hashOf = token => createHash('sha256').update(token).digest('base64url');
// No 0 O 1 I L: a code read off a screen across a room is typed with a remote.
const CODE_ALPHABET = '23456789ABCDEFGHJKMNPQRSTUVWXYZ';
const CODE_LENGTH = 8;
/** A new code as shown, XXXX-XXXX; randomInt draws without modulo bias. */
const newCode = () => {
  const chars = Array.from({ length: CODE_LENGTH }, () => CODE_ALPHABET[randomInt(CODE_ALPHABET.length)]).join('');
  return `${chars.slice(0, 4)}-${chars.slice(4)}`;
};
/** What a person typed, as it is hashed: upper case, no dash or spaces. */
const codeKey = typed => String(typed).toUpperCase().replace(/[^A-Z0-9]/g, '');

/**
 * Invites and the accounts they create. An invite token is 256 random bits and only its SHA-256
 * is kept, so a leaked auth.json cannot be redeemed. An invite is open until it is used, revoked or expired.
 * Sign-in invites (signIn: true) are deleted once used or expired; using one deletes the account's others.
 * A TV invite also has a short code: its hash is saved (codeHash), the code itself is held in memory like a token.
 * The tokens of admin links are also held in memory, never saved, so the admin page can copy an open link again.
 * shortcut: after a restart an open link can no longer be copied; store it sealed with the instance secret if that hurts.
 * shortcut: spent and expired admin invites are never pruned, fine for a few hundred; prune when the list gets long.
 * isListed(email), when the office lets people in by address (access "domains" or "open"), says who comes in without the
 * admin; it replaces the rule of the approved companies. What it let in but is not an account yet follows it: a link
 * already sent stops working when the admin stops new sign-ups or the office is closed again.
 * An address typed on an invite, or on a request whose link was copied by hand, is not proved (emailUnproved): no sign-in link
 * goes there until its owner says, from a link mailed to it (an invite with proves: the address), that the account is theirs.
 * Accounts from before that have no mark and count as proved.
 */
export function createInviteBook(now, isListed = /** @type {((email: string) => boolean) | undefined} */ (undefined)) {
  let isStopped = false;
  const admits = email => !isStopped && !!isListed?.(email) && isPlainAddress(email);
  const isSame = (address, email) => !!address && mailboxOf(address) === mailboxOf(email);
  const invites = new Map(), accounts = new Map(), requests = new Map(), tokens = new Map(), codes = new Map();
  // The address as written first: two accounts from before mailboxes were compared both go on.
  function accountByEmail(email) {
    const active = [...accounts.values()].filter(account => !account.revoked);
    return active.find(account => account.email === email) ?? active.find(account => isSame(account.email, email));
  }
  const requestsOf = email => [...requests.values()].filter(request => isSame(request.email, email));
  // A renewal link follows its account: once the account is revoked the link is revoked too. A confirm link also ends with its question.
  function isRenewable({ renews, proves }) {
    if (!renews) return true;
    const account = accounts.get(renews);
    return !!account && !account.revoked && (!proves || account.email === proves && !!account.emailUnproved);
  }
  const stateOf = invite => invite.revoked ? 'revoked' : invite.usedAt ? 'used' : !isRenewable(invite) ? 'revoked' : invite.expiresAt <= now() ? 'expired' : 'open';
  const byId = id => [...invites.values()].find(invite => invite.id === id);
  function writeEmail(account, email, isUnproved) {
    delete account.email;
    delete account.emailUnproved;
    if (email) account.email = email;
    if (isUnproved) account.emailUnproved = true;
  }
  /** An address signs in to one account: giving it to this one takes it from the others. Returns the undo. */
  function setEmail(account, email, isUnproved = false) {
    const changed = [...accounts.values()].filter(other => other === account || isSame(other.email, email)).map(other => [other, other.email, other.emailUnproved]);
    const { pastEmails, pastUnproved, emailUnproved: wasUnproved } = account, replaced = account.email;
    for (const [other] of changed) writeEmail(other);
    writeEmail(account, email, isUnproved);
    if (replaced && replaced !== email) {
      account.pastEmails = [...pastEmails ?? [], replaced];
      if (wasUnproved) account.pastUnproved = [...pastUnproved ?? [], replaced];
    }
    return () => {
      for (const [other, previous, wasUnproved] of changed) writeEmail(other, previous, wasUnproved);
      if (pastEmails) account.pastEmails = pastEmails; else delete account.pastEmails;
      if (pastUnproved) account.pastUnproved = pastUnproved; else delete account.pastUnproved;
    };
  }
  /** The admin sent this person away: their account, under this address or a later one, or the invite they never opened. */
  const isRevoked = email => !accountByEmail(email)
    && ([...accounts.values()].some(account => account.revoked && [account.email, ...account.pastEmails ?? []].some(address => isSame(address, email)))
      || [...invites.values()].some(invite => invite.revoked && isSame(invite.email, email)));
  /** A removed account had this address and nobody had proved it: it may be somebody else's, so its owner may ask the admin again. */
  const isRemovedUnproved = email => isRevoked(email) && [...accounts.values()].some(account => account.revoked
    && (account.emailUnproved && isSame(account.email, email) || account.pastUnproved?.some(address => isSame(address, email))));
  /**
   * Whether an address may have a link without asking the admin again: it was let in before, or the admin approved somebody of the same company.
   * Only the admin's own approvals open a company, so revoking those people closes it.
   */
  function isWelcome(email) {
    const own = requestsOf(email).map(request => request.status);
    if (own.includes('rejected') || isRevoked(email)) return false;
    if (own.includes('approved')) return true;
    if (isListed) return admits(email);
    const domain = domainOf(email);
    return own.includes('welcome') || isPlainAddress(email) && isCompanyDomain(domain)
      && [...requests.values()].some(request => request.status === 'approved' && domainOf(request.email) === domain && !isRevoked(request.email));
  }
  /** Returns the token, shown once, and the invite's id. */
  function create(days = DEFAULT_INVITE_DAYS, renews, tv, email) {
    const token = randomBytes(32).toString('base64url'), hash = hashOf(token);
    const at = now();
    invites.set(hash, { id: hash.slice(0, ID_LENGTH), hash, createdAt: at, expiresAt: at + days * DAY, ...(renews && { renews }), ...(tv && { tv: true }), ...(email && { email }) });
    tokens.set(hash, token);
    const made = { token, id: hash.slice(0, ID_LENGTH) };
    if (tv) {
      const code = newCode();
      invites.get(hash).codeHash = hashOf(codeKey(code));
      codes.set(hash, code);
      made.code = code;
    }
    return made;
  }
  // Newest first; the id settles invites made in the same millisecond.
  const newestFirst = (a, b) => b.createdAt - a.createdAt || (a.id < b.id ? 1 : a.id > b.id ? -1 : 0);
  const listed = () => [...invites.values()].filter(invite => !invite.signIn).sort(newestFirst);
  const view = invite => ({ ...invite, state: stateOf(invite), usedBy: accounts.get(invite.accountId)?.name,
    forName: accounts.get(invite.renews)?.name, token: stateOf(invite) === 'open' ? tokens.get(invite.hash) : undefined, code: stateOf(invite) === 'open' ? codes.get(invite.hash) : undefined });
  return {
    create,
    /** proves is the address a confirm link asks about: it signs nobody in. */
    createSignIn(days, accountId, proves) {
      for (const [hash, invite] of invites) if (invite.signIn && invite.expiresAt <= now()) invites.delete(hash);
      const made = create(days, accountId);
      Object.assign(invites.get(hashOf(made.token)), { signIn: true, ...(proves && { proves }) });
      return made;
    },
    isWelcome,
    /** An invite for a welcome address; it takes the place of the ones it never opened. */
    createWelcome(email, lang) {
      const undone = [...invites].filter(([, invite]) => isSame(invite.email, email) && stateOf(invite) === 'open');
      for (const [hash] of undone) invites.delete(hash);
      const [request] = requestsOf(email), before = request?.status;
      const requestId = request?.id ?? this.addRequest(email, lang);
      if (before !== 'approved') requests.get(requestId).status = isListed ? 'listed' : 'welcome';
      const made = create(DEFAULT_INVITE_DAYS, undefined, false, email);
      if (isListed && before !== 'approved') invites.get(hashOf(made.token)).listed = true;
      tokens.delete(hashOf(made.token)); // sent by mail: the recipient's alone
      return { ...made, undo() {
        invites.delete(hashOf(made.token));
        for (const [hash, invite] of undone) invites.set(hash, invite);
        if (before) request.status = before; else requests.delete(requestId);
      } };
    },
    setEmail,
    /** The owner of an unproved address says the account is not theirs: it stays without one. Returns the undo. */
    releaseEmail(account) {
      const { email } = account;
      writeEmail(account);
      return () => writeEmail(account, email, true);
    },
    /** An invite for an approved request: until its link is known to have gone by mail, the admin may have copied it. */
    createApproved(email) {
      const made = create(DEFAULT_INVITE_DAYS, undefined, false, email);
      invites.get(hashOf(made.token)).byHand = true;
      return made;
    },
    /** A link sent by mail is the recipient's alone: the admin page cannot copy it, and it proves the address. */
    markMailed(id) {
      const invite = byId(id);
      if (!invite) return;
      tokens.delete(invite.hash);
      delete invite.byHand;
    },
    accountByEmail,
    open(token) {
      const invite = invites.get(hashOf(token));
      if (invite?.listed && !(admits(invite.email) && isWelcome(invite.email))) return;
      if (invite && stateOf(invite) === 'open') return invite;
      if (invite?.signIn && invite.expiresAt <= now()) invites.delete(invite.hash);
    },
    /** The open TV invite a typed code belongs to, whatever case, dash or spaces. */
    openByCode(typed) {
      const codeHash = hashOf(codeKey(typed));
      return [...invites.values()].find(invite => invite.codeHash === codeHash && invite.tv && stateOf(invite) === 'open');
    },
    /** True for an account a TV invite made: the office screen. */
    isTvAccount: accountId => [...invites.values()].some(invite => invite.tv && invite.accountId === accountId),
    /** email is the address typed on the invite page, for an invite that does not carry one. */
    spend(invite, account, email = invite.email) {
      invite.usedAt = now();
      invite.accountId = account.agentId;
      accounts.set(account.agentId, account);
      const isUnproved = !!invite.byHand || !invite.email, holder = email && accountByEmail(email);
      // An address nobody proved is never taken from an account that has it for sure.
      if (email && (!isUnproved || !holder || holder.emailUnproved)) setEmail(account, email, isUnproved);
      if (invite.signIn) for (const [hash, other] of invites) if (other.signIn && other.renews === invite.renews) invites.delete(hash);
    },
    discard(id) {
      const invite = byId(id);
      if (invite) invites.delete(invite.hash);
    },
    unrevoke(id) {
      const invite = byId(id);
      if (invite) delete invite.revoked;
    },
    unspend(invite) {
      if (!invite.renews) accounts.delete(invite.accountId);
      delete invite.usedAt;
      delete invite.accountId;
      invites.set(invite.hash, invite);
    },
    revokeInvite(id) {
      const invite = byId(id);
      if (!invite || stateOf(invite) !== 'open') return false;
      invite.revoked = true;
      return true;
    },
    /** Whoever is refused or sent away cannot use a link made before. Returns the undo. */
    revokeInvitesTo(emails) {
      const revoked = [...invites.values()].filter(invite => emails.some(email => isSame(invite.email, email)) && stateOf(invite) === 'open');
      for (const invite of revoked) invite.revoked = true;
      return () => { for (const invite of revoked) delete invite.revoked; };
    },
    isStopped: () => isStopped,
    /** Stop or allow the sign-ups that need no admin. */
    setStopped(value) { isStopped = value; },
    /** Store an access request (status pending); false when the address already has one that still counts. */
    addRequest(email, lang) {
      const known = requestsOf(email);
      const isOver = ({ status }) => status === 'listed' || (status === 'approved' || status === 'welcome') && isRemovedUnproved(email);
      if (!known.every(isOver)) return false;
      for (const { id } of known) requests.delete(id);
      const id = randomBytes(ID_LENGTH / 2).toString('hex');
      requests.set(id, { id, email, lang, createdAt: now(), status: 'pending' });
      return id;
    },
    removeRequest: id => requests.delete(id),
    request: id => requests.get(id),
    // Someone who already has an account is not waiting for one.
    listRequests: () => [...requests.values()].filter(request => request.status === 'pending' && !accountByEmail(request.email)),
    account: agentId => accounts.get(agentId),
    openInvites: () => listed().filter(invite => stateOf(invite) === 'open').map(view),
    /** One page of the invites that are no longer open. before and cursor are "createdAt.id" of the last one seen. */
    pastInvites({ before, limit }) {
      const past = listed().filter(invite => stateOf(invite) !== 'open');
      const [at, id] = before?.split('.') ?? [];
      const rest = before ? past.filter(invite => newestFirst({ createdAt: Number(at), id }, invite) < 0) : past;
      const page = rest.slice(0, limit), last = page.at(-1);
      return { invites: page.map(view), total: past.length, cursor: rest.length > limit ? `${last.createdAt}.${last.id}` : null };
    },
    listAccounts: () => [...accounts.values()].reverse(),
    snapshot: () => ({ invites: [...invites.values()], accounts: [...accounts.values()], requests: [...requests.values()], ...(isStopped && { signUpsStopped: true }) }),
    restore(saved) {
      for (const invite of saved.invites ?? []) invites.set(invite.hash, invite);
      for (const account of saved.accounts ?? []) accounts.set(account.agentId, account);
      for (const request of saved.requests ?? []) requests.set(request.id, request);
      isStopped = !!saved.signUpsStopped;
    }
  };
}

/** At most max events per key within windowMs. */
export function createLimiter({ max, windowMs, now }) {
  const hits = new Map();
  const recent = key => {
    const list = (hits.get(key) ?? []).filter(at => at > now() - windowMs);
    if (list.length) hits.set(key, list); else hits.delete(key);
    return list;
  };
  return {
    isBlocked: key => recent(key).length >= max,
    record(key) {
      // shortcut: a flood of distinct keys resets the table, which only helps an attacker who can forge addresses; use a bounded cache then.
      if (hits.size > 10_000) hits.clear();
      hits.set(key, [...recent(key), now()]);
    }
  };
}
