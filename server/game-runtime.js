import { randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { createAuthFileStore, purgeAuthCredentials } from './auth-store.js';
import { createMailSender } from './invite-mail.js';
import { createGameReads } from './game-reads.js';
import { createStandings } from './team-standings.js';
import { chooseModel } from './agent-model.js';

const MINUTE = 60_000;
const LOOKAHEAD = 48 * 60 * MINUTE;

const MAX_CLOCK_SCALE = 100_000;

/** A game clock that starts at the real instant and then runs `scale` times faster. Test servers only. */
export function scaledClock(scale, real = Date.now) {
  if (!Number.isInteger(scale) || scale < 1 || scale > MAX_CLOCK_SCALE) {
    throw new RangeError(`BIT4I_CLOCK_SCALE must be a whole number from 1 to ${MAX_CLOCK_SCALE}`);
  }
  const origin = real();
  return () => origin + (real() - origin) * scale;
}

/** Drive the same clock before a turn, at startup and when no browser is connected. */
export function createGameRuntime(services) {
  const { store, instance, now, advance, mapDate, appendEvent, resolveOffering, resolveRole, handleMcp } = services;
  const { zone, location, theme } = instance;
  const { closeWeek } = createStandings(appendEvent, instance.companyNames);
  const ticks = (from, to) => advance(from, to, theme.schedule, zone, location);
  const nextRitual = at => ticks(at, at + LOOKAHEAD).find(t => t.kind === 'ritual')?.at;
  const settleAndEarn = (draft, at) => services.createPresence(services).settleAndEarn(draft, at);

  function processTick(draft, { at, kind, day, week }) {
    settleAndEarn(draft, at);
    if (kind === 'midnight') {
      if (day === week) closeWeek(draft, mapDate(at - 1, zone).week, at);
      return;
    }
    if (!draft.events.some(e => e.kind === 'ritual' && e.day === day)) {
      const place = resolveRole(services.map, 'shrine', new Set());
      appendEvent(draft, at, [], place, 'ritual', { endsAt: at + theme.schedule.durationMinutes * MINUTE });
    }
    const resolved = new Set(draft.events.filter(e => e.day === day && (e.kind === 'silent' || e.kind === 'round'))
      .map(e => e.data.offeringId));
    draft.pending = draft.pending.filter(o => !resolved.has(o.offeringId));
    for (const offering of draft.pending.filter(o => o.day === day)) {
      resolveOffering(draft, offering, at, Math.random);
    }
  }

  // Clock catch-up and an intent's admission run as one step, so a later tick cannot close a week between them.
  let lane = Promise.resolve();
  const exclusive = step => (lane = lane.then(step, step));

  let nextTick = 0;
  async function catchUp(at) {
    if (at < nextTick) return;
    const { checkpoint, scripts } = store.snapshot();
    if (ticks(checkpoint, at).length || (scripts.length && at > checkpoint)) {
      await store.transact('clock:' + at, { at }, at, draft => {
        if (at <= draft.checkpoint) return null;
        for (const tick of ticks(draft.checkpoint, at)) processTick(draft, tick);
        if (draft.scripts.length) {
          const presence = services.createPresence(services);
          presence.settleAndEarn(draft, at);
          presence.reseat(draft, at);
        }
        draft.checkpoint = at;
        return null;
      });
    }
    nextTick = Math.min(at + MINUTE, ticks(at, at + LOOKAHEAD)[0]?.at ?? Infinity);
  }
  const sync = (at = now()) => exclusive(() => catchUp(at));

  /** The map was edited: the agents whose chairs are gone or taken move now, not at the next minute. */
  const mapChanged = () => exclusive(() => {
    nextTick = 0;
    return catchUp(now());
  });

  async function mcp(req, res) {
    await sync();
    return handleMcp(req, res, {
      ...services, eventsAfter: store.eventsAfter,
      transact: (key, payload, at, change) => exclusive(async () => {
        await catchUp(at);
        return store.transact(key, payload, at, change);
      })
    });
  }

  /** A player's own pick from the app, kept the way the agent's model intent keeps it. */
  const pickModel = (agentId, choice) => exclusive(() => store.transact('model:' + randomUUID(), { agentId, choice }, now(),
    draft => chooseModel(draft, agentId, choice)));

  /** The agent's last connection or its account ended: it leaves the office at once. */
  const depart = agentId => exclusive(async () => {
    if (!store.snapshot().scripts.some(s => s.agentId === agentId)) return;
    const at = now();
    await store.transact('disconnect:' + randomUUID(), { agentId }, at, draft => {
      services.createPresence(services).disconnect(draft, agentId, at);
      return null;
    });
  });

  return { ...createGameReads(services, nextRitual), sync, mapChanged, mcp, depart, chooseModel: pickModel, delay: () => Math.max(1, nextTick - now()) };
}

/**
 * What the game runs on: the instance module's settings, over what the office folder says, over the engine's own.
 * A theme the module gives is used whole; the folder's theme.json fills in the keys of the engine's theme it names.
 */
export function resolveInstance({ office, settings, module, location, defaultTheme }) {
  const { companyNames, allowedDomains, showOwnerFirstName, theme } = settings;
  const fromFolder = Object.fromEntries(Object.entries({ companyNames, allowedDomains, showOwnerFirstName }).filter(([, value]) => value !== undefined));
  const merged = Object.fromEntries(Object.entries(defaultTheme).map(([key, value]) => [key, { ...value, ...theme[key] }]));
  return { zone: office.timeZone, location, allowedDomains: [], ...fromFolder, theme: merged, ...module };
}

/** Sign-ins (clients, refresh tokens as HMACs, browser sessions) kept in the data folder across restarts. */
const AUTH_FILE = 'auth.json';

/**
 * Load the game on an instance configured for it: a settings module (BIT4I_INSTANCE), or a secret alone (BIT4I_SECRET) with
 * everything else from the office folder. Private instance settings stay outside the bundle.
 */
export async function openGame({ directory, getMap, location, notify, onConnectionChange, dist, office, settings: folder, access }) {
  const config = process.env.BIT4I_INSTANCE;
  const modules = ['game-store', 'clock-events', 'map-roles', 'agent-presence', 'mcp-server', 'owner-auth',
    'buzz-ledger', 'shrine', 'cosmetics', 'invite-pages'].map(name => new URL('./' + name + '.js', import.meta.url));
  // The game runs only on an instance configured for it; a configured instance with a missing module fails at start.
  if (!config && !process.env.BIT4I_SECRET) return null;
  const [storage, clock, roles, presence, mcp, auth, ledger, shrine, cosmetics, pages] =
    await Promise.all(modules.map(url => import(url.href)));
  const settings = config ? await import(pathToFileURL(config).href) : { secret: process.env.BIT4I_SECRET };
  const defaultTheme = JSON.parse(await readFile(new URL('../src/data/startup-theme.json', import.meta.url), 'utf8'));
  const instance = resolveInstance({ office, settings: folder, module: settings.instance, location, defaultTheme });
  const authStore = createAuthFileStore(join(directory, AUTH_FILE));
  // BIT4I_PUBLIC_URL turns invites on and replaces the instance file's issuer; the mail link needs only sendLink.
  const publicUrl = process.env.BIT4I_PUBLIC_URL;
  // With no domain allowed, only invited guests keep their credentials, and only when invites are on.
  if (!instance.allowedDomains.length) purgeAuthCredentials(authStore, actor => !!publicUrl && actor.domain === auth.GUEST_DOMAIN);
  const sendAccessMail = createMailSender(process.env), isByAddress = access?.mode === 'domains' || access?.mode === 'open';
  if (isByAddress && !sendAccessMail) {
    console.error(`Access "${access.mode}" needs a mail sender (docs/start.md, "Mail"). Until there is one, ${access.mode === 'open' ? 'anybody can watch, and whoever wants to take part waits' : 'everybody waits'} for you to approve them on the admin page and send them their link.`);
  }
  const owner = instance.allowedDomains.length || publicUrl ? auth.createOwnerAuth({
    instance, issuerUrl: new URL(publicUrl ?? settings.issuerUrl), secret: settings.secret, sendAccessMail,
    // One way in by address: the accounts the admin page lists, stops and removes.
    sendLink: isByAddress ? undefined : settings.sendLink, access: access && { ...access, domains: access.mode === 'domains' ? instance.allowedDomains : [] },
    adminToken: publicUrl ? process.env.BIT4I_ADMIN_TOKEN : undefined, adminLogins: (process.env.BIT4I_ADMIN_LOGINS ?? '').split(','), pageShell: dist && pages.loadShell(dist, 'pages.html'), adminShell: dist && pages.loadShell(dist, 'admin.html'), onConnectionChange: agentId => {
      onConnectionChange?.(agentId);
      if (owner.isConnected(agentId)) return;
      mcp.forgetContact(instance, agentId);
      runtime.depart(agentId).catch(error => console.error('Departure failed', error.name));
    }, store: authStore, trustProxy: process.env.BIT4I_TRUST_PROXY === '1',
    // Read when the admin asks, after the game below is open; one copy of the game for the whole list.
    agentOf: agentId => store.snapshot().agents.find(agent => agent.agentId === agentId),
    // The machine that films the TV mode live for the office screen; without it the screen draws the office itself.
    tvStream: process.env.BIT4I_TV_STREAM_URL ? { url: process.env.BIT4I_TV_STREAM_URL, token: process.env.BIT4I_TV_STREAM_TOKEN ?? '' } : undefined,
    playerPoints: () => { const draft = store.snapshot(); return agentId => ledger.balance(draft, agentId); }
  }) : null;
  const publicOrigin = owner ? new URL(publicUrl ?? settings.issuerUrl).origin : undefined;
  const scale = Number(process.env.BIT4I_CLOCK_SCALE ?? 1);
  const now = scaledClock(scale);
  const store = await storage.openGameStore({ directory, zone: instance.zone, notify });
  const runtime = createGameRuntime({
    instance, store, now, get map() { return getMap(); },
    appendEvent: storage.appendEvent, advance: clock.advance, mapDate: clock.mapDate,
    resolveRole: roles.resolveRole, createPresence: presence.createPresence, handleMcp: mcp.handleMcp,
    earn: ledger.earn, balance: ledger.balance, queueOffering: shrine.queueOffering, odds: shrine.odds,
    resolveOffering: shrine.createResolver(storage.appendEvent), wear: cosmetics.wear, look: cosmetics.look, progress: cosmetics.progress
  });
  await runtime.sync();
  async function tick() {
    try {
      await runtime.sync();
      setTimeout(tick, runtime.delay() / scale).unref();
    } catch (error) {
      console.error('Game clock failed', error.name);
      setTimeout(tick, MINUTE).unref();
    }
  }
  setTimeout(tick, runtime.delay() / scale).unref();
  const { rounds, titles, thoughts, templates, props } = instance.theme;
  return { ...runtime, now, scale, owner, publicOrigin, readPlayer: request => {
      const player = auth.signedInBrowserActor(request, instance);
      if (player && instance.showOwnerFirstName === false) delete player.ownerFirstName;
      return player;
    },
    viewer: { zone: instance.zone, theme: { rounds, titles, thoughts, templates, props } } };
}
