import * as THREE from 'three';
import type { EntityCategory } from '../../shared/types/index.ts';

export interface BotModelRig {
  root: THREE.Group;
  body: THREE.Group;
  head: THREE.Group;
  torso: THREE.Mesh;
  leftArm: THREE.Mesh;
  rightArm: THREE.Group;
  leftLeg: THREE.Mesh;
  rightLeg: THREE.Mesh;
  heldItemMesh: THREE.Mesh;
}

const SKIN_VARIANTS = ['kai', 'alex', 'ari', 'efe', 'makena'];
const skinTextureCache = new Map<string, THREE.Texture>();

function createDefaultSteveSkinTexture(): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 64;
  canvas.height = 64;
  const ctx = canvas.getContext('2d')!;

  // Head (skin, hair, face at u=8, v=8)
  ctx.fillStyle = '#3b2514';
  ctx.fillRect(0, 0, 32, 16);
  ctx.fillStyle = '#c89b78';
  ctx.fillRect(8, 8, 8, 8);
  ctx.fillStyle = '#3b2514';
  ctx.fillRect(8, 8, 8, 2);
  ctx.fillRect(8, 10, 1, 1);
  ctx.fillRect(15, 10, 1, 1);
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(9, 12, 1, 1);
  ctx.fillRect(14, 12, 1, 1);
  ctx.fillStyle = '#3b4fc4';
  ctx.fillRect(10, 12, 1, 1);
  ctx.fillRect(13, 12, 1, 1);
  ctx.fillStyle = '#a87454';
  ctx.fillRect(11, 13, 2, 1);
  ctx.fillStyle = '#6c3c27';
  ctx.fillRect(11, 14, 2, 1);

  // Torso (cyan shirt)
  ctx.fillStyle = '#169aa8';
  ctx.fillRect(16, 16, 24, 16);

  // Arms (sleeve + skin)
  ctx.fillStyle = '#c89b78';
  ctx.fillRect(40, 16, 16, 16);
  ctx.fillRect(32, 48, 16, 16);
  ctx.fillStyle = '#169aa8';
  ctx.fillRect(40, 16, 16, 6);
  ctx.fillRect(32, 48, 16, 6);

  // Legs (indigo pants + dark boots)
  ctx.fillStyle = '#2c3c8c';
  ctx.fillRect(0, 16, 16, 16);
  ctx.fillRect(16, 48, 16, 16);
  ctx.fillStyle = '#4b4e54';
  ctx.fillRect(0, 29, 16, 3);
  ctx.fillRect(16, 61, 16, 3);

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.flipY = false;
  tex.magFilter = THREE.NearestFilter;
  tex.minFilter = THREE.NearestFilter;
  tex.generateMipmaps = false;
  return tex;
}

const fallbackSkinTex = createDefaultSteveSkinTexture();

export function getDefaultPlayerSkinTexture(): THREE.CanvasTexture {
  return fallbackSkinTex;
}

function getPlayerSkinMaterial(playerName: string): THREE.MeshLambertMaterial {
  const clean = playerName || 'player';
  let hash = 0;
  for (let i = 0; i < clean.length; i++) {
    hash = (hash * 31 + clean.charCodeAt(i)) >>> 0;
  }
  const variant = SKIN_VARIANTS[hash % SKIN_VARIANTS.length];
  const url = `/mc-assets/textures/entity/player/wide/${variant}.png`;

  const mat = new THREE.MeshLambertMaterial({ map: fallbackSkinTex });

  const cached = skinTextureCache.get(url);
  if (cached) {
    mat.map = cached;
    mat.needsUpdate = true;
    return mat;
  }

  const loader = new THREE.TextureLoader();
  loader.load(
    url,
    (tex) => {
      tex.colorSpace = THREE.SRGBColorSpace;
      tex.flipY = false;
      tex.magFilter = THREE.NearestFilter;
      tex.minFilter = THREE.NearestFilter;
      tex.generateMipmaps = false;
      tex.needsUpdate = true;
      skinTextureCache.set(url, tex);
      mat.map = tex;
      mat.needsUpdate = true;
    },
    undefined,
    () => undefined
  );

  return mat;
}

