// A crowd person who plays one clip at full weight is written from matrices kept per model, clip and held step:
// the same bones as the mixer makes, without the mixer. The held steps divide a clip evenly, so they are few and the loop closes.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { MeshBasicMaterial } from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { createHuman } from '../../src/viewer/human.js';

const gltf = await new GLTFLoader().parseAsync(Uint8Array.from(readFileSync(new URL('../../public/models/organico/person_stocky.glb', import.meta.url))).buffer, '');
const material = new MeshBasicMaterial();
const STATES = [[null, 'sit'], [{ activity: 'standing', seated: 0 }, 'idle'], [{ activity: 'walking', seated: 0 }, 'walk']];
const SPOTS = [[12, -7, 0.4], [-3.5, 20, 2.9]];

test('Human_OneClipAtFullWeight_HasTheBoneMatricesOfTheMixerAndSkipsIt', () => {
  const reference = createHuman({ gltf, material, name: 'reference' }), kept = createHuman({ gltf, material, name: 'kept', crowd: { add() {}, touch() {} } });
  assert.ok(kept.skeleton.bones.includes(kept.hand), 'a mug reads the hand bone');
  let updates = 0;
  const update = kept.mixer.update.bind(kept.mixer);
  kept.mixer.update = time => { updates++; return update(time); };
  for (const [state, name] of STATES) {
    for (let step = 0; step < 5; step++) for (const human of [reference, kept]) human.pose(state, 0); // the fade to the clip is done
    for (const held of [0, 0.1, 0.2, 0.7, 1.3, 2.4]) {
      for (const [x, z, turn] of SPOTS) {
        for (const human of [reference, kept]) human.root.position.set(x, 0.2, z), human.root.rotation.y = turn;
        reference.pose(state, held);
        reference.root.updateMatrixWorld(true);
        kept.pose(state, held);
        kept.settle();
        const before = updates;
        kept.pose(state, held);
        kept.settle();
        assert.equal(updates, before, `${name} at ${held}: asked again, the mixer is left alone`);
        reference.skeleton.bones.forEach((bone, i) => {
          bone.matrixWorld.elements.forEach((value, k) => assert.ok(Math.abs(value - kept.skeleton.bones[i].matrixWorld.elements[k]) < 1e-5, `${name} at ${held}, bone ${bone.name}`));
        });
      }
    }
  }
});

test('Human_ABlendBetweenClips_KeepsTheMixer', () => {
  const human = createHuman({ gltf, material, name: 'blend', crowd: { add() {}, touch() {} } });
  human.pose(null, 0.2);
  human.settle();
  let updates = 0;
  const update = human.mixer.update.bind(human.mixer);
  human.mixer.update = time => { updates++; return update(time); };
  human.pose({ activity: 'walking', seated: 0 }, 0.2);
  assert.equal(updates, 1, 'a quarter of the walk is not one clip at full weight');
});

test('Human_AWholeDayOfHeldSteps_KeepsAFixedNumberOfPosesThatCloseTheLoop', () => {
  const human = createHuman({ gltf: { ...gltf }, material, name: 'day', crowd: { add() {}, touch() {} } });
  let updates = 0;
  const update = human.mixer.update.bind(human.mixer);
  human.mixer.update = time => { updates++; return update(time); };
  for (const [state, name] of STATES) {
    for (let step = 0; step < 5; step++) human.pose(state, 0);
    updates = 0;
    const { duration } = human.actions[name].getClip(), times = new Set();
    for (let tick = 0; tick < 864_000; tick += 1) { // ten a second
      const before = updates;
      human.pose(state, tick / 10);
      if (updates > before) times.add(human.actions[name].time);
      if (updates > before) human.settle();
    }
    assert.ok(updates <= Math.ceil(duration * 10), `${updates} poses of ${name} (${duration.toFixed(2)} s)`);
    const steps = [...times].sort((a, b) => a - b), gaps = steps.map((time, i) => (steps[i + 1] ?? duration) - time);
    assert.ok(Math.max(...gaps) - Math.min(...gaps) < 1e-6, `${name}: the last step to the first is as long as the others`);
  }
});

test('HumanPose_TheFirstOfAll_IsThereAtOnceWithoutRisingFromAChair', () => {
  const [first, later] = ['first', 'later'].map(name => createHuman({ gltf, material, name }));
  first.pose({ activity: 'standing', seated: 0 }, 0);
  for (let i = 0; i < 6; i++) later.pose({ activity: 'standing', seated: 0 }, 0);
  for (const clip of ['sit', 'idle']) assert.equal(first.actions[clip].getEffectiveWeight(), later.actions[clip].getEffectiveWeight(), clip);
});
