// On by default; ?organico=0 brings the boxes back.
// Alone so the toon and outline shaders can read it without loading the materials.
const query = new URLSearchParams(globalThis.location?.search ?? '');
export const isOrganic = query.get('organico') !== '0';