/**
 * Maps a Three.js BoxGeometry onto a standard 64x64 Minecraft skin UV layout
 * (flipY = false). Face order in Three.js BoxGeometry: +X, -X, +Y, -Y, +Z, -Z.
 * Note: our character faces -Z (Mineflayer yaw=0 forward convention).
 */
export function createSkinBoxGeometry(
  sx: number,
  sy: number,
  sz: number,
  u: number,
  v: number,
  bw: number,
  bh: number,
  bd: number
): THREE.BoxGeometry {
  const geo = new THREE.BoxGeometry(sx, sy, sz);
  const uvAttr = geo.getAttribute('uv') as THREE.BufferAttribute;

  // [u0, v0, u1, v1] in 64x64 pixel coords for [+X, -X, +Y, -Y, +Z (back), -Z (front)]
  const rects: Array<[number, number, number, number]> = [
    [u + bd + bw, v + bd, u + bd + bw + bd, v + bd + bh], // +X (left)
    [u, v + bd, u + bd, v + bd + bh], // -X (right)
    [u + bd, v, u + bd + bw, v + bd], // +Y (top)
    [u + bd + bw, v, u + bd + bw + bw, v + bd], // -Y (bottom)
    [u + bd + bw + bd, v + bd, u + bd + bw + bd + bw, v + bd + bh], // +Z (back)
    [u + bd, v + bd, u + bd + bw, v + bd + bh], // -Z (front face)
  ];

  for (let face = 0; face < 6; face++) {
    const [x0, y0, x1, y1] = rects[face];
    const u0 = x0 / 64;
    const u1 = x1 / 64;
    const vTop = y0 / 64;
    const vBot = y1 / 64;

    for (let i = 0; i < 4; i++) {
      const idx = face * 4 + i;
      const origU = uvAttr.getX(idx);
      const origV = uvAttr.getY(idx);
      uvAttr.setXY(idx, origU > 0.5 ? u1 : u0, origV > 0.5 ? vTop : vBot);
    }
  }
  uvAttr.needsUpdate = true;
  return geo;
}

function createNameplateSprite(name: string): THREE.Sprite {
  const canvas = document.createElement('canvas');
  canvas.width = 256;
  canvas.height = 48;
  const ctx = canvas.getContext('2d')!;
  ctx.font = 'bold 24px monospace';
  const textWidth = Math.min(230, Math.max(80, ctx.measureText(name).width + 24));
  const rx = (256 - textWidth) / 2;
  ctx.fillStyle = 'rgba(0, 0, 0, 0.55)';
  ctx.fillRect(rx, 6, textWidth, 34);
  ctx.fillStyle = '#ffffff';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(name, 128, 24, 224);

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  const mat = new THREE.SpriteMaterial({ map: tex, transparent: true, depthTest: false });
  const sprite = new THREE.Sprite(mat);
  sprite.scale.set(1.6, 0.3, 1);
  sprite.position.set(0, 2.22, 0);
  sprite.renderOrder = 10;
  return sprite;
}

/**
 * Builds a classic Minecraft-proportioned player rig (total height: ~1.8 blocks)
 * with 64x64 Minecraft skin UVs and articulated body pivot for sneak/crouch, walk, jump, and arm-swing.
 */
