// The page "Entra con il tuo agente / Join with your agent": how an invited colleague connects their own AI app.
// The guide itself is a client page of the bundle (src/join); the server sends its shell and, as data, what only it
// knows: the MCP address (so no host name lives in the code) and the offering costs.
// The page is public: no ritual time and no time zone, which would tell where the office is.
import { sendPage } from './invite-pages.js';
import { odds } from './shrine.js';

/**
 * Serve the join page. `shell` is the built join.html. `you` is set for a signed-in player: their connected agent or null.
 */
export function sendJoinPage(req, res, shell, you = undefined) {
  // The configured public URL wins; the request's headers are only a fallback (the forwarded scheme only behind a
  // trusted proxy).
  const isTrusted = process.env.BIT4I_TRUST_PROXY === '1';
  const proto = isTrusted && req.headers['x-forwarded-proto']?.split(',')[0].trim() === 'https' ? 'https' : 'http';
  const origin = process.env.BIT4I_PUBLIC_URL?.replace(/\/+$/, '') ?? `${proto}://${req.headers.host ?? 'localhost'}`;
  const { cost, minWords, maxWords } = odds();
  sendPage(res, shell, { mcpUrl: `${origin}/mcp`, offering: { cost, minWords, maxWords }, ...(you && { you }) }, { status: 200, canFetch: true });
}
