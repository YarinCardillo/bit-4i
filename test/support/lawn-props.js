// An office with models placed on its lawn: the invented one has none.
import { office } from './office.js';
import { setOffice } from '../../src/shared/office.js';

const prop = (model, x, z) => ({ model, at: [x, 0, z], rotY: 0.7, scale: 1.2 });
setOffice({ ...office, roof: { ...office.roof, lawnProps: [prop('rock_1', 7, 9), prop('ruin_pillar', 9.6, 8.6), prop('tree_1', 12, 9.4), prop('bush', 10.6, 10.4)] } });
