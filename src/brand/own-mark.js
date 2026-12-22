import { pageBrand } from '../ui/strings.js';

/**
 * An office with a mark of its own (brand/mark.svg or .png) shows it where the engine draws its dots.
 * @param {HTMLElement} host
 * @returns {boolean} true when the host now holds the office's picture
 */
export function placeOwnMark(host) {
  if (!pageBrand.markUrl) return false;
  const picture = document.createElement('img');
  Object.assign(picture, { src: pageBrand.markUrl, alt: '' });
  picture.style.cssText = 'display:block;width:100%;height:100%;object-fit:contain';
  host.replaceChildren(picture);
  return true;
}
