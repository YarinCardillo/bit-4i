// The office folder of this repository, set as the page and the server set it: import it in a test of anything that asks for the office's places or people.
import { Temporal } from '@js-temporal/polyfill';
import { loadOffice } from '../../server/office.js';
import { LOCAL_OFFICE, OFFICE_MODELS, setOffice } from '../../src/shared/office.js';

export const { office, map, settings } = loadOffice();
setOffice(office);

/** The instant the office's clock shows this hour, 'HH:MM' or 'HH:MM:SS'. */
export const officeTime = (clock, date) => new Date(Temporal.PlainDateTime.from(`${date}T${clock}`).toZonedDateTime(office.timeZone).epochMilliseconds);

/** The file of a model by name: the office's own, else the engine's. */
export const modelFile = name => settings.modelFiles[`/${OFFICE_MODELS}${name}.glb`] ?? new URL(`../../public/models/organico/${name}.glb`, import.meta.url);

/** For a page whose /api/map is replaced by a 404: it finds the folder and its models as if Vite served them. */
export async function routeOffice(page) {
  await page.route('**' + LOCAL_OFFICE, route => route.fulfill({ json: { office, map } }));
  await page.route(`**/${OFFICE_MODELS}*.glb*`, route => route.fulfill({ path: settings.modelFiles[new URL(route.request().url()).pathname], contentType: 'model/gltf-binary' }));
}
