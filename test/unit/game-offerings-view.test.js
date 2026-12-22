// The offerings list shows each offering's words as text, never as markup.
import test from 'node:test';
import assert from 'node:assert/strict';

function fakeElement(tag) {
  return { tag, children: [], dataset: {}, style: {}, attrs: {}, className: '',
    setAttribute(key, value) { this.attrs[key] = value; }, addEventListener() {}, append(...nodes) { this.children.push(...nodes); } };
}

test('OfferingRow_HtmlInTheText_IsKeptAsAPlainTextNode', async () => {
  globalThis.document = { createElement: fakeElement };
  try {
    const { offeringRow } = await import('../../src/viewer/game-offerings.js');
    const markup = '<img src=x onerror=alert(1)> <b>hi</b>';
    const row = offeringRow({ seq: 7, at: 0, agentName: '<i>Pixel</i>', text: markup, outcome: { kind: 'silent', agents: ['a'], data: {} } },
      { line: () => 'silent', stamp: () => 'Sun 17:00', theme: { rounds: {} } });
    const nodes = [];
    const walk = node => { if (typeof node === 'string') nodes.push(node); else node.children.forEach(walk); };
    walk(row);
    assert.ok(nodes.includes(markup), 'the offering text is a string child, which the builder turns into a text node');
    assert.ok(nodes.includes('<i>Pixel</i>'));
    assert.equal(JSON.stringify(row).includes('innerHTML'), false);
  } finally { delete globalThis.document; }
});
