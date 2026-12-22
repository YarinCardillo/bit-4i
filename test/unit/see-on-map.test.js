import { test } from 'node:test';
import assert from 'node:assert/strict';
import { connector } from './agent-fixture.js';

test('McpToolAnswers_LinkToTheAgentOnTheConfiguredPublicOrigin', async t => {
  const { login, rpc } = await connector(t);
  const { access_token } = await login();
  const call = async (name, args = {}) => JSON.parse((await rpc(access_token, 'tools/call', { name, arguments: args })).content[0].text);
  const link = 'https://game.test/?follow=me';
  assert.equal((await call('set_intent', { requestId: '1', intent: { kind: 'work' } })).seeOnMap, link);
  assert.equal((await call('get_digest')).seeOnMap, link);
});
