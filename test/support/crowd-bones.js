/** The bone of a crowd's person: the scene holds only the root of each person, the bones are in the crowd's mesh (crowd.js). */
export const boneOf = (scene, crowd, person, name) => scene.getObjectByName(crowd).skeleton.bones.find(bone => {
  if (bone.name !== name) return false;
  while (bone.parent && bone !== person) bone = bone.parent;
  return bone === person;
});
