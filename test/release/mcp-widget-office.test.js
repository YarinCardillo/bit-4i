import { test } from 'node:test';
import assert from 'node:assert/strict';
import { OrthographicCamera, Vector3 } from 'three';
import '../support/office.js';
import { SHRINE_POINT } from '../../server/map-roles.js';
import { MAP_VIEW_DIRECTION } from '../../src/shared/map-view.js';
import { widgetResource } from '../../server/mcp-widget.js';
import { officeSnapshot, officeInputHash } from '../../server/widget-office.js';

test('Release_EmbedsTheOfficePngFromTheCurrentGameInputs', () => {
  const snapshot = officeSnapshot();
  assert.ok(snapshot, 'The release is missing the rendered office');
  assert.equal(snapshot.inputHash, officeInputHash(), 'Game inputs changed. Render the office again.');
  const image = Buffer.from(snapshot.png, 'base64');
  assert.equal(image.subarray(0, 8).toString('hex'), '89504e470d0a1a0a');
  assert.equal(image.readUInt32BE(16), snapshot.width);
  assert.equal(image.readUInt32BE(20), snapshot.height);
  const { text } = widgetResource({ instance: { theme: {} } });
  assert.ok(text.includes('data:image/png;base64,' + snapshot.png));
  assert.ok(Buffer.byteLength(text) < 300_000, 'The MCP resource must stay below 300 kB');
});

test('OfficeSnapshot_IncludesTheShrineWithRoomForTheCloseView', () => {
  const { width, height, density, target } = officeSnapshot();
  const halfWidth = width / (2 * density), halfHeight = height / (2 * density);
  const camera = new OrthographicCamera(-halfWidth, halfWidth, halfHeight, -halfHeight);
  const centre = new Vector3(...target);
  camera.position.copy(centre).add(new Vector3(...MAP_VIEW_DIRECTION));
  camera.lookAt(centre);
  camera.updateMatrixWorld();
  const shrine = new Vector3(SHRINE_POINT.x, 1.6, SHRINE_POINT.z).project(camera);
  // The card's tallest close view is 160 art pixels high at 20 pixels per metre.
  const closeHalfHeight = 4;
  assert.ok(Math.abs(shrine.y) * halfHeight + closeHalfHeight < halfHeight, 'The shrine close-up must fit the PNG');
});
