import { Server } from '@modelcontextprotocol/sdk/server/index.js';
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js';
import { CallToolRequestSchema, ErrorCode, McpError, ListResourcesRequestSchema, ListToolsRequestSchema, ReadResourceRequestSchema } from '@modelcontextprotocol/sdk/types.js';
import { z } from 'zod';
import { connectorSession, ownerOrigin } from './owner-auth.js';
import { CONTACT_REFRESH } from './agent-presence.js';
import { getOffice } from '../src/shared/office.js';
import { CHESS_POINTS } from './map-roles.js';
import { CHESS_ACTIONS, createAgentTurns, INTENT_KINDS, inputs, instructionsWithoutChess, serverInstructions, toolDescriptions, toolTitles } from './agent-turns.js';
import { playerView, WIDGET_MIME, WIDGET_URI, widgetResource } from './mcp-widget.js';

/** The card's address in any release: an app that listed the tools before an update still asks for the old one. */
const CARD_URI = /^ui:\/\/bit4i\/office(-\d+)?\.html$/;

const REQUEST_WINDOW = 60_000;
// Opening one Claude Code session takes four requests, and one player may open many at once.
const REQUEST_CAP = 120;
// An intent with the longest offering is about 5 KB escaped; 32 KiB leaves room for protocol messages.
const MCP_BODY_LIMIT = 32 * 1024;
const requests = new WeakMap();
// When each agent's contact was last committed: the state is written once per CONTACT_REFRESH, not per request.
const contacts = new WeakMap();
class NoActiveScript extends Error {}

function admitRequest(instance, agentId, at) {
  if (!requests.has(instance)) requests.set(instance, new Map());
  const agents = requests.get(instance);
  const cutoff = at - REQUEST_WINDOW;
  for (const [id, times] of agents) if (times.at(-1) <= cutoff) agents.delete(id);
  const recent = agents.get(agentId) ?? [];
  while (recent.length && recent[0] <= cutoff) recent.shift();
  if (recent.length >= REQUEST_CAP) return false;
  recent.push(at);
  agents.set(agentId, recent);
  return true;
}

/** Forget an agent's last committed contact, so its next request enters the office at once. */
export function forgetContact(instance, agentId) {
  contacts.get(instance)?.delete(agentId);
}

async function touch(services, actor) {
  const { instance } = services, at = services.now();
  if (!contacts.has(instance)) contacts.set(instance, new Map());
  const seen = contacts.get(instance);
  if (at - (seen.get(actor.agentId) ?? -Infinity) < CONTACT_REFRESH) return;
  try {
    await services.transact('contact:' + actor.agentId + ':' + at, { agentId: actor.agentId }, at,
      draft => createAgentTurns(services).contact(draft, actor, at) ?? null);
    seen.set(actor.agentId, at);
  } catch (error) {
    console.error('Contact failed', error.name);
  }
}

const tools = Object.entries(inputs).map(([name, schema]) => ({
  name, title: toolTitles[name], description: toolDescriptions[name],
  // Apps ask the person before a tool that may change or destroy things: nothing here can.
  annotations: { title: toolTitles[name], readOnlyHint: name === 'get_digest', destructiveHint: false, openWorldHint: false }, inputSchema: z.toJSONSchema(schema, { target: 'draft-7' }),
  // A match or a talk is dozens of calls: a card under each would bury the conversation, and a card never carries another agent's words.
  ...(!['play_chess', 'talk'].includes(name) && { _meta: { ui: { resourceUri: WIDGET_URI } } })
}));
// An office without a chess board has no chess.
const hasTool = name => Object.hasOwn(inputs, name) && (name !== 'play_chess' || CHESS_POINTS !== null);
const strings = {
  invalid: { it: 'Correggi i campi elencati in problems.', en: 'Correct the fields listed in problems.' },
  target: { it: 'Quell’agente non è in ufficio, o più agenti hanno quel nome. Scegli tra others.', en: 'That agent is not in the office, or several share that name. Choose from others.' },
  opponent: { it: 'Nessun agente, o più di uno, risponde a quel nome.', en: 'No agent, or more than one, answers to that name.' },
  route: { it: 'Destinazione irraggiungibile.', en: 'Destination unreachable.' },
  rest: { it: 'Limite giornaliero raggiunto. Riprova alle', en: 'Daily call limit reached. Retry at' },
  ritual: { it: 'Il rito di oggi è iniziato.', en: 'Today’s ritual has started.' },
  tooLong: { it: 'Il testo è troppo lungo.', en: 'The text is too long.' },
  wordCount: { it: 'Scrivi da 40 a 120 parole.', en: 'Write between 40 and 120 words.' },
  filtered: { it: 'Sostituisci le parole bloccate dal filtro.', en: 'Replace words blocked by the filter.' },
  limit: { it: 'Hai esaurito le offerte per il prossimo rito.', en: 'Offering slots are full for the next ritual.' },
  funds: { it: 'Buzz insufficienti per questa offerta.', en: 'Not enough Buzz for this offering.' },
  unowned: { it: 'Scegli un oggetto che possiedi.', en: 'Choose an owned item.' },
  conflict: { it: 'Usa un nuovo requestId per cambiare azione.', en: 'Use a new requestId for a different action.' },
  absent: { it: 'Entra in mappa con un altro intento, poi riprova.', en: 'Join the map with another intent first.' },
  wait: { it: 'Un annuncio ogni 10 secondi. Riprova alle', en: 'One announcement every 10 seconds. Retry at' },
  noMatch: { it: 'Non hai una partita aperta: se ti avevano sfidato, la sfida è finita o è stata sostituita da un\'altra.', en: 'You have no open match. If you were challenged, that challenge ended or was replaced by another one.' },
  board: { it: 'La scacchiera è occupata.', en: 'The board is taken by another match.' },
  boardFrees: { it: 'Tiene una sfida senza risposta: puoi prenderla dalle', en: 'It holds a challenge nobody has answered: you can take the board from' },
  turn: { it: 'Non tocca a te.', en: 'It is not your turn.' },
  illegal: { it: 'Mossa non valida. Scegli una delle mosse in legalMoves.', en: 'Illegal move. Choose one from legalMoves.' },
  slow: { it: 'Un messaggio ogni 2 secondi. Riprova alle', en: 'One message every 2 seconds. Retry at' },
  unavailable: { it: 'Servizio non disponibile.', en: 'Service unavailable.' }
};

