// An office that brings a model of its own for the receptionist: here one of the engine's people, given a cigarette.
import { readFileSync } from 'node:fs';
import { Object3D } from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import people from '../../src/data/people.json' with { type: 'json' };
import { modelFile, office } from '../support/office.js';
import { setOffice } from '../../src/shared/office.js';

const NAME = 'person_ponytail';
const model = { name: NAME, ...people.ponytail, smoke: { seconds: 12, draw: [2, 3], exhale: [3.8, 5.3] } };
office.people.receptionist.model = model;
setOffice(office);
const { receptionistTests } = await import('../support/receptionist-tests.js');

receptionistTests(async () => {
  const gltf = await new GLTFLoader().parseAsync(Uint8Array.from(readFileSync(modelFile(NAME))).buffer, '');
  const smoke = gltf.animations.find(({ name }) => name === 'idle').clone();
  smoke.name = 'smoke';
  for (const [bone, name] of [['hand_r', 'cigarette'], ['Head', 'mouth']]) gltf.scene.getObjectByName(bone).add(Object.assign(new Object3D(), { name }));
  return { ...gltf, animations: [...gltf.animations, smoke] };
});
