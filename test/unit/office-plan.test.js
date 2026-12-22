import { test, before } from 'node:test';
import assert from 'node:assert/strict';
import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const read = (path) => JSON.parse(readFileSync(new URL(`../../${path}`, import.meta.url), 'utf8'));
const plan = read('offices/demo/plan.json');
const blocksOf = (map) => map.zones.flatMap((zone) => zone.blocks);
const DEMO = fileURLToPath(new URL('../../offices/demo', import.meta.url));
const MADE = ['map.json', 'roof.json', 'tour.json', 'people.json'];
const textOf = (file) => readFileSync(join(DEMO, file), 'utf8');
const written = () => Object.fromEntries(MADE.map((file) => [file, JSON.parse(textOf(file))]));

let mapFromPlan, officeFromPlan, checkFolder, loadOffice, agentSeatsOf, checkMap, validateEntry, applyOps, resolveRole, createAgentPlaces, isReceptionist, findScreens, map;
before(async () => {
  ({ mapFromPlan, officeFromPlan } = await import('../../scripts/office-from-plan.mjs'));
  ({ checkMap, checkFolder } = await import('../../scripts/office-check.mjs'));
  ({ validateEntry, applyOps } = await import('../../src/shared/map-ops.js'));
  ({ resolveRole } = await import('../../server/map-roles.js'));
  ({ createAgentPlaces } = await import('../../src/shared/agent-places.js'));
  ({ isReceptionist } = await import('../../src/shared/office-people.js'));
  ({ findScreens } = await import('../../src/viewer/map-screen.js'));
  ({ agentSeatsOf } = await import('../../src/shared/office-workers.js'));
  ({ loadOffice } = await import('../../server/office.js'));
  const { setOffice } = await import('../../src/shared/office.js');
  setOffice(loadOffice(DEMO).office);
  map = mapFromPlan(plan);
});

const messages = (failures) => failures.map((failure) => failure.message ?? failure).join('\n');

test('OfficePlan_SamePlan_GivesSameBytes', () => {
  const made = officeFromPlan(plan, written());
  assert.deepEqual(Object.keys(made).sort(), [...MADE].sort());
  for (const file of MADE) assert.equal(made[file], textOf(file), `${file}: run scripts/office-from-plan.mjs offices/demo`);
});

test('OfficePlan_WideShotsOfTheTour_AreKept', () => {
  const before = written(), wideShots = [[3, -6]];
  before['tour.json'].wideShots = wideShots;
  assert.deepEqual(JSON.parse(officeFromPlan(plan, before)['tour.json']).wideShots, wideShots);
});

/** A copy of the demo folder to break; `edit(file, change)` rewrites one of its files. */
function folder(t) {
  const directory = mkdtempSync(join(tmpdir(), 'bit4i-demo-'));
  t.after(() => rmSync(directory, { recursive: true, force: true }));
  cpSync(DEMO, directory, { recursive: true });
  return { directory, edit(file, change) {
    const path = join(directory, file), data = JSON.parse(readFileSync(path, 'utf8'));
    change(data);
    writeFileSync(path, JSON.stringify(data));
  } };
}

test('OfficeFromPlan_WhatAPersonWrote_IsKept', () => {
  const files = written();
  files['tour.json'].stops[0].desc = 'My own words.';
  files['people.json'].receptionist.hours.breaks = [700];
  files['people.json'].receptionist.model = { name: 'host' };
  files['people.json'].cleaner.lunch = [];
  files['roof.json'].lawnProps = [{ model: 'rock_1', at: [1, 0, 40], rotY: 0, scale: 1 }];
  const made = officeFromPlan(plan, files), read = (file) => JSON.parse(made[file]);
  assert.equal(read('tour.json').stops[0].desc, 'My own words.');
  assert.deepEqual(read('people.json').receptionist.hours.breaks, [700]);
  assert.deepEqual(read('people.json').receptionist.model, { name: 'host' });
  assert.deepEqual(read('people.json').cleaner.lunch, []);
  assert.deepEqual(read('roof.json').lawnProps, files['roof.json'].lawnProps);
});

test('OfficeFromPlan_AChangedPlan_KeepsTheFolderSound', (t) => {
  const { directory } = folder(t), wider = structuredClone(plan);
  for (const room of wider.rooms) {
    if (room.at[0] >= 16) room.at[0] += 1;
    else if (room.at[0] + room.size[0] >= 16) room.size[0] += 1;
  }
  for (const [file, text] of Object.entries(officeFromPlan(wider, written()))) writeFileSync(join(directory, file), text);
  assert.equal(messages(checkFolder(directory)), '');
});

