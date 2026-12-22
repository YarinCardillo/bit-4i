// The office this page or server shows: the files of the office folder (server/office.js), set once at the start and
// before anything is drawn. Every module takes the office's own places and people from here, never from an import.

/** Where a page without a server finds the folder: Vite's own server answers it (vite.config.js). */
export const LOCAL_OFFICE = '/office-folder.json';
/** Where the models of the office's models/ folder answer, from the page's address. */
export const OFFICE_MODELS = 'models/office/';

/** An office with a map alone: no roof, no elevator, no tour, nobody with a role. */
export const EMPTY_OFFICE = {
  name: '', timeZone: 'UTC', location: { lat: 0, lon: 0 }, bannerWords: [], cardCamera: [0, 0, 0], models: {}, roof: {}, tour: { trail: [], stops: [], titlesEn: {}, wideShots: [] },
  people: { colleagues: [], colleagueStops: [], hidden: [], cleaner: { round: [], lunch: [] }, drone: { loops: [] }, stops: {} }
};

/** @type {any} */
let office = EMPTY_OFFICE;
const followers = [];

export const getOffice = () => office;

/** The office's own models a block can name: all of models/ but its receptionist. An older server's office has none. */
export const officeFurniture = ({ models = {}, people } = office) => Object.keys(models).filter(name => name !== people.receptionist?.model?.name);

/** @param {any} next the `office` of loadOffice (server/office.js) */
export function setOffice(next) {
  office = next;
  for (const follow of followers) follow(next);
}

/**
 * For a module whose exported values come from the office: runs now and again when the office is set, in import order,
 * so a value never outlives the office it was made from.
 * @param {(office: any) => void} follow
 */
export function onOffice(follow) {
  followers.push(follow);
  follow(office);
}
