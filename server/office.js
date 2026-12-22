// Reads the office folder: plain files that describe one office (docs/reference.md, "The office folder"). BIT4I_OFFICE
// is its path; without it, DEFAULT_OFFICE. A folder with a mistake is refused, with every mistake named.
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { applyOp, MapOpError, validateEntry } from '../src/shared/map-ops.js';
import { EMPTY_OFFICE, officeFurniture } from '../src/shared/office.js';
import { BASE_STRINGS } from '../src/ui/strings.js';
import { DEFAULT_OFFICE } from './default-office.js';
import { BRAND_FILES, pngSize, readBrandFolder } from './brand-files.js';
import { readModelsFolder } from './office-models.js';
import { MINI_FONT_3X5 } from '../src/scene/materials.js';
import { isModelMaterial, MODELS } from '../src/scene/organic.js';
import { ZONE_NAMES } from '../src/scene/roof-zones.js';

export const OFFICE_DIR = process.env.BIT4I_OFFICE || DEFAULT_OFFICE;

// The people models and their sizes, by name: the engine's own.
const PEOPLE_MODELS = Object.keys(JSON.parse(readFileSync(new URL('../src/data/people.json', import.meta.url), 'utf8')));
const MEASURES = ['height', 'seatForward', 'seatHeight', 'walkSpeed'];
const PERSON_CLIPS = ['sit', 'idle', 'walk'], SMOKE_PARTS = ['smoke', 'cigarette', 'mouth'];
const ROOF_FIGURES = ['pond', 'brazier']; // whose bench each one sits on (roof-props.js)
const MINUTES_A_DAY = 1440;
const LANGUAGES = ['it', 'en'];
const DEFAULT_NAME = 'bit-4i';
const DEFAULT_ZONE = 'UTC';
const DEFAULT_LANGUAGE = 'en';
const ACCESS_MODES = ['invite', 'domains', 'open'];
const PANEL_NAME = /^[a-z0-9][a-z0-9-]{0,39}$/;
const PANEL_MAX_BYTES = 256 * 1024;
const PLACEHOLDER = /\{(\w+)\}/g;
const THEME_KEYS = Object.keys(JSON.parse(readFileSync(new URL('../src/data/startup-theme.json', import.meta.url), 'utf8')));

export class OfficeError extends Error {}

const isObject = value => value !== null && typeof value === 'object' && !Array.isArray(value);
const isNumbers = (value, count) => Array.isArray(value) && value.length === count && value.every(Number.isFinite);
const isRect = value => isNumbers(value, 4) && value[0] < value[2] && value[1] < value[3];
const isText = value => typeof value === 'string' && value.trim() !== '';
const isMinute = value => Number.isInteger(value) && value >= 0 && value <= MINUTES_A_DAY;
const isListOf = check => value => Array.isArray(value) && value.every(check);
const isDegrees = (value, limit) => Number.isFinite(value) && Math.abs(value) <= limit;
const isGround = value => isObject(value) && /^#[0-9a-f]{6}$/i.test(value.color) && isNumbers(value.size, 3) && isNumbers(value.at, 3);
const isSeconds = value => isNumbers(value, 2) && value[0] >= 0 && value[0] < value[1];
const isBox = value => isNumbers(value, 4);
const isTimeZone = value => { try { new Intl.DateTimeFormat('en', { timeZone: value }); return typeof value === 'string'; } catch { return false; } };
const isDomain = value => typeof value === 'string' && /^[a-z0-9.-]+\.[a-z]{2,}$/i.test(value);
const placeholdersOf = value => new Set([...value.matchAll(PLACEHOLDER)].map(match => match[1]).filter(name => name !== 'office'));

const RECT = 'must be [west, north, east, south] in metres, west before east and north before south';
const POINT = 'must be [x, z] in metres';
const PIXELS = 'must be a list of [x, y, width, height]';

/**
 * @param {string} [directory]
 * @returns {{ office: any, map: any, settings: any }} what the page and the server read (src/shared/office.js), the first map, and what only the server reads
 * @throws {OfficeError} naming the file, the field and what is wrong, one line each
 */
