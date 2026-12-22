// An office may have no roof, no elevator, no chess board, no tour and nobody with a role: those things are absent and the rest works.
import { test, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { office, map, officeTime } from '../support/office.js';
import { connector } from './agent-fixture.js';
import { CHESS_POINTS, resolveRole } from '../../server/map-roles.js';
import { ROOF_GUESTS } from '../../server/agent-presence.js';
import { roofScenery } from '../../src/scene/roof-props.js';
import { roofLayout } from '../../src/scene/roof-zones.js';
import { characterStates } from '../../src/shared/characters.js';
import { colleagueStops } from '../../src/shared/colleague-day.js';
import { LANDING, PAVILION, SHAFTS, arrivalRoute, departureRoute } from '../../src/shared/elevator.js';
import { EMPTY_OFFICE, setOffice } from '../../src/shared/office.js';
import { isReceptionist } from '../../src/shared/office-people.js';
import { routeOnFreeCells } from '../../src/shared/tour-route.js';

const [x0, z0, x1, z1] = office.roof.outline, outline = { x0, z0, x1, z1 };
const AT = officeTime('07:45:00', '2026-12-17'); // the cleaner's morning round
const withoutChess = { ...office.roof.courtyard };
delete withoutChess.chess;
const models = ({ placements }) => new Set(placements.map(({ model }) => model));

afterEach(() => setOffice(office));

test('OfficeParts_NoRoofAndNoElevator_NoRoutesAndTheOfferingIsMadeByTheEntry', () => {
  setOffice(EMPTY_OFFICE);
  assert.equal(roofLayout(outline), null);
  assert.deepEqual([LANDING, PAVILION, SHAFTS], [null, null, []]);
  const { point: entry } = resolveRole(map, 'entry');
  assert.deepEqual([arrivalRoute(map, entry), departureRoute(map, entry)], [null, null]);
  assert.deepEqual(resolveRole(map, 'shrine'), { role: 'shrine', point: entry });
  assert.deepEqual([CHESS_POINTS, ROOF_GUESTS], [null, []]);
});

test('OfficeParts_NobodyWithARole_NoCleanerNoDroneNoStops', () => {
  const fresh = structuredClone(map);
  assert.ok(characterStates(fresh, AT).cleaner && characterStates(fresh, AT).drone);
  setOffice(EMPTY_OFFICE);
  assert.deepEqual(characterStates(structuredClone(map), AT, { forceActive: true }), { cleaner: null, drone: null });
  assert.deepEqual(colleagueStops('desk', '2026-12-17', 660), []);
});

test('IsReceptionist_APersonWithNoIdAsTheCatalogueDrawsThem_IsNobodyInAnyOffice', () => {
  const person = { kind: 'person', seated: true };
  assert.equal(isReceptionist(person), false);
  setOffice(EMPTY_OFFICE);
  assert.equal(isReceptionist(person), false);
});

test('OfficeParts_NoTour_DrawsNoRoute', () => {
  assert.deepEqual(routeOnFreeCells(map, EMPTY_OFFICE.tour.trail).trail, []);
});

test('OfficeParts_ARoofWithoutAChessBoard_KeepsEverythingElse', () => {
  const whole = roofScenery(roofLayout(outline));
  setOffice({ ...office, roof: { ...office.roof, courtyard: withoutChess } });
  const scenery = roofScenery(roofLayout(outline));
  assert.deepEqual([...models(whole)].filter(model => !models(scenery).has(model)), ['chess_board']);
  assert.deepEqual(scenery.chess, []);
  assert.equal(CHESS_POINTS, null);
});

test('OfficeParts_WithoutAChessBoard_AgentsAreNotOfferedChess', async t => {
  const { rpc, login } = await connector(t);
  const { access_token } = await login();
  const names = async () => (await rpc(access_token, 'tools/list')).tools.map(({ name }) => name);
  assert.ok((await names()).includes('play_chess'));
  setOffice({ ...office, roof: { ...office.roof, courtyard: withoutChess } });
  assert.deepEqual(await names(), ['get_digest', 'set_intent', 'talk']);
  assert.doesNotMatch(JSON.stringify(await rpc(access_token, 'initialize', { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 't', version: '1' } })), /chess/);
});
