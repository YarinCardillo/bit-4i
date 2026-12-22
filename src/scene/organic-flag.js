// On by default; ?organic=0 brings the boxes back.
// Alone so the toon and outline shaders can read it without loading the materials.
const query = new URLSearchParams(globalThis.location?.search ?? '');
export const isOrganic = query.get('organic') !== '0';
