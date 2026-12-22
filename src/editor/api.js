// The server's HTTP interface (server/server.js), as used by the editor.
import { text } from '../ui/strings.js';

/** The editor's author id for map edits. Older histories hold others, and show them as they are. */
export const AUTHOR = 'builder';

export class ApiError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

/** @param {string} [base] origin of the server; the page's own by default */
export function createApi(base = '') {
  let source = null;
  const listeners = new Set();
  async function request(method, path, body, timeoutMs) {
    let res;
    try {
      res = await fetch(base + path, {
        method,
        headers: body ? { 'content-type': 'application/json' } : undefined,
        body: body ? JSON.stringify(body) : undefined,
        cache: 'no-store',
        signal: timeoutMs ? AbortSignal.timeout(timeoutMs) : undefined
      });
    } catch {
      throw new ApiError(0, text('serverUnreachable'));
    }
    if (res.status === 204) return null;
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new ApiError(res.status, data.error ?? `HTTP ${res.status}`);
    return data;
  }

  return {
    /** @param {number} [timeoutMs] give up after this long */
    getMap: (timeoutMs) => request('GET', '/api/map', undefined, timeoutMs),
    getAgents: () => request('GET', '/api/agents', undefined, 10_000),
    getWeather: () => request('GET', '/api/weather', undefined, 10_000),
    postOps: (ops) => request('POST', '/api/map/ops', { author: AUTHOR, ops }),
    getComments: () => request('GET', '/api/comments'),
    addComment: (comment) => request('POST', '/api/comments', comment),
    reply: (id, reply) => request('POST', `/api/comments/${encodeURIComponent(id)}/replies`, reply),
    patchComment: (id, fields) => request('PATCH', `/api/comments/${encodeURIComponent(id)}`, fields),
    deleteComment: (id) => request('DELETE', `/api/comments/${encodeURIComponent(id)}`),

    /** Calls onEvent for each server event ({ type: 'map'|'comments'|'hello', rev?, author }). Reconnects by itself. */
    subscribe(onEvent) {
      // One connection per tab: the server allows few streams per administrator.
      if (!source) {
        source = new EventSource(`${base}/api/events`);
        source.onmessage = (e) => {
          let event;
          try { event = JSON.parse(e.data); } catch { return; /* a malformed event is skipped */ }
          for (const listener of listeners) listener(event);
        };
      }
      listeners.add(onEvent);
      return () => {
        listeners.delete(onEvent);
        if (!listeners.size) { source.close(); source = null; }
      };
    }
  };
}