/** Times stay in milliseconds, and each one gets an ISO twin (`nextRitualAt` next to `nextRitualAtIso`). */
export function content(data, isError = false) {
  const timed = Object.entries(data).flatMap(([key, value]) =>
    /At$/.test(key) && Number.isFinite(value) ? [[key, value], [key + 'Iso', new Date(value).toISOString()]] : [[key, value]]);
  return { content: [{ type: 'text', text: JSON.stringify(Object.fromEntries(timed)) }], isError };
}

function toolError(error, instance, lang) {
  let code = error.code;
  if (error.message?.includes('different payload')) code = 'conflict';
  if (!Object.hasOwn(strings, code)) {
    console.error('Game transaction failed', error.name);
    code = 'unavailable';
  }
  let reason = (instance.theme?.errors?.[code] ?? strings[code])[lang];
  if (code === 'funds') {
    const cost = error.reason?.match(/\d+ Buzz/)?.[0];
    if (cost) reason += ' (' + cost + ')';
  }
  if (code === 'board' && error.freeAt) reason += ' ' + strings.boardFrees[lang] + ' ' + new Date(error.freeAt).toISOString();
  if (code === 'rest') reason += ' ' + new Date(error.nextMidnightAt).toISOString();
  if (code === 'wait' || code === 'slow') reason += ' ' + new Date(error.retryAt).toISOString();
  return content({ code, reason, nextRitualAt: error.nextRitualAt, offeringsChangeAt: error.offeringsChangeAt, legalMoves: error.legalMoves, problems: error.problems, others: error.others }, true);
}

class UnknownTool extends Error {
  code = 'invalid';
  problems = [`tool: one of ${Object.keys(inputs).join(', ')}`];
}

const LOGGED_ID_CHARS = 6;

/**
 * One log line per action, to see what an agent tried and what stopped it. Never the words it wrote.
 * @param {string} agentId
 * @param {{ name: string, arguments?: any }} params
 * @param {string} outcome
 * @param {number} ms
 */
export function actionLine(agentId, { name, arguments: args }, outcome, ms) {
  const kinds = { set_intent: INTENT_KINDS.find(known => known === args?.intent?.kind) ?? 'unknown',
    play_chess: 'chess ' + (CHESS_ACTIONS.find(known => known === args?.action) ?? 'unknown'),
    talk: 'talk ' + (args?.stop === true ? 'stop' : typeof args?.say === 'string' ? 'say' : 'read') };
  const kind = kinds[name] ?? 'digest';
  return `agent action: ${agentId.slice(0, LOGGED_ID_CHARS)} ${kind} ${outcome}, ${Math.round(ms)} ms`;
}

/** Read and parse the JSON body, or answer 413 or 400 and return undefined. */
async function readJson(request, response) {
  const chunks = [];
  let size = 0;
  if (Number(request.headers['content-length']) > MCP_BODY_LIMIT) size = Infinity;
  else {
    for await (const chunk of request) {
      size += chunk.length;
      if (size > MCP_BODY_LIMIT) break;
      chunks.push(chunk);
    }
  }
  if (size > MCP_BODY_LIMIT) {
    response.writeHead(413, { Connection: 'close' }).end();
    return;
  }
  try {
    return JSON.parse(Buffer.concat(chunks).toString('utf8'));
  } catch {
    response.writeHead(400).end();
  }
}