export function loadOffice(directory = OFFICE_DIR) {
  const problems = [];

  /** A file as an object, with a complaint for each field the reader does not know; {} when it is absent. */
  function read(file, fields, isRequired = false) {
    const path = join(directory, file);
    if (!existsSync(path)) {
      if (isRequired) problems.push(`${file}: missing`);
      return {};
    }
    let data;
    try { data = JSON.parse(readFileSync(path, 'utf8')); } catch (error) { problems.push(`${file}: ${error.message}`); return {}; }
    if (!isObject(data)) { problems.push(`${file}: must be an object`); return {}; }
    if (fields) known(file, '', data, fields);
    return data;
  }
  function known(file, path, data, fields) {
    for (const key of Object.keys(data)) if (!fields.includes(key)) problems.push(`${file}: ${path}${key} is not a known field`);
  }
  const need = (file, field, isRight, message) => { if (!isRight) problems.push(`${file}: ${field} ${message}`); return isRight; };
  const ifGiven = (value, check) => value === undefined || check(value);

  // The map operation of the editor holds the shape of a tour; each list on its own, so that both get their complaint.
  function checkTour(file, lists) {
    for (const key of ['trail', 'stops']) {
      try { applyOp({ zones: [] }, { op: 'setTour', [key]: lists[key] ?? null }); } catch (error) {
        if (!(error instanceof MapOpError)) throw error;
        problems.push(`${file}: ${error.message}`);
      }
    }
  }

  function readMap() {
    const file = 'map.json', found = problems.length, map = read(file, null, true);
    if (problems.length > found) return map;
    if (need(file, 'ground', Array.isArray(map.ground), 'must be a list')) {
      map.ground.forEach((slab, i) => need(file, `ground[${i}]`, isGround(slab), 'must be { color: "#rrggbb", size: [x, y, z], at: [x, y, z] }'));
    }
    checkTour(file, map);
    if (!need(file, 'zones', isListOf(zone => isObject(zone) && isText(zone.name) && Array.isArray(zone.blocks))(map.zones), 'must be a list of { name, blocks }')) return map;
    const ids = new Set();
    for (const zone of map.zones) for (const block of zone.blocks) {
      const field = `zones "${zone.name}", block "${block?.id}"`;
      try { validateEntry(block, furniture); } catch (error) { if (!(error instanceof MapOpError)) throw error; problems.push(`${file}: ${field}: ${error.message}`); }
      need(file, field, !ids.has(block?.id), 'is there twice');
      ids.add(block?.id);
    }
    return map;
  }

  function readOffice() {
    const file = 'office.json', given = read(file, ['name', 'caption', 'timeZone', 'language', 'location', 'bannerWords', 'cardCamera', 'companyNames', 'access', 'allowedDomains', 'showOwnerFirstName'], true);
    const { name = DEFAULT_NAME, caption, timeZone = DEFAULT_ZONE, language = DEFAULT_LANGUAGE, location, bannerWords = EMPTY_OFFICE.bannerWords, cardCamera = EMPTY_OFFICE.cardCamera,
      companyNames = {}, access, allowedDomains = [], showOwnerFirstName } = given;
    need(file, 'name', isText(name), 'must be a text');
    need(file, 'caption', ifGiven(caption, isText), 'must be a text');
    need(file, 'timeZone', isTimeZone(timeZone), 'must be a time zone, such as Europe/Paris');
    need(file, 'language', LANGUAGES.includes(language), `must be ${LANGUAGES.join(' or ')}`);
    need(file, 'location', isObject(location) && isDegrees(location.lat, 90) && isDegrees(location.lon, 180), 'must be { lat, lon } in degrees');
    need(file, 'bannerWords', isListOf(word => isText(word) && [...word].every(letter => Object.hasOwn(MINI_FONT_3X5, letter)))(bannerWords),
      `must be a list of words in the letters ${Object.keys(MINI_FONT_3X5).join(', ')}`);
    need(file, 'cardCamera', isNumbers(cardCamera, 3), 'must be [x, y, z] in metres: where the MCP card\'s picture of the office looks at');
    need(file, 'companyNames', isObject(companyNames) && Object.values(companyNames).every(isText), 'must be an object of texts, by mail domain');
    need(file, 'access', ifGiven(access, value => ACCESS_MODES.includes(value)), 'must be "invite", "domains" or "open"');
    need(file, 'allowedDomains', isListOf(isDomain)(allowedDomains), 'must be a list of domains');
    need(file, 'allowedDomains', access !== 'domains' || allowedDomains.length > 0, 'must name at least one domain when access is "domains"');
    need(file, 'showOwnerFirstName', ifGiven(showOwnerFirstName, value => typeof value === 'boolean'), 'must be true or false');
    return { name, caption, timeZone, language, location, bannerWords, cardCamera, settings: { companyNames, access, allowedDomains, showOwnerFirstName } };
  }

  function readStrings() {
    const file = 'strings.json', strings = read(file);
    for (const [key, given] of Object.entries(strings)) {
      if (!need(file, key, typeof BASE_STRINGS[key]?.it === 'string', 'is not a known text')) continue;
      if (!need(file, key, isObject(given), 'must be an object of texts, by language')) continue;
      for (const [language, value] of Object.entries(given)) {
        if (!need(file, `${key}.${language}`, LANGUAGES.includes(language), `is not a language (${LANGUAGES.join(', ')})`) || !need(file, `${key}.${language}`, isText(value), 'must be a text')) continue;
        const missing = [...placeholdersOf(BASE_STRINGS[key][language])].filter(placeholder => !placeholdersOf(value).has(placeholder));
        for (const placeholder of missing) need(file, `${key}.${language}`, false, `must keep the placeholder {${placeholder}}`);
      }
    }
    return strings;
  }

  // panels/<name>.png is a picture for wall blocks that name it (`panel`), panels/<name>.json is { words } in the banner's letters.
  function readPanels() {
    const panels = {}, folder = join(directory, 'panels');
    if (!existsSync(folder)) return panels;
    for (const entry of readdirSync(folder, { withFileTypes: true })) {
      const [, name, extension] = /^(.*)\.(png|json)$/.exec(entry.name) ?? [], file = `panels/${entry.name}`, path = join(folder, entry.name);
      if (!need(file, 'name', entry.isFile() && PANEL_NAME.test(name ?? '') && Object.hasOwn(panels, name) === false, 'must be a new name of lowercase letters, digits and dashes, with .png or .json')) continue;
      if (extension === 'png') {
        const bytes = readFileSync(path);
        if (need(file, 'size', statSync(path).size <= PANEL_MAX_BYTES, `must be at most ${PANEL_MAX_BYTES} bytes`) && need(file, 'picture', !!pngSize(bytes), 'must be a PNG')) panels[name] = { picture: 'data:image/png;base64,' + bytes.toString('base64') };
      } else {
        const { words } = read(file, ['words']);
        if (need(file, 'words', isListOf(word => isText(word) && [...word].every(letter => Object.hasOwn(MINI_FONT_3X5, letter)))(words) && words?.length > 0,
          `must be a list of words in the letters ${Object.keys(MINI_FONT_3X5).join(', ')}`)) panels[name] = { words };
      }
    }
    return panels;
  }

  // The keys of the game's theme the office names; the others are the engine's (resolveInstance in game-runtime.js fills them in).
  function readTheme() {
    const file = 'theme.json', theme = read(file, THEME_KEYS);
    for (const [key, value] of Object.entries(theme)) need(file, key, isObject(value), 'must be an object');
    return theme;
  }

  function readTour() {
    const file = 'tour.json', tour = { ...EMPTY_OFFICE.tour, ...read(file, ['trail', 'stops', 'titlesEn', 'wideShots']) };
    checkTour(file, tour);
    tour.trail ??= [];
    tour.stops ??= [];
    need(file, 'titlesEn', isObject(tour.titlesEn) && Object.values(tour.titlesEn).every(isText), 'must be an object of texts');
    need(file, 'wideShots', isListOf(point => isNumbers(point, 2))(tour.wideShots), 'must be a list of [x, z] in metres');
    return tour;
  }

  function readRoof() {
    const file = 'roof.json', roof = read(file, ['outline', 'zones', 'courtyard', 'lawnProps', 'elevator', 'escapePlan', 'figures']);
    const { outline, zones, courtyard, lawnProps, elevator, escapePlan, figures } = roof;
    if (outline || zones || courtyard) {
      need(file, 'outline', isRect(outline), RECT);
      if (need(file, 'zones', isObject(zones), `must hold ${ZONE_NAMES.join(', ')}`)) {
        known(file, 'zones.', zones, ZONE_NAMES);
        for (const name of ZONE_NAMES) need(file, `zones.${name}`, isRect(zones[name]), RECT);
      }
      if (need(file, 'courtyard', isObject(courtyard), 'must hold brazier, fountain, whiteboard, clock and, if there is one, chess')) {
        known(file, 'courtyard.', courtyard, ['brazier', 'chess', 'fountain', 'whiteboard', 'clock']);
        for (const name of ['brazier', 'fountain', 'whiteboard', 'clock']) need(file, `courtyard.${name}`, isNumbers(courtyard[name], 2), 'must be [east, south] in metres from the middle of the courtyard');
        need(file, 'courtyard.chess', ifGiven(courtyard.chess, v => isNumbers(v, 2)), 'must be [east, south] in metres from the middle of the courtyard');
      }
    }
    if (need(file, 'lawnProps', ifGiven(lawnProps, isListOf(prop => isObject(prop) && isText(prop.model) && isNumbers(prop.at, 3) && Number.isFinite(prop.rotY) && Number.isFinite(prop.scale))),
      'must be a list of { model, at: [x, y, z], rotY, scale }')) {
      lawnProps?.forEach(({ model }, i) => need(file, `lawnProps[${i}].model`, MODELS.includes(model), `must be one of ${MODELS.join(', ')}`));
    }
    if (figures !== undefined && need(file, 'figures', isObject(figures), 'must be an object')) {
      known(file, 'figures.', figures, ROOF_FIGURES);
      for (const name of ROOF_FIGURES) need(file, `figures.${name}`, ifGiven(figures[name], model => furniture.includes(model)), 'must be a model of models/');
    }
    if (elevator !== undefined && need(file, 'elevator', isObject(elevator), 'must be an object')) {
      known(file, 'elevator.', elevator, ['east', 'z', 'landing', 'exitDoors']);
      for (const name of ['east', 'z']) need(file, `elevator.${name}`, Number.isFinite(elevator[name]), 'must be a number of metres');
      need(file, 'elevator.landing', isNumbers(elevator.landing, 2), POINT);
      need(file, 'elevator.exitDoors', ifGiven(elevator.exitDoors, isRect), RECT);
    }
    if (escapePlan !== undefined && need(file, 'escapePlan', isObject(escapePlan), 'must be an object')) {
      known(file, 'escapePlan.', escapePlan, ['rooms', 'routes', 'extinguishers', 'here']);
      for (const name of ['rooms', 'routes', 'extinguishers']) need(file, `escapePlan.${name}`, isListOf(isBox)(escapePlan[name]), PIXELS);
      need(file, 'escapePlan.here', isBox(escapePlan.here), 'must be [x, y, width, height]');
    }
    return roof;
  }

  /** A person's model of the folder: its measures, and the clips and the spots of the hand and the mouth the page plays. */
  function checkPerson(file, field, { name, smoke, ...measures }) {
    known(file, `${field}.`, measures, MEASURES);
    for (const key of MEASURES) need(file, `${field}.${key}`, measures[key] > 0 && Number.isFinite(measures[key]), 'must be a number greater than 0');
    if (smoke !== undefined) {
      need(file, `${field}.smoke`, isObject(smoke) && isNumbers([smoke.seconds], 1) && [smoke.draw, smoke.exhale].every(span => isSeconds(span) && span[1] <= smoke.seconds),
        'must be { seconds, draw: [from, to], exhale: [from, to] } in seconds of the clip');
    }
    if (!need(file, `${field}.name`, Object.hasOwn(models.contents, name), 'must be a model of models/')) return;
    const { animations = [], nodes = [], skins = [] } = models.contents[name], held = [...animations, ...nodes].map(part => part.name);
    const wanted = [...PERSON_CLIPS, ...(smoke ? SMOKE_PARTS : [])];
    need(file, `${field}.name`, skins.length && wanted.every(part => held.includes(part)), `${name} must be a person: a skinned model with ${wanted.join(', ')}`);
  }

  function readPeople() {
    const file = 'people.json', empty = EMPTY_OFFICE.people;
    const people = { ...empty, ...read(file, ['receptionist', ...Object.keys(empty)]) };
    const { receptionist, colleagues, colleagueStops, hidden, cleaner, drone, stops } = people;
    if (receptionist !== undefined && need(file, 'receptionist', isObject(receptionist), 'must be an object')) {
      known(file, 'receptionist.', receptionist, ['block', 'desk', 'hours', 'model']);
      const { block, desk, hours, model } = receptionist;
      need(file, 'receptionist.block', isText(block), 'must be the id of a block');
      need(file, 'receptionist.desk', ifGiven(desk, isText), 'must be the id of a block');
      need(file, 'receptionist.hours', isObject(hours) && isMinute(hours.start) && isMinute(hours.end) && hours.start < hours.end
        && isListOf(minute => isMinute(minute) && minute > hours.start && minute < hours.end)(hours.breaks), 'must be { start, end, breaks } in minutes from midnight, the breaks between start and end');
      if (model !== undefined && need(file, 'receptionist.model', isObject(model), 'must be an object')) checkPerson(file, 'receptionist.model', model);
    }
    need(file, 'colleagues', isListOf(person => isObject(person) && isText(person.block) && PEOPLE_MODELS.includes(person.model))(colleagues), `must be a list of { block, model }, a model being one of ${PEOPLE_MODELS.join(', ')}`);
    need(file, 'hidden', isListOf(isText)(hidden), 'must be a list of block ids');
    if (!need(file, 'stops', isObject(stops), 'must be an object')) return people;
    for (const [name, stop] of Object.entries(stops)) {
      need(file, `stops.${name}`, isObject(stop) && isText(stop.block) && isNumbers(stop.offset, 2) && ifGiven(stop.height, Number.isFinite), 'must be { block, offset: [x, z] }');
    }
    need(file, 'stops.dock', ifGiven(stops.dock, dock => Number.isFinite(dock?.height)), 'needs the height the drone stands at');
    const needStops = (field, names) => {
      if (!need(file, field, isListOf(isText)(names), 'must be a list of names from stops')) return;
      for (const name of names) need(file, field, Object.hasOwn(stops, name), `must be names from stops, and "${name}" is not one: use one that is, or take it out`);
    };
    needStops('colleagueStops', colleagueStops);
    for (const round of ['round', 'lunch']) needStops(`cleaner.${round}`, cleaner?.[round]);
    if (need(file, 'drone.loops', isListOf(Array.isArray)(drone?.loops), 'must be a list of lists of names from stops')) drone.loops.forEach((loop, i) => needStops(`drone.loops[${i}]`, loop));
    return people;
  }

  if (!existsSync(directory)) throw new OfficeError(`No office folder at ${directory}`);
  const models = readModelsFolder(directory, line => problems.push(line));
  const people = readPeople(), isPerson = name => models.contents[name].skins?.length;
  const spare = officeFurniture({ models: models.versions, people }).filter(isPerson); // a person nobody names is no furniture
  const versions = Object.fromEntries(Object.entries(models.versions).filter(([name]) => !spare.includes(name)));
  const furniture = officeFurniture({ models: versions, people });
  for (const name of furniture) {
    for (const material of models.contents[name].materials ?? [{}]) need(`models/${name}.glb`, `material "${material.name}"`, isModelMaterial(material.name ?? ''), 'is not one the engine draws: see docs/making-models.md');
  }
  const map = readMap();
  const { settings, ...brand } = readOffice();
  /** @type {any} */
  const office = { ...brand, models: versions, strings: readStrings(), roof: readRoof(), tour: readTour(), people };
  const theme = readTheme();
  office.panels = readPanels();
  for (const zone of map.zones ?? []) for (const block of zone.blocks ?? []) {
    if (block?.panel !== undefined && !Object.hasOwn(office.panels, block.panel)) problems.push(`map.json: block "${block.id}": panel "${block.panel}" is not in panels/`);
  }
  const brandFiles = readBrandFolder(directory, line => problems.push(line));
  const mark = ['mark.svg', 'mark.png'].map(name => BRAND_FILES[name].url).find(url => brandFiles[url]);
  if (mark) office.markUrl = mark;
  if (problems.length) throw new OfficeError(`The office folder ${directory} has mistakes:\n${problems.map(line => '  ' + line).join('\n')}`);
  if (office.caption === undefined) delete office.caption;
  return { office, map, settings: { ...settings, theme, brandFiles, modelFiles: models.files } };
}
