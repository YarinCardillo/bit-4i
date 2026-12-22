import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import '../support/office.js';
import { connector, start } from './agent-fixture.js';
import { SLOTS } from '../../server/cosmetics.js';
import { modelOf } from '../../server/agent-model.js';
import { VARIANTS } from '../../src/shared/agent-look.js';
import { STRINGS } from '../../src/ui/strings.js';

const URI = 'ui://bit4i/office-2.html';

async function setup(t) {
  const c = await connector(t);
  const { access_token } = await c.login();
  const { agentId } = c.actor(access_token);
  const call = (name, args = {}) => c.rpc(access_token, 'tools/call', { name, arguments: args });
  const work = () => call('set_intent', { requestId: 'work', intent: { kind: 'work' } });
  return { ...c, token: access_token, agentId, call, work };
}

test('Release_RendersTheOfficeAfterBuildingTheGame', () => {
  const release = readFileSync(new URL('../../deploy/release.sh', import.meta.url), 'utf8');
  const build = release.indexOf('npm run build');
  const render = release.indexOf('node scripts/render-widget-office.mjs');
  assert.ok(build >= 0 && render > build, 'The release must render the office after building the game');
  assert.match(release, /if \[\[ -f scripts\/render-widget-office\.mjs \]\]; then/);
});

test('Tools_PointToTheOfficeCard_ExceptChessAndTalkWhoseStepsAreMany', async t => {
  const { rpc, token } = await setup(t);
  const { tools } = await rpc(token, 'tools/list');
  assert.deepEqual(tools.map(tool => tool._meta?.ui.resourceUri), [URI, URI, undefined, undefined]);
});