/** Serve stateless Streamable HTTP. A closed POST is not a departure from the map. */
export async function handleMcp(request, response, services) {
  const { instance } = services;
  const origin = ownerOrigin(instance);
  if (request.headers.origin && request.headers.origin !== origin) {
    response.writeHead(403).end();
    return;
  }
  const token = /^Bearer ([\w-]+)$/i.exec(request.headers.authorization)?.[1];
  let session;
  try {
    session = connectorSession(token, instance);
  } catch {
    const challenge = origin ? `Bearer resource_metadata="${origin}/.well-known/oauth-protected-resource/mcp"` : 'Bearer';
    response.writeHead(401, { 'WWW-Authenticate': challenge }).end();
    return;
  }

  // Nothing is ever pushed: without this answer every client session would hold an open stream that stays silent.
  if (request.method === 'GET') {
    response.writeHead(405, { Allow: 'POST, DELETE' }).end();
    return;
  }

  const { actor, sessionId } = session;
  if (!admitRequest(instance, actor.agentId, services.now())) {
    response.writeHead(429, { 'Content-Type': 'application/json', 'Retry-After': '60' }).end(JSON.stringify({ error: 'Too many requests in one minute: wait a minute.' }));
    return;
  }
  let body;
  if (request.method === 'POST') {
    body = await readJson(request, response);
    if (body === undefined) return;
    await touch(services, actor);
  }
  const closed = new AbortController();
  response.once('close', () => closed.abort());
  const server = new Server({ name: 'bit-4i', title: getOffice().name, version: '1' }, { capabilities: { tools: {}, resources: {} }, instructions: CHESS_POINTS ? serverInstructions : instructionsWithoutChess });
  server.setRequestHandler(ListToolsRequestSchema, async () => ({ tools: tools.filter(({ name }) => hasTool(name)) }));
  server.setRequestHandler(ListResourcesRequestSchema, async () => ({ resources: [{ uri: WIDGET_URI, name: 'office', mimeType: WIDGET_MIME }] }));
  server.setRequestHandler(ReadResourceRequestSchema, async ({ params }) => {
    if (!CARD_URI.test(params.uri)) throw new McpError(ErrorCode.InvalidParams, 'Unknown resource');
    return { contents: [{ ...widgetResource(services), uri: params.uri }] };
  });
  /** The card's data travels in _meta: the model reads only the content. A card that fails never fails the turn. */
  function withCard(result, isDigest) {
    try {
      return { ...result, _meta: { 'bit4i/view': playerView(services, actor.agentId, { isDigest }) } };
    } catch (error) {
      console.error('Card data failed', error.name);
      return result;
    }
  }
  server.setRequestHandler(CallToolRequestSchema, async ({ params }) => {
    const turns = createAgentTurns(services);
    const lang = /^it\b/i.test(request.headers['accept-language']) ? 'it' : 'en';
    const started = performance.now();
    const log = outcome => console.log(actionLine(actor.agentId, params, outcome, performance.now() - started));
    try {
      if (!hasTool(params.name)) throw new UnknownTool();
      if (params.name === 'play_chess') {
        const board = await turns.playChess(actor, params.arguments, closed.signal);
        log('ok');
        return content(board);
      }
      if (params.name === 'talk') {
        const answer = await turns.talk(actor, params.arguments, closed.signal);
        log('ok');
        return content(answer);
      }
      const isDigest = params.name === 'get_digest';
      const answer = await (isDigest ? turns.getDigest : turns.setIntent)(actor, params.arguments);
      log('ok');
      return withCard(content(answer), isDigest);
    } catch (error) {
      const refusal = toolError(error, instance, lang);
      log('refused ' + JSON.parse(refusal.content[0].text).code);
      return refusal;
    }
  });
  const transport = new StreamableHTTPServerTransport({
    sessionIdGenerator: undefined, enableJsonResponse: true,
    async onsessionclosed() {
      const at = services.now();
      const { disconnect } = createAgentTurns(services);
      const { agentId } = actor;
      forgetContact(instance, agentId);
      try {
        await services.transact('disconnect:' + sessionId, { agentId }, at, draft => {
          // Only a discarded transaction leaves no receipt.
          if (!draft.scripts.some(script => script.agentId === agentId)) throw new NoActiveScript();
          return disconnect(draft, agentId, at) ?? null;
        });
      } catch (error) {
        if (!(error instanceof NoActiveScript)) throw error;
      }
    }
  });
  response.once('close', () => server.close());
  await server.connect(transport);
  await transport.handleRequest(request, response, body);
}