test('OfficeFromPlan_APlanAlone_MakesAnOfficeThatLoads', (t) => {
  const { directory } = folder(t);
  for (const [file, text] of Object.entries(officeFromPlan(plan, {}))) writeFileSync(join(directory, file), text);
  assert.equal(messages(checkFolder(directory)), '');
});

test('OfficePlan_Demo_HasThirtyDesksWithMonitors', () => {
  const blocks = blocksOf(map);
  const monitors = blocks.filter(({ kind }) => kind === 'monitor');
  const worked = blocks.filter(({ kind, pos }) => kind === 'desk' && monitors.some((m) => Math.hypot(m.pos[0] - pos[0], m.pos[2] - pos[2]) < 1));
  assert.equal(worked.length, 30);
});

test('OfficePlan_Demo_PassesTheCheck', () => {
  assert.equal(messages(checkMap(map)), '');
});

test('CheckFolder_Demo_FindsNothing', () => {
  assert.equal(messages(checkFolder(DEMO)), '');
});

test('CheckFolder_MistakesInTheOtherFiles_AreNamedWithTheFileAndWhatToDo', (t) => {
  const { directory, edit } = folder(t);
  edit('people.json', (people) => { people.receptionist.desk = 'nowhere'; people.colleagues[0].block = 'nobody'; people.stops.kitchen.block = 'gone'; people.stops.dock = { block: 'reception-reception-desk-1', offset: [-0.8, 0], height: 0.84 }; });
  edit('roof.json', (roof) => { roof.elevator.landing = [-60, -60]; roof.zones.walkway = [0, 0, 10, 10]; });
  edit('tour.json', (tour) => { tour.trail[0].at = [90, 0, 90]; });
  const text = messages(checkFolder(directory));
  for (const line of [/people\.json: receptionist\.desk .*"nowhere"/, /people\.json: colleagues\[0\]\.block .*"nobody"/, /people\.json: stops\.kitchen .*"gone"/,
    /people\.json: drone\.loops .*"dock" to "spine"/, /roof\.json: elevator\.landing/, /roof\.json: zones\.walkway/, /tour\.json: trail\[0\]/]) assert.match(text, line);
});

test('CheckFolder_AFieldTheServerRefuses_IsReportedAsTheServerSaysIt', (t) => {
  const { directory, edit } = folder(t);
  edit('office.json', (office) => { office.colour = 'blue'; });
  assert.match(messages(checkFolder(directory)), /office\.json: colour is not a known field/);
});

test('OfficePlan_Demo_FurnitureNamesItsModel', () => {
  // What the engine has no model for is what a box is: panels, frames, a washbasin counter.
  const allowed = /^(floor|partition|door)-|-(cabin|washbasin|escape-plan)-\d+$/;
  const boxes = blocksOf(map).filter(({ kind, model, id }) => kind === 'custom' && !model && !allowed.test(id));
  assert.deepEqual(boxes.map(({ id }) => id), []);
});

test('OfficePlan_Demo_WhatHangsShowsItsFrontToTheCamera', () => {
  const hung = blocksOf(map).filter(({ kind, model, pos }) => kind === 'extinguisher' || model === 'cupboards' || (/^(picture|whiteboard|tv$)/.test(model ?? '') && pos[1] > 0.5));
  assert.ok(hung.length > 10);
  assert.deepEqual(hung.filter(({ rot }) => rot !== 0 && rot !== 270).map(({ id }) => id), []);
});

test('OfficePlan_Demo_NoTwoRoomsAreAlike', () => {
  const seen = new Map();
  for (const room of plan.rooms.filter(({ desks }) => desks)) {
    const arrangement = blocksOf(map).filter(({ kind, label }) => kind === 'desk' && label.startsWith(room.name)).map(({ pos, rot }) => [pos[0] - room.at[0], pos[2] - room.at[1], rot].map(n => n.toFixed(1)).join()).sort().join(' ');
    assert.ok(!seen.has(arrangement), `${room.name} and ${seen.get(arrangement)}`);
    seen.set(arrangement, room.name);
  }
});

test('OfficePlan_Demo_EveryRoomOfThePlanHasItsBlocks', () => {
  for (const { name } of plan.rooms.filter(({ kind }) => kind !== 'courtyard')) assert.ok(blocksOf(map).some(({ label }) => label.startsWith(name)), name);
});