export function createBotPlayerModel(playerName = 'MineAI_Unit01', useDefaultSkin = true): BotModelRig {
  const root = new THREE.Group();
  root.name = playerName;

  const body = new THREE.Group();
  root.add(body);

  const skinMat = useDefaultSkin
    ? new THREE.MeshLambertMaterial({ map: fallbackSkinTex })
    : getPlayerSkinMaterial(playerName);
  const toolMat = new THREE.MeshLambertMaterial({ vertexColors: true });

  // Legs (pivot at hip Y = 0.72)
  const leftLegGeo = createSkinBoxGeometry(0.24, 0.72, 0.24, 16, 48, 4, 12, 4);
  leftLegGeo.translate(0, -0.36, 0);
  const leftLeg = new THREE.Mesh(leftLegGeo, skinMat);
  leftLeg.position.set(-0.125, 0.72, 0);
  leftLeg.castShadow = true;
  body.add(leftLeg);

  const rightLegGeo = createSkinBoxGeometry(0.24, 0.72, 0.24, 0, 16, 4, 12, 4);
  rightLegGeo.translate(0, -0.36, 0);
  const rightLeg = new THREE.Mesh(rightLegGeo, skinMat);
  rightLeg.position.set(0.125, 0.72, 0);
  rightLeg.castShadow = true;
  body.add(rightLeg);

  // Torso (Y = 0.72 .. 1.40)
  const torsoGeo = createSkinBoxGeometry(0.5, 0.68, 0.26, 16, 16, 8, 12, 4);
  const torso = new THREE.Mesh(torsoGeo, skinMat);
  torso.position.set(0, 1.06, 0);
  torso.castShadow = true;
  body.add(torso);

  // Arms (pivot at shoulder Y = 1.36)
  const leftArmGeo = createSkinBoxGeometry(0.22, 0.66, 0.22, 32, 48, 4, 12, 4);
  leftArmGeo.translate(0, -0.26, 0);
  const leftArm = new THREE.Mesh(leftArmGeo, skinMat);
  leftArm.position.set(-0.37, 1.36, 0);
  leftArm.castShadow = true;
  body.add(leftArm);

  const rightArm = new THREE.Group();
  rightArm.position.set(0.37, 1.36, 0);
  const rightArmGeo = createSkinBoxGeometry(0.22, 0.66, 0.22, 40, 16, 4, 12, 4);
  rightArmGeo.translate(0, -0.26, 0);
  const rightArmMesh = new THREE.Mesh(rightArmGeo, skinMat);
  rightArmMesh.castShadow = true;
  rightArm.add(rightArmMesh);

  const heldItemMesh = new THREE.Mesh(new THREE.BoxGeometry(0.18, 0.18, 0.18), toolMat);
  heldItemMesh.position.set(0, -0.52, -0.2);
  heldItemMesh.rotation.set(0, Math.PI * 0.25, 0);
  heldItemMesh.visible = false;
  rightArm.add(heldItemMesh);
  body.add(rightArm);

  // Head group (pivot at neck Y = 1.40)
  const head = new THREE.Group();
  head.position.set(0, 1.4, 0);
  const headGeo = createSkinBoxGeometry(0.48, 0.48, 0.48, 0, 0, 8, 8, 8);
  const headMesh = new THREE.Mesh(headGeo, skinMat);
  headMesh.position.set(0, 0.24, 0);
  headMesh.castShadow = true;
  head.add(headMesh);
  body.add(head);

  return {
    root,
    body,
    head,
    torso,
    leftArm,
    rightArm,
    leftLeg,
    rightLeg,
    heldItemMesh,
  };
}

const CATEGORY_COLORS: Record<EntityCategory, number> = {
  player: 0x22c55e,
  hostile: 0x4ca64c,
  passive: 0xe6a8a8,
  villager: 0x7a4e32,
  item: 0xfacc15,
  projectile: 0xe5e7eb,
  vehicle: 0x9c6d3b,
  other: 0x9ca3af,
};

