import { onOffice } from './office.js';

/** Where the office's sun and weather are, unless the server's own settings say otherwise. */
export let OFFICE_LOCATION = { lat: 0, lon: 0 };
onOffice(({ location }) => { OFFICE_LOCATION = location; });

const formatterFor = timeZone => new Intl.DateTimeFormat('sv-SE', {
  timeZone, year: 'numeric', month: '2-digit', day: '2-digit',
  hour: '2-digit', minute: '2-digit', hourCycle: 'h23'
});
let officeTime = formatterFor('UTC');
let lastMinute = NaN, lastCivil = '';
onOffice(({ timeZone }) => { officeTime = formatterFor(timeZone ?? 'UTC'); lastMinute = NaN; });
/** Office-local date and minute in ISO order, including daylight saving time. The last answer is kept: a map asks for the same minute many times a frame. */
export function civilMinute(time) {
  const minute = Math.floor(+time / 60_000);
  if (minute !== lastMinute) {
    lastCivil = officeTime.format(time).replace(' ', 'T');
    lastMinute = minute;
  }
  return lastCivil;
}