test('Check_ChairInAWall_NamesTheChairAndTheWall', () => {
  const broken = structuredClone(map);
  const chair = blocksOf(broken).find(({ kind }) => kind === 'chair');
  const wall = blocksOf(broken).find(({ kind }) => kind === 'wall');
  chair.pos = [wall.pos[0], 0, wall.pos[2]];
  const text = messages(checkMap(broken));
  assert.match(text, new RegExp(chair.id));
  assert.match(text, /overlap/);
});

test('Check_RoomWithoutDoor_NamesTheRoom', () => {
  const sealed = structuredClone(plan);
  delete sealed.rooms.find(({ name }) => name === 'Alder room').door;
  const text = messages(checkMap(mapFromPlan(sealed)));
  assert.match(text, /Alder room/);
  assert.match(text, /no way on foot between .* and "Alder room floor": /);
  assert.doesNotMatch(text, /chair /, 'the cause is said once, not chair by chair');
});

test('Check_AWingShutOffFromTheEntrance_SaysOnceWhichRoomsAreOnEachSide', () => {
  const broken = structuredClone(map), blocks = blocksOf(broken), door = blocks.find(({ role }) => role === 'entry');
  for (const zone of broken.zones) zone.blocks = zone.blocks.filter(({ id }) => id !== door.id);
  const { at, size } = plan.rooms.find(({ name }) => name === 'Reception');
  // The entrance becomes a plain wall, and the tag stands on the terrace's side of it.
  broken.zones[0].blocks.push({ ...door, id: 'way-out', pos: [door.pos[0], 0, door.pos[2] + 3] }, { ...blocks.find(({ kind }) => kind === 'wall'), id: 'filled', pos: [...door.pos.slice(0, 2), at[1] + size[1]], rot: 0, len: 1.2 });
  const failures = checkMap(broken), text = messages(failures);
  assert.match(text, /no way on foot between "Terrace floor" \(the entrance, way-out\) and ("[^"]+", ){3}"[^"]+" and \d+ more: put a door/);
  assert.doesNotMatch(text, /no block carries the tag "entry"|cannot be reached|finds no/);
  assert.ok(failures.length < 5, text);
});

test('Check_NoEntryTag_SaysSo', () => {
  const broken = structuredClone(map);
  delete blocksOf(broken).find(({ role }) => role === 'entry').role;
  assert.match(messages(checkMap(broken)), /no block carries the tag "entry"/);
});

/** What the generator says of the demo's plan after an edit; `room(name)` is one of its rooms. */
function refusal(edit) {
  const changed = structuredClone(plan);
  edit(changed, (name) => changed.rooms.find((room) => room.name === name));
  try { officeFromPlan(changed, {}); } catch (error) { return error.message; }
  return '';
}

test('OfficeFromPlan_AMistakeInThePlan_IsNamedWithWhatToDo', () => {
  for (const [edit, complaint] of [
    [(p) => { delete p.rooms; }, /^the plan needs "rooms": a list of rooms$/],
    [(_, room) => { delete room('Alder room').at; }, /^room "Alder room": needs "at": \[x, z\] and "size": \[w, d\] in metres$/],
    [(_, room) => { room('Alder room').size = [8, '6']; }, /^room "Alder room": needs "at"/],
    [(_, room) => { delete room('Alder room').name; }, /^room 1: needs a "name"/],
    [(_, room) => { room('Reception').kind = 'lounge'; }, /^the plan needs one room of kind "reception"$/],
    [(_, room) => { room('Birch room').name = 'Alder room'; }, /^two rooms are named "Alder room": give each its own name$/],
    [(_, room) => { room('Birch room').name = 'Alder-room'; }, /^rooms "Alder room" and "Alder-room" .*: change one$/],
    [(_, room) => { room('Alder room').name = 'Кухня'; room('Birch room').name = 'Зал'; }, /^room "Кухня": .*letters a to z.*\nroom "Зал": .*letters a to z/],
    [(_, room) => { room('Alder room').name = 'A room '.repeat(9); }, /^room "A room .*": .*at most 40/],
    [(_, room) => { room('Alder room').name = 'Dock'; }, /^room "Dock": .*another name/],
    [(_, room) => { room('Alder room').door.side = 'up'; }, /^room "Alder room": door side must be n, e, s or w/],
    [(_, room) => { room('Alder room').door = { side: 'n', at: 3 }; }, /^room "Alder room": the door on side n at 3 opens on no room: move it to a side shared with another room$/],
    [(_, room) => { room('Alder room').door.at = 20; }, /^room "Alder room": the door on side s at 20 is not on that side, 8 m long: .*0\.6 .*7\.4$/],
    [(_, room) => { Object.assign(room('Alder room'), { size: [7, 6.5], door: { side: 's', at: 5 } }); }, /^rooms "Alder room" and "Birch room" have a gap of 1\.00 m between them at x 7\.50, z 3\.25: move or widen one$/]
  ]) assert.match(refusal(edit), complaint);
});

test('OfficeFromPlan_ARenamedRoom_NamesTheStopThatIsGone', (t) => {
  const { directory } = folder(t), renamed = structuredClone(plan);
  renamed.rooms.find(({ name }) => name === 'Kitchen').name = 'Canteen';
  for (const [file, text] of Object.entries(officeFromPlan(renamed, written()))) writeFileSync(join(directory, file), text);
  const said = messages(checkFolder(directory));
  assert.match(said, /people\.json: cleaner\.lunch .*"kitchen"/);
  assert.match(said, /people\.json: colleagueStops .*"kitchen"/);
});

test('Check_TwoDesksOnTheSameSpot_ReportsOverlap', () => {
  const broken = structuredClone(map);
  const [first, second] = blocksOf(broken).filter(({ kind }) => kind === 'desk');
  second.pos = [...first.pos];
  assert.match(messages(checkMap(broken)), new RegExp(`${first.id}|${second.id}`));
});

test('Check_DuplicateId_NamesTheId', () => {
  const broken = structuredClone(map);
  const [first] = broken.zones[0].blocks;
  broken.zones[0].blocks.push(structuredClone(first));
  assert.match(messages(checkMap(broken)), new RegExp(`duplicate id.*${first.id}`));
});

test('Check_BlockWithoutFloor_NamesTheBlock', () => {
  const broken = structuredClone(map);
  const plant = blocksOf(broken).find(({ kind }) => kind === 'plant');
  plant.pos = [plant.pos[0] - 100, 0, plant.pos[2]];
  assert.match(messages(checkMap(broken)), new RegExp(`${plant.id}.*floor`));
});

test('Check_UnknownTag_NamesTheBlock', () => {
  const broken = structuredClone(map);
  const plant = blocksOf(broken).find(({ kind }) => kind === 'plant');
  plant.role = 'party';
  assert.match(messages(checkMap(broken)), new RegExp(`${plant.id}.*party`));
});

test('Check_ChairShutInByAWall_ReportsUnreachableChair', () => {
  const broken = structuredClone(map);
  const wall = blocksOf(broken).find(({ kind }) => kind === 'wall');
  // A wall across the one-desk office, just inside its door, shuts its chair in.
  const { at, size } = plan.rooms.find(({ name }) => name === 'Hazel office');
  broken.zones[0].blocks.push({ ...wall, id: 'cut-wall', pos: [at[0] + size[0] / 2, 0, at[1] + 1.2], rot: 0, len: size[0] - 0.2, thick: 0.12 });
  assert.match(messages(checkMap(broken)), /chair hazel-office-chair-1 .* cannot be reached|chair hazel-office-chair-1 .* not a seat/);
});

test('OfficePlan_Demo_IsAcceptedByTheMapOperations', () => {
  for (const block of blocksOf(map)) validateEntry(block);
  const copy = structuredClone(map);
  const plant = blocksOf(copy).find(({ kind }) => kind === 'plant');
  applyOps(copy, [{ op: 'add', zone: copy.zones[0].name, entry: { ...plant, id: 'extra-plant', pos: [plant.pos[0] + 0.01, 0, plant.pos[2]] } },
    { op: 'update', id: plant.id, set: { isTall: false } }]);
  assert.ok(blocksOf(copy).some(({ id }) => id === 'extra-plant'));
});

test('OfficePlan_Demo_EngineFindsEntrySeatsKitchenCoffeeReceptionAndTv', () => {
  const entry = resolveRole(map, 'entry');
  assert.ok(entry.objectId, 'entry door');
  const kitchen = resolveRole(map, 'kitchen');
  assert.ok(kitchen.objectId && kitchen.point, 'kitchen');
  const places = createAgentPlaces(map, { x: -1, z: 1 });
  assert.ok(agentSeatsOf(map).length >= 12, `${agentSeatsOf(map).length} chairs for agents`);
  const machine = blocksOf(map).find(({ id }) => /coffee/.test(id));
  const stand = places.tableFor('coffee', entry.point, []);
  assert.ok(Math.hypot(stand.x - machine.pos[0], stand.z - machine.pos[2]) < 3, 'coffee stand near the machine');
  assert.equal(blocksOf(map).filter(isReceptionist).length, 1);
  assert.equal(findScreens(map).length, 1);
  assert.ok(resolveRole(map, 'seat').sit, 'a seat for an agent');
});

