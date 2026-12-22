// Comments pinned to spots of the map: the pins over the canvas, the list, a thread with
// replies, and the flow to drop a new one. The person writes them; the agent reads and answers them
// through the same server (see README, "Comments").
import * as THREE from 'three';
import { h, setChildren, timeAgo } from '../ui/dom.js';
import { icon } from '../ui/icons.js';
import { openSheet, openSheetKey, closeSheet } from '../ui/sheet.js';
import { segmented } from '../ui/controls.js';
import { toast } from '../ui/toast.js';
import { text as labelText } from '../ui/strings.js';
import { commentName } from '../shared/comment-author.js';

const NAME_KEY = 'bit-4i.commentAuthor';
const authorLabel = ({ role, author }) => role === 'assistant' && author === 'assistant' ? labelText('commentAssistant') : author;
const isAssistantLast = (c) => c.status === 'open' && (c.replies.at(-1) ?? c).role === 'assistant';

/**
 * @param {any} viewer
 * @param {ReturnType<typeof import('./api.js').createApi>} api
 * @param {object} hooks
 * @param {(isYourTurn: boolean) => void} hooks.onYourTurn true while the agent answered an open comment last
 * @param {(label: string|null) => string|null} [hooks.labelOf] block label for an entry id
 */
export function createComments(viewer, api, { onYourTurn, labelOf }) {
  let comments = [];
  let filter = 'open';
  let draftPin = null; // { pos, entryId } while writing a new comment
  let composer = null;
  let pendingWrites = 0;

  async function write(save) {
    pendingWrites++;
    try { return await save(); } finally { pendingWrites--; }
  }

  let savedName;
  try { savedName = commentName(localStorage.getItem(NAME_KEY)); } catch { /* Storage is optional. */ }

  function nameField() {
    if (savedName) return null;
    const label = labelText('commentName');
    return h('input', { class: 'text-input', placeholder: label, 'aria-label': label, autocomplete: 'nickname' });
  }

  function authorOf(field) {
    if (savedName) return savedName;
    const name = commentName(field.value);
    if (!name) {
      field.focus();
      toast(labelText('invalidCommentName'));
      return null;
    }
    savedName = name;
    try { localStorage.setItem(NAME_KEY, name); } catch { /* Keep it for this session. */ }
    field.remove();
    return name;
  }

  const layer = h('div', { class: 'comment-pins' });
  document.getElementById('overlay-root').append(layer);
  const pinEls = new Map();

  const numberOf = (c) => comments.indexOf(c) + 1;
  const openOnes = () => comments.filter((c) => c.status === 'open');

  function renderPins() {
    const shown = new Set();
    for (const c of comments) {
      if (c.status !== 'open' && openSheetKey() !== `thread:${c.id}`) continue;
      shown.add(c.id);
      if (!pinEls.has(c.id)) {
        const el = h('button', { class: 'comment-pin', type: 'button', 'aria-label': labelText('commentNumber').replace('{number}', numberOf(c)), onClick: () => openThread(c.id) });
        layer.append(el);
        pinEls.set(c.id, el);
      }
      const el = pinEls.get(c.id);
      el.textContent = String(numberOf(c));
      el.classList.toggle('is-resolved', c.status !== 'open');
      el.classList.toggle('is-assistant', isAssistantLast(c));
    }
    for (const [id, el] of pinEls) if (!shown.has(id)) { el.remove(); pinEls.delete(id); }
    if (draftPin && !pinEls.has('draft')) {
      const el = h('div', { class: 'comment-pin is-draft' }, '+');
      layer.append(el);
      pinEls.set('draft', el);
    } else if (!draftPin && pinEls.has('draft')) {
      pinEls.get('draft').remove();
      pinEls.delete('draft');
    }
  }

  const tmp = new THREE.Vector3();
  viewer.events.addEventListener('frame', () => {
    for (const [id, el] of pinEls) {
      const pos = id === 'draft' ? draftPin?.pos : comments.find((c) => c.id === id)?.pos;
      if (!pos) continue;
      const s = viewer.toScreen(tmp.fromArray(pos));
      el.hidden = !s.visible;
      el.style.transform = `translate(${Math.round(s.x)}px, ${Math.round(s.y)}px) translate(-50%, calc(-100% - var(--stem)))`;
    }
  });

  async function reload() {
    try {
      comments = await api.getComments();
    } catch {
      return;
    }
    renderPins();
    onYourTurn(openOnes().some(isAssistantLast));
    const key = openSheetKey();
    if (key === 'comments') openList();
    else if (key?.startsWith('thread:')) {
      const id = key.slice('thread:'.length);
      if (comments.some((c) => c.id === id) && !document.activeElement?.closest('[data-sheet^="thread:"]')) openThread(id);
    }
  }

  function flyTo(c) {
    const target = new THREE.Vector3().fromArray(c.pos);
    const offset = viewer.rig.camera.position.clone().sub(viewer.rig.controls.target).setLength(18);
    viewer.rig.glideTo(target.clone().add(offset), target, 2.2, 0.6);
  }

  function row(c) {
    const last = c.replies.at(-1);
    return h('button', { class: 'list-row comment-row', type: 'button', onClick: () => { flyTo(c); openThread(c.id); } },
      h('span', { class: `pin-dot${c.status !== 'open' ? ' is-resolved' : ''}` }, numberOf(c)),
      h('span', { class: 'list-row-main' },
        h('span', { class: 'list-row-text clamp-2' }, c.text),
        h('span', { class: 'list-row-meta' },
          `${authorLabel(c)}, ${timeAgo(c.createdAt)}`,
          c.replies.length ? `, ${c.replies.length === 1 ? labelText('repliesOne') : labelText('repliesMany').replace('{count}', c.replies.length)}` : '',
          last ? `, ${labelText('lastFrom').replace('{author}', authorLabel(last))}` : '')));
  }

  function openList() {
    const open = openOnes();
    const resolved = comments.filter((c) => c.status !== 'open');
    const list = h('div', { class: 'rows' });
    const fill = () => {
      const items = filter === 'open' ? open : resolved;
      setChildren(list, items.length ? items.map(row) : h('p', { class: 'empty' }, filter === 'open'
        ? labelText('commentsEmptyOpen')
        : labelText('commentsEmptyResolved')));
    };
    fill();
    const tabs = segmented(labelText('commentsFilter'), [['open', labelText('commentsOpenCount').replace('{count}', open.length)], ['resolved', labelText('commentsResolvedCount').replace('{count}', resolved.length)]], filter, (v) => { filter = v; fill(); });
    openSheet({ key: 'comments', title: labelText('modeComments'), body: [tabs, list] });
  }

  function message(entry) {
    return h('div', { class: `message${entry.role === 'assistant' ? ' is-assistant' : ''}` },
      h('div', { class: 'message-meta' }, `${authorLabel(entry)}, ${timeAgo(entry.createdAt)}`),
      h('p', { class: 'message-text' }, entry.text));
  }

  function openThread(id) {
    const c = comments.find((x) => x.id === id);
    if (!c) return;
    const label = c.entryId ? labelOf?.(c.entryId) : null;
    const name = nameField();
    const reply = h('textarea', { class: 'text-area', rows: 2, placeholder: labelText('replyPlaceholder'), 'aria-label': labelText('replyLabel'), maxlength: 4000 });
    composer = reply;
    const send = h('button', { class: 'icon-btn is-primary', type: 'button', 'aria-label': labelText('replySend'), onClick: async () => {
      const text = reply.value.trim();
      if (!text) return;
      const author = authorOf(name);
      if (!author) return;
      send.disabled = true;
      try {
        await write(() => api.reply(c.id, { author, text }));
        reply.value = '';
        await reload();
      } catch (e) {
        toast(labelText('replyFailed').replace('{error}', e.message));
      } finally {
        send.disabled = false;
      }
    } }, icon('send', 18));
    const isOpen = c.status === 'open';
    const toggle = h('button', { class: 'btn', type: 'button', onClick: async () => {
      const author = authorOf(name);
      if (!author) return;
      try {
        await write(() => api.patchComment(c.id, { author, status: isOpen ? 'resolved' : 'open' }));
        if (isOpen) closeSheet();
        await reload();
        toast(labelText(isOpen ? 'commentResolved' : 'commentReopened'));
      } catch (e) {
        toast(labelText('commentNotSaved').replace('{error}', e.message));
      }
    } }, icon(isOpen ? 'check' : 'comment', 16), labelText(isOpen ? 'commentResolve' : 'commentReopen'));
    const del = h('button', { class: 'btn is-danger', type: 'button', onClick: async () => {
      if (!window.confirm(labelText('commentDeleteConfirm'))) return;
      try {
        await write(() => api.deleteComment(c.id));
        closeSheet();
        await reload();
      } catch (e) {
        toast(labelText('commentNotDeleted').replace('{error}', e.message));
      }
    } }, icon('trash', 16), labelText('remove'));

    openSheet({
      key: `thread:${c.id}`,
      title: labelText('commentNumber').replace('{number}', numberOf(c)),
      body: [
        label ? h('div', { class: 'meta-line' }, labelText('commentNear').replace('{label}', label)) : null,
        h('div', { class: 'thread' }, message(c), c.replies.map(message)),
        h('div', { class: 'sheet-actions' }, toggle, h('button', { class: 'btn', type: 'button', onClick: () => flyTo(c) }, icon('locate', 16), labelText('show')), del)
      ],
      footer: h('div', { class: 'reply-form' }, name, h('div', { class: 'composer' }, reply, send)),
      onClose: renderPins
    });
    renderPins();
  }

  /** Starts a new comment at a point of the map: shows the pin and the writing sheet. */
  function startDraft(point, block) {
    draftPin = { pos: point.toArray().map((n) => Math.round(n * 1000) / 1000), entryId: block?.userData.id ?? null };
    renderPins();
    const name = nameField();
    const text = h('textarea', { class: 'text-area', rows: 3, placeholder: labelText('commentPlaceholder'), 'aria-label': labelText('commentOne'), maxlength: 4000 });
    composer = text;
    const send = h('button', { class: 'btn is-primary', type: 'button', onClick: async () => {
      const value = text.value.trim();
      if (!value) { text.focus(); return; }
      const author = authorOf(name);
      if (!author) return;
      send.disabled = true;
      try {
        await write(() => api.addComment({ author, text: value, ...draftPin }));
        draftPin = null;
        text.value = '';
        closeSheet({ silent: true });
        await reload();
        toast(labelText('commentSaved'));
      } catch (e) {
        send.disabled = false;
        toast(labelText('commentSaveFailed').replace('{error}', e.message));
      }
    } }, icon('send', 16), labelText('commentSave'));
    const near = block ? h('div', { class: 'meta-line' }, labelText('commentNear').replace('{label}', block.userData.label)) : null;
    openSheet({
      key: 'new-comment', title: labelText('commentNew'), body: [near, name, text], footer: send, focus: 'input, textarea',
      onClose: () => { draftPin = null; renderPins(); }
    });
  }

  return {
    reload, openList, openThread, startDraft,
    get openCount() { return openOnes().length; },
    get hasUnsavedChanges() {
      return pendingWrites > 0 || Boolean(composer?.isConnected && !composer.closest('[inert]') && composer.value.trim());
    }
  };
}