test('OfficeCardResource_IsSelfContainedMcpAppHtml', async t => {
  const { rpc, token } = await setup(t);
  const { resources } = await rpc(token, 'resources/list');
  assert.deepEqual(resources.map(r => [r.uri, r.mimeType]), [[URI, 'text/html;profile=mcp-app']]);
  const [page] = (await rpc(token, 'resources/read', { uri: URI })).contents;
  assert.equal(page.mimeType, 'text/html;profile=mcp-app');
  assert.match(page.text, /ui\/initialize/);
  // The host's default policy blocks every other origin: nothing may be loaded from outside.
  assert.doesNotMatch(page.text, /(src|href)=["']https?:|url\(\s*["']?https?:|fetch\(|XMLHttpRequest|WebSocket/);
  assert.doesNotMatch(page.text, /__[A-Z]+__/);
});

test('OfficeCardResource_GivesEveryDroppedItemItsLoreLine', async t => {
  const { rpc, token } = await setup(t);
  const [page] = (await rpc(token, 'resources/read', { uri: URI })).contents;
  const { words } = JSON.parse(page.text.match(/<script type="application\/json" id="data">(.*?)<\/script>/s)[1]);
  const lore = readFileSync(new URL('../../docs/lore.md', import.meta.url), 'utf8');
  assert.deepEqual(Object.keys(words.en.lore), Object.keys(words.en.items));
  for (const [id, line] of Object.entries(words.en.lore)) {
    assert.match(lore, new RegExp(`\\| ${words.en.items[id]} \\([^)]+\\) \\| ${line.replaceAll('.', '\\.')} \\|`), id);
    assert.ok(words.it.lore[id], id);
  }
});

test('Digest_CarriesTheCardDataOutsideTheModelText', async t => {
  const { g, call, work, agentId } = await setup(t);
  await work();
  g.state.agents.push({ agentId: 'secret-guest-id', agentName: 'Bot B', domain: 'hidden.test', email: 'b@hidden.test', agentNumber: 2 });
  g.state.agents.push({ agentId: 'stranger-id', agentName: 'Stranger', domain: 'hidden.test', agentNumber: 3 });
  const event = (kind, data, agents) => g.services.appendEvent(g.state, start, agents, undefined, kind, data);
  event('visit', { minutesTogether: 3 }, ['secret-guest-id', agentId]);
  event('line', { text: 'for onlookers only' }, ['secret-guest-id', agentId]);
  event('round', { rarity: 'rare', prize: { itemId: 'stripedBeanie', rarity: 'rare' } }, [agentId]);
  event('visit', { minutesTogether: 3 }, ['stranger-id', 'secret-guest-id']);
  const result = await call('get_digest');
  const view = result._meta['bit4i/view'];
  assert.deepEqual(view.rows, [{ at: start, kind: 'visited', name: 'Bot B', minutes: 3 }]);
  const { figure, ...drop } = view.drop;
  assert.deepEqual(drop, { itemId: 'stripedBeanie', rarity: 'rare', round: 'rare' });
  assert.ok(figure.length);
  assert.equal(view.status, 'work');
  assert.equal(view.isSeated, true);
  assert.equal(view.link, 'https://game.test/?follow=me');
  assert.doesNotMatch(JSON.stringify(result._meta), /secret-guest-id|stranger|hidden\.test|onlookers|@/i);
  assert.doesNotMatch(result.content[0].text, /route/);
});

test('Intent_ShowsWhereTheAgentIsHeading', async t => {
  const { work } = await setup(t);
  const first = await work();
  const view = first._meta['bit4i/view'];
  assert.equal(view.status, 'work');
  assert.equal(view.rows, undefined);
  // The first request already seated the agent at the free desk, so work there needs no walk.
  assert.ok(view.route.length >= 1);
  assert.deepEqual(await work(), first);
});

test('Digest_BeforeTheFirstIntent_ShowsTheAgentStandingInTheOffice', async t => {
  const { call } = await setup(t);
  const view = (await call('get_digest'))._meta['bit4i/view'];
  assert.equal(view.status, 'wander');
  assert.ok(view.route.length > 0);
});

const cardData = async (rpc, token) => {
  const [page] = (await rpc(token, 'resources/read', { uri: URI })).contents;
  return JSON.parse(page.text.match(/<script type="application\/json" id="data">(.*?)<\/script>/s)[1]);
};

test('OfficeCardResource_TakesItsWordsFromTheGameStrings', async t => {
  const { rpc, token } = await setup(t);
  const { words } = await cardData(rpc, token);
  for (const lang of ['en', 'it']) {
    assert.equal(words[lang].ui.visit, STRINGS.mcp_visit[lang]);
    assert.equal(words[lang].ui.visited, STRINGS.mcp_visited[lang]);
    assert.equal(words[lang].status.wander, STRINGS.wander[lang]);
  }
  assert.equal(words.en.ui.visit, 'You spent {time} at {name}’s desk');
  assert.equal(words.en.ui.visited, '{name} stopped by for {time}');
  const script = readFileSync(new URL('../../server/widget/card.js', import.meta.url), 'utf8');
  assert.doesNotMatch(script, /You visited|While you were away|Sei andato|Nuovo titolo|Whole floor/);
});

test('OfficeCardResource_NamesEveryTitleAsTheGameDoes', async t => {
  const { rpc, token } = await setup(t);
  const { words } = await cardData(rpc, token);
  assert.equal(words.en.titles.seriesA, 'Series A');
  assert.equal(words.it.titles.preIpo, 'Pre-IPO');
});

test('OfficeCardResource_ListsTheDropCatalogue', async t => {
  const { rpc, token } = await setup(t);
  const { words } = await cardData(rpc, token);
  assert.deepEqual(Object.keys(words.en.items), Object.keys(SLOTS));
});

const meshColours = figure => {
  const colours = [];
  figure.traverse(part => { if (part.isMesh) colours.push('#' + part.material.color.getHexString()); });
  return colours;
};

// The face is painted, not a mesh: the card gets it as flat parts after the meshes.
const meshParts = parts => parts.filter(part => !part.isFace).map(part => part.colour);

test('Card_FlattenedFigure_ContainsTheFaceInFrontOfTheHead', async t => {
  const { call, work } = await setup(t);
  await call('set_intent', { intent: { kind: 'model', family: 'germoglio', species: 'bear' } });
  const { figure } = (await work())._meta['bit4i/view'];
  const face = figure.filter(part => part.isFace);
  // The eyes in ink and the highlight of each eye: no mouth, no cheeks.
  assert.deepEqual(face.map(part => part.colour).sort(), ['#33202e', '#fff3df']);
  const front = parts => Math.max(...parts.flatMap(part => part.points.filter((_, i) => i % 3 === 2)));
  const head = figure.find(part => !part.isFace && Math.max(...part.points.filter((_, i) => i % 3 === 0)) > 0.33);
  assert.ok(face.every(part => part.isFlat && front([part]) > front([head])));
});

test('Card_DrawsTheLookThatWasChosen_InAnAnswerSmallEnoughForAHost', async t => {
  const { g, call } = await setup(t);
  const progress = g.services.progress;
  g.services.progress = (...args) => ({ ...progress(...args), equippedBySlot: { head: 'unicornHorn', effect: 'emberMotes' } });
  const drawn = new Set();
  const looks = Object.entries(VARIANTS).flatMap(([family, kinds]) => kinds.map(species => [family, species]));
  for (const [family, species] of looks) {
    await call('set_intent', { intent: { kind: 'model', family, species } });
    const answer = await call('set_intent', { intent: { kind: 'work' } });
    assert.ok(answer._meta['bit4i/view'].seated);
    drawn.add(JSON.stringify(answer._meta['bit4i/view'].figure));
    const size = JSON.stringify(answer).length;
    assert.ok(size < 150_000, `${family} answers with ${size} characters`);
  }
  assert.equal(drawn.size, looks.length);
});

test('Card_DrawsTheAgentAndTheDropWithTheGamesOwnFigure', async t => {
  const { g, call, work, agentId } = await setup(t);
  const { creatureFigure } = await import('../../src/viewer/game-creatures.js');
  const equippedBySlot = { form: 'golden', head: 'unicornHorn' };
  const progress = g.services.progress;
  g.services.progress = (...args) => ({ ...progress(...args), equippedBySlot });
  await work();
  g.services.appendEvent(g.state, start, [agentId], undefined, 'round', { rarity: 'rare', prize: { itemId: 'emberMotes', rarity: 'rare' } });
  const view = (await call('get_digest'))._meta['bit4i/view'];
  const model = modelOf(g.state, agentId);
  const expected = meshColours(creatureFigure({ agentId, equippedBySlot, model }));
  assert.deepEqual(meshParts(view.figure), expected);
  assert.deepEqual(meshParts(view.drop.figure), meshColours(creatureFigure({ agentId, model, equippedBySlot: { ...equippedBySlot, effect: 'emberMotes' } })));
  for (const { points, faces } of view.figure) assert.ok(points.length % 3 === 0 && faces.every(i => i < points.length / 3));
});
