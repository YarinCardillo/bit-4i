import { Color, IcosahedronGeometry, InstancedMesh, MathUtils, Matrix4, MeshBasicMaterial } from 'three';

// Tall and small plants differ in their pot colour (grey, white), as on the cube version.
export const RULES = [
  { model: 'potted_plant_small', kind: 'plant', fields: { isTall: false } },
  { model: 'potted_plant', kind: 'plant' }
];

const BULB_GEOMETRY = new IcosahedronGeometry(0.026);
const BULB_PALETTE = ['#ffd386', '#ed9984', '#ffe8bd'].map(hex => new Color(hex));
const DAY_GAIN = 0.56;
const NIGHT_GAIN = 1.16;
const bulbGain = new Color().setScalar(DAY_GAIN);
export const CHRISTMAS_SPARK = 'tree_star';
const sparkMaterial = new MeshBasicMaterial({ name: CHRISTMAS_SPARK, toneMapped: false });
const sparkColour = new Color();
let sparkGain = 1;
// The bulbs sit on the eight broad faces of each bough skirt in christmas_tree.glb.
const TIER_FACES = 8;
const TIERS = [[0.263, 0.275], [0.453, 0.25], [0.643, 0.2]];

/** One diffuse source per bulb tier keeps dense trees within the cell budget. */
export function christmasTreeLightTiers() {
  return TIERS.map(([height], tier) => ({
    at: [0, height, 0],
    color: BULB_PALETTE[tier]
  }));
}

/** Gain shared by tree bulbs and their diffuse spill. */
export const christmasTreeGain = daylight => MathUtils.lerp(NIGHT_GAIN, DAY_GAIN, daylight);

/** Builds one self-lit batch of bulbs in the tree model's local coordinates. */
export function christmasTreeLights() {
  const material = new MeshBasicMaterial({ toneMapped: false });
  material.color = bulbGain;
  const bulbs = new InstancedMesh(BULB_GEOMETRY, material, TIERS.length * TIER_FACES);
  bulbs.userData.noOutline = true;
  const transform = new Matrix4();
  for (const [tier, [height, radius]] of TIERS.entries()) {
    const reach = radius * Math.cos(Math.PI / TIER_FACES);
    for (let face = 0; face < TIER_FACES; face++) {
      const angle = (face + 0.5) * 2 * Math.PI / TIER_FACES;
      const offset = (face % 2 === tier % 2 ? -1 : 1) * 0.012;
      const index = tier * TIER_FACES + face;
      bulbs.setMatrixAt(index, transform.makeTranslation(reach * Math.cos(angle), height + offset, reach * Math.sin(angle)));
      bulbs.setColorAt(index, BULB_PALETTE[(face + tier * 2) % BULB_PALETTE.length]);
    }
  }
  return bulbs;
}

/** Keep the SVG topper self-lit and use its base colour from the model. */
export function christmasSparkMaterial(colour) {
  sparkColour.copy(colour);
  sparkMaterial.color.copy(sparkColour).multiplyScalar(sparkGain);
  return sparkMaterial;
}

/** Update the tree lights on a map clock tick. */
export function setChristmasTreeDaylight(daylight) {
  bulbGain.setScalar(christmasTreeGain(daylight));
  sparkGain = MathUtils.lerp(NIGHT_GAIN, 1, daylight);
  sparkMaterial.color.copy(sparkColour).multiplyScalar(sparkGain);
}
