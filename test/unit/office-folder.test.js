import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadOffice, OFFICE_DIR } from '../../server/office.js';
import { EMPTY_OFFICE } from '../../src/shared/office.js';

const SERVER = fileURLToPath(new URL('../../server/server.js', import.meta.url));

/** A copy of the office folder to break; `edit(file, change)` rewrites one of its files. */
function folder(t) {
  const directory = mkdtempSync(join(tmpdir(), 'bit4i-office-'));
  t.after(() => rmSync(directory, { recursive: true, force: true }));
  cpSync(OFFICE_DIR, directory, { recursive: true });
  const edit = (file, change) => {
    const path = join(directory, file), data = JSON.parse(readFileSync(path, 'utf8'));
    change(data);
    writeFileSync(path, JSON.stringify(data));
  };
  return { directory, edit, drop: file => rmSync(join(directory, file)) };
}

test('LoadOffice_TheRepositorysFolder_HoldsTheWholeOffice', () => {
  const { office, map } = loadOffice();
  assert.deepEqual(Object.keys(office), ['name', 'caption', 'timeZone', 'language', 'location', 'bannerWords', 'cardCamera', 'models', 'strings', 'roof', 'tour', 'people', 'panels']);
  assert.ok(map.zones.length && office.tour.trail.length && office.roof.zones && office.people.receptionist);
});

test('LoadOffice_OnlyANameAndAMap_IsAnOfficeWithoutTheRest', t => {
  const { directory, drop } = folder(t);
  for (const file of ['roof.json', 'tour.json', 'people.json']) drop(file);
  const { office } = loadOffice(directory);
  assert.deepEqual([office.roof, office.tour, office.people], [EMPTY_OFFICE.roof, EMPTY_OFFICE.tour, EMPTY_OFFICE.people]);
});

test('LoadOffice_ABrokenFolder_NamesEveryFileFieldAndMistake', t => {
  const { directory, edit } = folder(t);
  edit('office.json', office => { office.location.lat = 'north'; office.colour = 'blue'; });
  edit('map.json', map => { map.zones[1].blocks[0].kind = 'spaceship'; map.zones[2].blocks[1].id = map.zones[2].blocks[0].id; });
  edit('roof.json', roof => { roof.zones.pool = [5, 0, 1, 1]; delete roof.zones.shrine; delete roof.elevator.landing; });
  edit('tour.json', tour => { delete tour.trail[3].at; tour.wideShots = [[1]]; });
  edit('people.json', people => { people.colleagues[0].model = 'giant'; people.cleaner.round.push('moon'); people.receptionist.hours.end = 0; });
  assert.throws(() => loadOffice(directory), ({ message }) => {
    for (const line of [/office\.json: location must be/, /office\.json: colour is not a known field/, /map\.json: zones ".+", block ".+": unknown kind "spaceship"/, /map\.json: .+ is there twice/,
      /roof\.json: zones\.pool must be \[west, north, east, south\]/, /roof\.json: zones\.shrine must be/, /roof\.json: elevator\.landing must be \[x, z\]/,
      /tour\.json: trail\[3\]\.at must be/, /tour\.json: wideShots must be/, /people\.json: colleagues must be .+ponytail/, /people\.json: cleaner\.round must be/, /people\.json: receptionist\.hours must be/]) assert.match(message, line);
    return true;
  });
});

test('LoadOffice_ValuesThePageCannotDraw_AreRefused', t => {
  const { directory, edit } = folder(t);
  let mistakes;
  edit('map.json', map => {
    mistakes = map.ground.length;
    Object.assign(map.ground[0], { size: [96, 0.2] });
    map.ground.push(5, null, { color: 'green', size: [1, 1, 1], at: [0, 0, 0] });
    map.trail = 'x';
    map.stops = [{ title: 'Alone' }];
  });
  edit('roof.json', roof => { roof.lawnProps = [{ model: 'rock_9', at: [0, 0, 0], rotY: 0, scale: 1 }]; });
  assert.throws(() => loadOffice(directory), ({ message }) => {
    for (const line of [/map\.json: ground\[0\] must be/, ...[0, 1, 2].map(i => new RegExp(`map\\.json: ground\\[${mistakes + i}\\] must be`)), /map\.json: trail must be a list/,
      /map\.json: stops\[0\]\.ts must be/, /roof\.json: lawnProps\[0\]\.model must be one of .+rock_1/]) assert.match(message, line);
    return true;
  });
});

test('LoadOffice_BannerWords_AreOptionalAndInTheBannersLetters', t => {
  const { directory, edit } = folder(t);
  edit('office.json', office => { delete office.bannerWords; });
  assert.deepEqual(loadOffice(directory).office.bannerWords, []);
  edit('office.json', office => { office.bannerWords = ['TEA', 'ZOO']; });
  assert.throws(() => loadOffice(directory), /office\.json: bannerWords must be a list of words in the letters T, E/);
});

test('LoadOffice_NullTourLists_AreEmptyOnes', t => {
  const { directory, edit } = folder(t);
  edit('tour.json', tour => { tour.trail = null; tour.stops = null; });
  const { trail, stops } = loadOffice(directory).office.tour;
  assert.deepEqual([trail, stops], [[], []]);
});

test('LoadOffice_AFileThatIsNotJson_SaysWhich', t => {
  const { directory } = folder(t);
  writeFileSync(join(directory, 'roof.json'), '{ "zones": ');
  assert.throws(() => loadOffice(directory), /roof\.json: /);
});

test('Server_ABrokenOfficeFolder_RefusesToStartAndSaysWhy', t => {
  const { directory, drop } = folder(t);
  drop('office.json');
  const { status, stderr } = spawnSync(process.execPath, [SERVER], { encoding: 'utf8', timeout: 20_000,
    env: { ...process.env, BIT4I_OFFICE: directory, BIT4I_DATA: join(directory, 'data'), BIT4I_PORT: '0' } });
  assert.equal(status, 1);
  assert.match(stderr, /office\.json: missing/);
  assert.doesNotMatch(stderr, /at .*\.js:\d+/, 'a message, not a stack');
});