export function createEntityMesh(category: EntityCategory, entityName = ''): THREE.Group {
  if (category === 'player') {
    const rig = createBotPlayerModel(entityName || 'Player', false);
    const label = createNameplateSprite(entityName || 'Player');
    rig.root.add(label);
    rig.root.userData.legs = [rig.leftLeg, rig.rightLeg, rig.leftArm, rig.rightArm];
    rig.root.userData.head = rig.head;
    return rig.root;
  }

  const group = new THREE.Group();
  const lower = entityName.toLowerCase();

  let primaryColor = CATEGORY_COLORS[category] ?? 0x9ca3af;
  let secondaryColor = 0x1e293b;

  if (lower.includes('creeper')) {
    primaryColor = 0x48b849;
    secondaryColor = 0x111111;
  } else if (lower.includes('skeleton')) {
    primaryColor = 0xd6d6d6;
    secondaryColor = 0x454545;
  } else if (lower.includes('zombie')) {
    primaryColor = 0x52884b;
    secondaryColor = 0x1f8fa0;
  } else if (lower.includes('cow')) {
    primaryColor = 0x5c3e2a;
    secondaryColor = 0xdedede;
  } else if (lower.includes('sheep')) {
    primaryColor = 0xf2f2f2;
    secondaryColor = 0xd4a88c;
  } else if (lower.includes('pig')) {
    primaryColor = 0xf29ca8;
    secondaryColor = 0xd46f7d;
  } else if (lower.includes('chicken')) {
    primaryColor = 0xfafafa;
    secondaryColor = 0xe89c24;
  } else if (lower.includes('wolf')) {
    primaryColor = 0xd6d9de;
    secondaryColor = 0x525866;
  }

  const mat = new THREE.MeshLambertMaterial({ color: primaryColor });
  const accentMat = new THREE.MeshLambertMaterial({ color: secondaryColor });

  if (category === 'item') {
    const cube = new THREE.Mesh(new THREE.BoxGeometry(0.28, 0.28, 0.28), mat);
    cube.position.y = 0.24;
    cube.castShadow = true;
    group.add(cube);
    return group;
  }

  if (category === 'passive') {
    const body = new THREE.Mesh(new THREE.BoxGeometry(0.62, 0.5, 0.92), mat);
    body.position.y = 0.62;
    body.castShadow = true;
    group.add(body);

    const head = new THREE.Mesh(new THREE.BoxGeometry(0.4, 0.4, 0.4), accentMat);
    head.position.set(0, 0.88, -0.52);
    head.castShadow = true;
    group.add(head);

    const legGeo = new THREE.BoxGeometry(0.18, 0.38, 0.18);
    legGeo.translate(0, -0.19, 0);
    const legs: THREE.Mesh[] = [];
    for (const [lx, lz] of [
      [-0.2, -0.3],
      [0.2, -0.3],
      [-0.2, 0.3],
      [0.2, 0.3],
    ]) {
      const leg = new THREE.Mesh(legGeo, accentMat);
      leg.position.set(lx, 0.38, lz);
      leg.castShadow = true;
      group.add(leg);
      legs.push(leg);
    }
    group.userData.legs = legs;
    return group;
  }

  // Humanoid mob silhouette
  const legGeo = new THREE.BoxGeometry(0.22, 0.7, 0.22);
  legGeo.translate(0, -0.35, 0);
  const leftLeg = new THREE.Mesh(legGeo, accentMat);
  leftLeg.position.set(-0.12, 0.7, 0);
  leftLeg.castShadow = true;
  group.add(leftLeg);

  const rightLeg = new THREE.Mesh(legGeo, accentMat);
  rightLeg.position.set(0.12, 0.7, 0);
  rightLeg.castShadow = true;
  group.add(rightLeg);

  const torso = new THREE.Mesh(new THREE.BoxGeometry(0.5, 0.68, 0.26), mat);
  torso.position.y = 1.04;
  torso.castShadow = true;
  group.add(torso);

  const armGeo = new THREE.BoxGeometry(0.2, 0.64, 0.2);
  armGeo.translate(0, -0.26, 0);
  const leftArm = new THREE.Mesh(armGeo, mat);
  leftArm.position.set(-0.36, 1.34, 0);
  group.add(leftArm);
  const rightArm = new THREE.Mesh(armGeo, mat);
  rightArm.position.set(0.36, 1.34, 0);
  group.add(rightArm);

  const head = new THREE.Mesh(new THREE.BoxGeometry(0.46, 0.46, 0.46), mat);
  head.position.y = 1.61;
  head.castShadow = true;
  group.add(head);

  const leftEye = new THREE.Mesh(new THREE.BoxGeometry(0.1, 0.1, 0.04), accentMat);
  leftEye.position.set(-0.1, 1.64, -0.23);
  group.add(leftEye);
  const rightEye = new THREE.Mesh(new THREE.BoxGeometry(0.1, 0.1, 0.04), accentMat);
  rightEye.position.set(0.1, 1.64, -0.23);
  group.add(rightEye);

  group.userData.legs = [leftLeg, rightLeg, leftArm, rightArm];
  return group;
}
