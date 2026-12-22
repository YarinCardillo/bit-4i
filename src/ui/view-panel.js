// The "View" panel (camera, light, pixel size, overlays), the info card
// of a tour stop and the tour pins drawn over the map.
import { getOffice } from '../shared/office.js';
import { SOURCE_URL } from '../shared/source.js';
import { h, setChildren } from './dom.js';
import { icon } from './icons.js';
import { openSheet, openSheetKey } from './sheet.js';
import { segmented, switchRow, group, hourSlider, saturationSlider } from './controls.js';
import { LANGUAGE, setLanguage, text } from './strings.js';

const CLOCK_LIGHT = () => [['auto', text('realTime')], ['day', text('day')], ['night', text('night')]];
const LANGUAGES = [['it', 'IT'], ['en', 'EN']];

/**
 * @param {ReturnType<typeof import('../viewer/viewer.js').createViewer>} viewer
 * @param {{ hasUnsavedWork?: () => boolean, adminLink?: boolean, guide?: { isAvailable: () => boolean, open: () => void } }} [options]
 */
export function createViewPanel(viewer, { hasUnsavedWork = () => false, adminLink = false, guide = undefined } = {}) {
  const { tour, rig } = viewer;

  // ---- tour info card ----
  const { hasTour } = viewer;
  const card = h('div', { class: 'info-card', hidden: true, role: 'status' });
  document.getElementById('overlay-root').append(card);
  function renderCard() {
    const stop = tour.stops[tour.index];
    card.hidden = !stop || !hasTour;
    if (card.hidden) return;
    setChildren(card,
      h('div', { class: 'info-card-head' },
        h('span', { class: 'info-ts' }, stop.ts),
        h('span', { class: 'info-title' }, stop.title),
        h('button', { class: 'icon-btn small', 'aria-label': text('close'), onClick: () => tour.clearFocus() }, icon('close', 16))),
      h('p', { class: 'info-desc' }, stop.desc));
  }

  // ---- tour pins over the map ----
  const pinsLayer = h('div', { class: 'tour-pins' });
  document.getElementById('overlay-root').append(pinsLayer);
  const pins = !hasTour ? [] : tour.stops.map((stop, i) => {
    const el = h('button', { class: 'tour-pin', type: 'button', onClick: () => tour.focusStop(i) }, h('span', { class: 'tour-pin-ts' }, stop.ts), stop.title);
    pinsLayer.append(el);
    return el;
  });
  if (hasTour) viewer.events.addEventListener('frame', () => {
    pinsLayer.hidden = !viewer.pinsVisible;
    if (!viewer.pinsVisible) return;
    tour.stops.forEach((stop, i) => {
      const s = viewer.toScreen(stop.pinPos);
      pins[i].hidden = !s.visible;
      pins[i].style.transform = `translate(${Math.round(s.x)}px, ${Math.round(s.y)}px) translate(-50%, calc(-100% - var(--stem)))`;
      pins[i].classList.toggle('is-active', i === tour.index);
    });
  });

  // The hour the map shows, in office time, for the slider.
  const officeHour = new Intl.DateTimeFormat(LANGUAGE, { timeZone: getOffice().timeZone, hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });
  const shownHour = () => (viewer.clockState ? officeHour.format(viewer.clockState.time) : '12:00');

  // ---- the panel ----
  let controls = null;
  function build() {
    controls = {
      light: segmented(text('light'), CLOCK_LIGHT(), viewer.lightMode, viewer.setLightMode),
      hour: hourSlider(text('shownHour'), shownHour(), viewer.setLightMode),
      saturation: saturationSlider(text('saturationLabel'), viewer.saturation, viewer.setSaturation),
      pixels: h('div', { class: 'sheet-actions' },
        h('button', { type: 'button', class: 'btn', onClick: () => rig.zoom(-1) }, text('zoomOut')),
        h('button', { type: 'button', class: 'btn', onClick: () => rig.zoom(1) }, text('zoomIn'))),
      trail: switchRow(text('tourTrail'), viewer.isTrailVisible, (v) => viewer.setTrailVisible(v)),
      pins: switchRow(text('tourStops'), viewer.pinsVisible, (v) => viewer.setPinsVisible(v))
    };
    return [
      group(text('camera'), h('button', { class: 'btn', type: 'button', onClick: () => tour.focusOverview() }, icon('home', 16), text('overview'))),
      group(text('light'), controls.light, controls.hour, controls.saturation),
      group(text('zoom'), controls.pixels),
      hasTour && group(text('show'), h('div', { class: 'rows' }, controls.trail, controls.pins)),
      group(text('language'), languageSelector),
      // The game's guide, for a signed-in player: the game says whether there is one.
      guide?.isAvailable() && group(null, h('button', { class: 'btn', type: 'button', onClick: guide.open }, icon('help', 16), text('guide'))),
      // Opened from the admin listener: the way back to its menu, asking first when edits are not saved.
      adminLink && group(text('adminBack'), h('a', { class: 'btn', href: '/admin', onClick: (e) => { if (hasUnsavedWork() && !confirm(text('unsavedLeave'))) e.preventDefault(); } }, icon('home', 16), text('adminBack')))
    ];
  }

  // Changing the language reloads the page: ask first when edits are not saved yet, and show the real language if it did not change.
  const languageSelector = segmented(text('language'), LANGUAGES, LANGUAGE, (v) => {
    if ((hasUnsavedWork() && !confirm(text('unsavedReload'))) || !setLanguage(v)) languageSelector.set(LANGUAGE);
  });

  viewer.events.addEventListener('viewchange', () => {
    if (!controls || openSheetKey() !== 'view') return;
    controls.light.set(viewer.lightMode);
    controls.hour.set(shownHour());
    controls.saturation.set(viewer.saturation);
    controls.trail.set(viewer.isTrailVisible);
    controls.pins.set(viewer.pinsVisible);
  });
  viewer.events.addEventListener('tourchange', renderCard);

  return {
    open() {
      const footer = h('div', { class: 'view-credits' }, viewer.lightMode ? h('small', {}, text('weatherCredit')) : null,
        h('a', { class: 'icon-btn', href: SOURCE_URL, target: '_blank', rel: 'noopener', title: text('sourceCode'), 'aria-label': text('sourceCode') }, icon('github')));
      openSheet({ key: 'view', title: text('view'), body: build(), footer });
    }
  };
}
