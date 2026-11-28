import React, { useEffect, useMemo, useRef, useState } from 'react';
import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import {
  Crosshair,
  Eye,
  Gamepad2,
  Grid,
  MapPin,
  RotateCcw,
  Video,
  Layers,
  Compass,
} from 'lucide-react';
import type { ChunkBlockRecord, ChunkDataPayload, InventoryItem } from '../../shared/types/index.ts';
import type { CameraMode } from '../stores/mineaiStore.ts';
import { useMineAIStore } from '../stores/mineaiStore.ts';
import { apiFetch, sendWsControl } from '../services/api.ts';
import { createMinecraftAtlasTexture } from './blockTextures.ts';
import {
  createBotPlayerModel,
  createEntityMesh,
  createSkinBoxGeometry,
  getDefaultPlayerSkinTexture,
  type BotModelRig,
} from './botModel.ts';
import {
  buildChunkGeometry,
  buildSpatialLookup,
  isLightEmitterBlock,
  type BlockModelMap,
} from './voxelMesher.ts';
import { getHeldItemVisual } from './heldItemModel.ts';
import { ChestContainerModal, MinecraftHud } from './MinecraftHud.tsx';

const _vec3 = new THREE.Vector3();
const _targetVec = new THREE.Vector3();
const _skyColor = new THREE.Color();
const _dayColor = new THREE.Color(0x78a7ff);
const _sunsetColor = new THREE.Color(0xd97d4a);
const _nightColor = new THREE.Color(0x0b1020);
const _rainColor = new THREE.Color(0x526278);
const _waterFogColor = new THREE.Color(0x16408f);

interface CachedChunkRender {
  cx: number;
  cz: number;
  timestamp: number;
  group: THREE.Group;
  opaqueMesh: THREE.Mesh | null;
  cutoutMesh: THREE.Mesh | null;
  translucentMesh: THREE.Mesh | null;
}

function detectSoftwareWebGL(): boolean {
  try {
    const gl = document.createElement('canvas').getContext('webgl2');
    if (!gl) return true;
    const ext = gl.getExtension('WEBGL_debug_renderer_info');
    const param = ext ? ext.UNMASKED_RENDERER_WEBGL : gl.RENDERER;
    const gpu = String(gl.getParameter(param));
    gl.getExtension('WEBGL_lose_context')?.loseContext();
    return /SwiftShader|llvmpipe|softpipe|Software|Basic Render/i.test(gpu);
  } catch {
    return true;
  }
}

function getSkyState(timeOfDay: number, isRaining: boolean): {
  sky: THREE.Color;
  sunAngle: number;
  sunIntensity: number;
  ambientIntensity: number;
  isNight: boolean;
} {
  const t = ((timeOfDay % 24000) + 24000) % 24000;
  const sunAngle = (t / 24000) * Math.PI * 2;
  const sunHeight = Math.sin(sunAngle);

  if (sunHeight >= 0.2) {
    _skyColor.copy(_dayColor);
  } else if (sunHeight > -0.2) {
    const k = (sunHeight + 0.2) / 0.4;
    if (sunHeight >= 0) {
      _skyColor.copy(_sunsetColor).lerp(_dayColor, (sunHeight / 0.2) * 0.85 + 0.15);
    } else {
      _skyColor.copy(_nightColor).lerp(_sunsetColor, k * 2);
    }
  } else {
    _skyColor.copy(_nightColor);
  }

  if (isRaining) {
    _skyColor.lerp(_rainColor, sunHeight > 0 ? 0.55 : 0.25);
  }

  const daylight = THREE.MathUtils.clamp((sunHeight + 0.25) / 0.65, 0, 1);
  return {
    sky: _skyColor,
    sunAngle,
    sunIntensity: (0.2 + daylight * 1.1) * (isRaining ? 0.65 : 1),
    ambientIntensity: 0.38 + daylight * 0.52,
    isNight: sunHeight < -0.1,
  };
}

function findObservedBlock(
  chunks: Record<string, ChunkDataPayload>,
  wx: number,
  wy: number,
  wz: number
): ChunkBlockRecord | null {
  const cx = Math.floor(wx / 16);
  const cz = Math.floor(wz / 16);
  const chunk = chunks[`${cx},${cz}`];
  if (!chunk) return null;
  const lx = wx - cx * 16;
  const lz = wz - cz * 16;
  for (const blk of chunk.blocks) {
    if (blk.x === lx && blk.y === wy && blk.z === lz) return blk;
  }
  return null;
}

function createCloudLayer(): THREE.InstancedMesh {
  const geo = new THREE.BoxGeometry(1, 1, 1);
  const mat = new THREE.MeshBasicMaterial({
    color: 0xf8fafc,
    transparent: true,
    opacity: 0.78,
  });

  const patches: Array<{ x: number; z: number; sx: number; sz: number }> = [];
  for (let gx = -5; gx <= 5; gx++) {
    for (let gz = -5; gz <= 5; gz++) {
      const h = Math.abs(Math.sin(gx * 12.9898 + gz * 78.233) * 43758.5453) % 1;
      if (h > 0.62) {
        patches.push({
          x: gx * 18 + (h * 6 - 3),
          z: gz * 18 + ((h * 17) % 6) - 3,
          sx: 8 + Math.floor(h * 10),
          sz: 6 + Math.floor(((h * 31) % 1) * 8),
        });
      }
    }
  }

  const mesh = new THREE.InstancedMesh(geo, mat, Math.max(1, patches.length));
  const dummy = new THREE.Object3D();
  patches.forEach((p, idx) => {
    dummy.position.set(p.x, 0, p.z);
    dummy.scale.set(p.sx, 1.8, p.sz);
    dummy.updateMatrix();
    mesh.setMatrixAt(idx, dummy.matrix);
  });
  mesh.instanceMatrix.needsUpdate = true;
  return mesh;
}

function getHotbarItemColor(name: string): string {
  const clean = name.replace(/^minecraft:/, '');
  if (clean.includes('diamond')) return '#38bdf8';
  if (clean.includes('gold')) return '#facc15';
  if (clean.includes('iron')) return '#cbd5e1';
  if (clean.includes('stone') || clean.includes('cobble')) return '#94a3b8';
  if (clean.includes('wood') || clean.includes('oak') || clean.includes('plank') || clean.includes('stick')) return '#c28b4e';
  if (clean.includes('grass') || clean.includes('leaf') || clean.includes('leaves') || clean.includes('emerald')) return '#4ade80';
  if (clean.includes('apple') || clean.includes('beef') || clean.includes('pork') || clean.includes('red') || clean.includes('torch')) return '#f87171';
  if (clean.includes('bed')) return '#fbbf24';
  return '#e2e8f0';
}

function getHotbarItemShort(name: string): string {
  const clean = name.replace(/^minecraft:/, '');
  const parts = clean.split('_');
  if (parts.length >= 2) {
    return `${parts[0].slice(0, 2)}${parts[parts.length - 1].slice(0, 2)}`.toUpperCase();
  }
  return clean.slice(0, 4).toUpperCase();
}

function getArmorPoints(inv: {
  helmet: InventoryItem | null;
  chestplate: InventoryItem | null;
  leggings: InventoryItem | null;
  boots: InventoryItem | null;
}): number {
  const score = (item: InventoryItem | null, slot: 'h' | 'c' | 'l' | 'b') => {
    if (!item) return 0;
    const n = item.name;
    if (n.includes('diamond') || n.includes('netherite')) return slot === 'c' ? 8 : slot === 'l' ? 6 : 3;
    if (n.includes('iron')) return slot === 'c' ? 6 : slot === 'l' ? 5 : 2;
    if (n.includes('chainmail') || n.includes('golden')) return slot === 'c' ? 5 : slot === 'l' ? 3 : 2;
    return slot === 'c' ? 3 : slot === 'l' ? 2 : 1;
  };
  return Math.min(
    20,
    score(inv.helmet, 'h') + score(inv.chestplate, 'c') + score(inv.leggings, 'l') + score(inv.boots, 'b')
  );
}

export const WorldViewer3D: React.FC<{ compact?: boolean }> = ({ compact = false }) => {
  const mountRef = useRef<HTMLDivElement | null>(null);

  const telemetry = useMineAIStore((s) => s.telemetry);
  const chunks = useMineAIStore((s) => s.chunks);
  const chunkVersion = useMineAIStore((s) => s.chunkVersion);
  const entities = useMineAIStore((s) => s.entities);
  const inventory = useMineAIStore((s) => s.inventory);
  const openContainer = useMineAIStore((s) => s.openContainer);
  const pathfinding = useMineAIStore((s) => s.pathfinding);
  const buildPreview = useMineAIStore((s) => s.buildPreview);
  const restrictedZones = useMineAIStore((s) => s.restrictedZones);
  const selectedBlock = useMineAIStore((s) => s.selectedBlock);
  const selectedEntityId = useMineAIStore((s) => s.selectedEntityId);
  const cameraMode = useMineAIStore((s) => s.cameraMode);
  const showGrid = useMineAIStore((s) => s.showGrid);
  const showCoords = useMineAIStore((s) => s.showCoords);
  const cameraResetCounter = useMineAIStore((s) => s.cameraResetCounter);

  const setCameraMode = useMineAIStore((s) => s.setCameraMode);
  const setShowGrid = useMineAIStore((s) => s.setShowGrid);
  const setShowCoords = useMineAIStore((s) => s.setShowCoords);
  const triggerCameraReset = useMineAIStore((s) => s.triggerCameraReset);
  const setSelectedBlock = useMineAIStore((s) => s.setSelectedBlock);
  const setSelectedEntityId = useMineAIStore((s) => s.setSelectedEntityId);

  const [playMode, setPlayMode] = useState(false);
  const [pointerLocked, setPointerLocked] = useState(false);
  const [itemTextures, setItemTextures] = useState<Record<string, string>>({});
  const [modelsVersion, setModelsVersion] = useState(0);
  const [heldItemVersion, setHeldItemVersion] = useState(0);
  const [crosshairTarget, setCrosshairTarget] = useState<{
    kind: 'block' | 'entity';
    label: string;
    x?: number;
    y?: number;
    z?: number;
    faceX?: number;
    faceY?: number;
    faceZ?: number;
    entityId?: number;
  } | null>(null);

  const playModeRef = useRef(false);
  playModeRef.current = playMode;

  const freeFlyKeysRef = useRef({
    forward: false,
    back: false,
    left: false,
    right: false,
    up: false,
    down: false,
  });

  const prevCameraModeRef = useRef<CameraMode>('follow');
  const realModelsRef = useRef<BlockModelMap | null>(null);
  const lastCrosshairKeyRef = useRef<string>('');
  const crosshairTargetRef = useRef(crosshairTarget);
  crosshairTargetRef.current = crosshairTarget;

  const stateRef = useRef({
    telemetry,
    cameraMode,
    showGrid,
    selectedEntityId,
    entities,
    pathfinding,
    chunks,
  });
  stateRef.current = {
    telemetry,
    cameraMode,
    showGrid,
    selectedEntityId,
    entities,
    pathfinding,
    chunks,
  };

  const playControlRef = useRef({
    yaw: 0,
    pitch: 0,
    lastLookSentAt: 0,
    swingProgress: 0,
    digging: false,
    lastDigTarget: '',
    lastDigSentAt: 0,
    draggingLook: false,
    lastWDownAt: 0,
    crouchFactor: 0,
    keys: {
      forward: false,
      back: false,
      left: false,
      right: false,
      jump: false,
      sprint: false,
      sneak: false,
    },
  });

  const sceneRefs = useRef<{
    scene: THREE.Scene;
    camera: THREE.PerspectiveCamera;
    controls: OrbitControls;
    worldGroup: THREE.Group;
    chunkCache: Map<string, CachedChunkRender>;
    opaqueMat: THREE.MeshLambertMaterial;
    cutoutMat: THREE.MeshLambertMaterial;
    translucentMat: THREE.MeshLambertMaterial;
    fallbackAtlasTex: THREE.CanvasTexture;
    realAtlasTex: THREE.Texture | null;
    botRig: BotModelRig;
    fpHandGroup: THREE.Group;
    fpArm: THREE.Mesh;
    fpHeldItemMesh: THREE.Mesh;
    heldBlockMat: THREE.MeshLambertMaterial;
    heldItemMat: THREE.MeshLambertMaterial;
    entityGroup: THREE.Group;
    entityMap: Map<
      number,
      {
        group: THREE.Group;
        category: string;
        name: string;
        targetPos: THREE.Vector3;
        targetYaw: number;
        speedSq: number;
        walkPhase: number;
      }
    >;
    pathGroup: THREE.Group;
    previewGroup: THREE.Group;
    restrictedGroup: THREE.Group;
    gridHelper: THREE.GridHelper;
    selectionBox: THREE.LineSegments;
    entitySelectionRing: THREE.Mesh;
    sunMesh: THREE.Mesh;
    moonMesh: THREE.Mesh;
    cloudsMesh: THREE.InstancedMesh;
    hemiLight: THREE.HemisphereLight;
    sunLight: THREE.DirectionalLight;
    ambientLight: THREE.AmbientLight;
    playerLight: THREE.PointLight;
    torchLights: THREE.PointLight[];
    lastShadowAnchor: THREE.Vector3;
    fog: THREE.FogExp2;
  } | null>(null);

  // Initialize Three.js WebGLRenderer once
  useEffect(() => {
    const container = mountRef.current;
    if (!container) return;

    const isSoftwareGl = detectSoftwareWebGL();
    const width = Math.max(container.clientWidth, 320);
    const height = Math.max(container.clientHeight, 240);

    const scene = new THREE.Scene();
    const initialBg = new THREE.Color(0x78a7ff);
    scene.background = initialBg;
    const fog = new THREE.FogExp2(0x78a7ff, 0.0085);
    scene.fog = fog;

    const camera = new THREE.PerspectiveCamera(72, width / height, 0.08, 320);
    camera.position.set(16, 78, 22);
    scene.add(camera);

    const renderer = new THREE.WebGLRenderer({
      antialias: !isSoftwareGl,
      powerPreference: 'high-performance',
    });
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    renderer.toneMapping = THREE.NoToneMapping;
    renderer.setPixelRatio(isSoftwareGl ? 1 : Math.min(window.devicePixelRatio, 2));
    renderer.setSize(width, height);
    renderer.shadowMap.enabled = !isSoftwareGl;
    renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    container.innerHTML = '';
    container.appendChild(renderer.domElement);

    const ambientLight = new THREE.AmbientLight(0xdce8ff, 0.56);
    scene.add(ambientLight);

    const hemiLight = new THREE.HemisphereLight(0xdbeafe, 0x4b5563, 0.92);
    scene.add(hemiLight);

    const sunLight = new THREE.DirectionalLight(0xfff7e6, 1.05);
    sunLight.position.set(40, 100, 30);
    sunLight.castShadow = !isSoftwareGl;
    if (!isSoftwareGl) {
      sunLight.shadow.mapSize.set(1024, 1024);
      sunLight.shadow.intensity = 0.45;
      sunLight.shadow.camera.near = 5;
      sunLight.shadow.camera.far = 190;
      const d = 48;
      sunLight.shadow.camera.left = -d;
      sunLight.shadow.camera.right = d;
      sunLight.shadow.camera.top = d;
      sunLight.shadow.camera.bottom = -d;
      sunLight.shadow.bias = -0.0005;
      sunLight.shadow.normalBias = 0.02;
    }
    scene.add(sunLight);
    scene.add(sunLight.target);

    const playerLight = new THREE.PointLight(0xfff3db, 0.8, 12, 1.4);
    scene.add(playerLight);

    const torchLights: THREE.PointLight[] = [];
    for (let i = 0; i < 6; i++) {
      const tl = new THREE.PointLight(0xffb85c, 0, 16, 1.35);
      scene.add(tl);
      torchLights.push(tl);
    }

    const sunMesh = new THREE.Mesh(
      new THREE.PlaneGeometry(16, 16),
      new THREE.MeshBasicMaterial({ color: 0xfff59d, side: THREE.DoubleSide, fog: false })
    );
    scene.add(sunMesh);

    const moonMesh = new THREE.Mesh(
      new THREE.PlaneGeometry(12, 12),
      new THREE.MeshBasicMaterial({ color: 0xdbeafe, side: THREE.DoubleSide, fog: false })
    );
    scene.add(moonMesh);

    const cloudsMesh = createCloudLayer();
    scene.add(cloudsMesh);

    const controls = new OrbitControls(camera, renderer.domElement);
    controls.enableDamping = !isSoftwareGl;
    controls.dampingFactor = 0.09;
    controls.maxDistance = 130;
    controls.minDistance = 1.5;
    controls.target.set(8, 65, 8);

    const gridHelper = new THREE.GridHelper(64, 32, 0x22c55e, 0x252b33);
    gridHelper.position.set(0, 63.02, 0);
    (gridHelper.material as THREE.Material).transparent = true;
    (gridHelper.material as THREE.Material).opacity = 0.25;
    scene.add(gridHelper);

    const worldGroup = new THREE.Group();
    scene.add(worldGroup);

    const fallbackAtlasTex = createMinecraftAtlasTexture();
    const opaqueMat = new THREE.MeshLambertMaterial({
      map: fallbackAtlasTex,
      vertexColors: true,
    });
    const cutoutMat = new THREE.MeshLambertMaterial({
      map: fallbackAtlasTex,
      vertexColors: true,
      alphaTest: 0.25,
      side: THREE.DoubleSide,
    });
    const translucentMat = new THREE.MeshLambertMaterial({
      map: fallbackAtlasTex,
      vertexColors: true,
      transparent: true,
      opacity: 0.82,
      depthWrite: false,
      side: THREE.DoubleSide,
    });

    const botRig = createBotPlayerModel();
    botRig.root.visible = false;
    scene.add(botRig.root);

    // First-person arm & held item viewmodel
    const fpHandGroup = new THREE.Group();
    const fpArm = new THREE.Mesh(
      createSkinBoxGeometry(0.16, 0.48, 0.16, 40, 16, 4, 12, 4),
      new THREE.MeshLambertMaterial({ map: getDefaultPlayerSkinTexture() })
    );
    fpArm.position.set(0.38, -0.34, -0.5);
    fpArm.rotation.set(-0.55, -0.25, 0.22);
    fpHandGroup.add(fpArm);

    const heldBlockMat = new THREE.MeshLambertMaterial({
      map: fallbackAtlasTex,
      vertexColors: true,
    });
    const heldItemMat = new THREE.MeshLambertMaterial({
      vertexColors: true,
    });

    const fpHeldItemMesh = new THREE.Mesh(new THREE.BoxGeometry(0.2, 0.2, 0.2), heldItemMat);
    fpHeldItemMesh.position.set(0.34, -0.26, -0.56);
    fpHeldItemMesh.rotation.set(0.15, 0.65, 0);
    fpHeldItemMesh.visible = false;
    fpHandGroup.add(fpHeldItemMesh);
    fpHandGroup.visible = false;
    camera.add(fpHandGroup);

    const entityGroup = new THREE.Group();
    scene.add(entityGroup);

    const pathGroup = new THREE.Group();
    scene.add(pathGroup);

    const previewGroup = new THREE.Group();
    scene.add(previewGroup);

    const restrictedGroup = new THREE.Group();
    scene.add(restrictedGroup);

    const selEdges = new THREE.EdgesGeometry(new THREE.BoxGeometry(1.006, 1.006, 1.006));
    const selectionBox = new THREE.LineSegments(
      selEdges,
      new THREE.LineBasicMaterial({ color: 0x111111, transparent: true, opacity: 0.9 })
    );
    selectionBox.visible = false;
    scene.add(selectionBox);

    const ringGeo = new THREE.RingGeometry(0.55, 0.72, 24);
    ringGeo.rotateX(-Math.PI / 2);
    const entitySelectionRing = new THREE.Mesh(
      ringGeo,
      new THREE.MeshBasicMaterial({ color: 0x22c55e, side: THREE.DoubleSide })
    );
    entitySelectionRing.visible = false;
    scene.add(entitySelectionRing);

    sceneRefs.current = {
      scene,
      camera,
      controls,
      worldGroup,
      chunkCache: new Map(),
      opaqueMat,
      cutoutMat,
      translucentMat,
      fallbackAtlasTex,
      realAtlasTex: null,
      botRig,
      fpHandGroup,
      fpArm,
      fpHeldItemMesh,
      heldBlockMat,
      heldItemMat,
      entityGroup,
      entityMap: new Map(),
      pathGroup,
      previewGroup,
      restrictedGroup,
      gridHelper,
      selectionBox,
      entitySelectionRing,
      sunMesh,
      moonMesh,
      cloudsMesh,
      hemiLight,
      sunLight,
      ambientLight,
      playerLight,
      torchLights,
      lastShadowAnchor: new THREE.Vector3(1e9, 1e9, 1e9),
      fog,
    };

    // Async load REAL Minecraft 1.21.4 texture atlas, block models, and item PNG index
    let cancelledAssets = false;
    Promise.all([
      fetch('/mc-assets/block-models.json?v=2').then((r) => (r.ok ? r.json() : null)),
      fetch('/mc-assets/item-textures.json?v=2').then((r) => (r.ok ? r.json() : null)),
      new Promise<THREE.Texture | null>((resolve) => {
        const loader = new THREE.TextureLoader();
        loader.load(
          '/mc-assets/atlas.png',
          (tex) => {
            tex.colorSpace = THREE.SRGBColorSpace;
            tex.flipY = false;
            tex.magFilter = THREE.NearestFilter;
            tex.minFilter = THREE.NearestFilter;
            tex.generateMipmaps = false;
            tex.needsUpdate = true;
            resolve(tex);
          },
          undefined,
          () => resolve(null)
        );
      }),
    ])
      .then(([models, itemsMap, realTex]) => {
        if (cancelledAssets) {
          realTex?.dispose();
          return;
        }
        if (itemsMap && typeof itemsMap === 'object') {
          setItemTextures(itemsMap as Record<string, string>);
        }
        const refs = sceneRefs.current;
        if (refs && models && realTex) {
          realModelsRef.current = models as BlockModelMap;
          refs.realAtlasTex = realTex;
          refs.opaqueMat.map = realTex;
          refs.opaqueMat.needsUpdate = true;
          refs.cutoutMat.map = realTex;
          refs.cutoutMat.needsUpdate = true;
          refs.translucentMat.map = realTex;
          refs.translucentMat.needsUpdate = true;
          refs.heldBlockMat.map = realTex;
          refs.heldBlockMat.needsUpdate = true;
          // Force chunk cache refresh so existing chunks re-mesh with real textures
          for (const entry of refs.chunkCache.values()) {
            entry.timestamp = -1;
          }
          setModelsVersion((v) => v + 1);
        }
      })
      .catch(() => undefined);

    // Optimized raycasting (only tests chunks near bot in Play Mode!)
    const raycaster = new THREE.Raycaster();
    const pointer = new THREE.Vector2();
    let downX = 0;
    let downY = 0;

    const getRaycastHit = (ndcX: number, ndcY: number, maxDist = 200, nearOnly = false) => {
      const refs = sceneRefs.current;
      if (!refs) return null;
      pointer.set(ndcX, ndcY);
      raycaster.setFromCamera(pointer, camera);
      raycaster.far = maxDist;

      const entHits = raycaster.intersectObjects(refs.entityGroup.children, true);
      if (entHits.length > 0 && entHits[0].distance <= maxDist) {
        let obj: THREE.Object3D | null = entHits[0].object;
        while (obj && obj.userData.entityId === undefined) obj = obj.parent;
        if (obj && typeof obj.userData.entityId === 'number') {
          return {
            kind: 'entity' as const,
            entityId: obj.userData.entityId as number,
            entityName: String(obj.userData.entityName || 'entity'),
            distance: entHits[0].distance,
          };
        }
      }

      const targets: THREE.Object3D[] = [];
      const bp = stateRef.current.telemetry.position;
      const botCx = Math.floor(bp.x / 16);
      const botCz = Math.floor(bp.z / 16);

      for (const entry of refs.chunkCache.values()) {
        if (nearOnly && (Math.abs(entry.cx - botCx) > 1 || Math.abs(entry.cz - botCz) > 1)) {
          continue;
        }
        if (entry.opaqueMesh) targets.push(entry.opaqueMesh);
        if (entry.cutoutMesh) targets.push(entry.cutoutMesh);
        if (entry.translucentMesh) targets.push(entry.translucentMesh);
      }
      if (targets.length === 0) return null;

      const hits = raycaster.intersectObjects(targets, false);
      const hit = hits[0];
      if (!hit || !hit.face) return null;

      const n = hit.face.normal;
      const bx = Math.floor(hit.point.x - n.x * 0.04);
      const by = Math.floor(hit.point.y - n.y * 0.04);
      const bz = Math.floor(hit.point.z - n.z * 0.04);
      const blk = findObservedBlock(stateRef.current.chunks, bx, by, bz);

      return {
        kind: 'block' as const,
        x: bx,
        y: by,
        z: bz,
        faceX: Math.round(n.x),
        faceY: Math.round(n.y),
        faceZ: Math.round(n.z),
        name: blk?.name || 'block',
        distance: hit.distance,
      };
    };

    const onContextMenu = (e: MouseEvent) => {
      e.preventDefault();
    };

    const onPointerDown = (e: PointerEvent) => {
      downX = e.clientX;
      downY = e.clientY;

      // Bot controls ONLY work when Play (WASD) mode is explicitly enabled
      if (!playModeRef.current) {
        return;
      }

      if (document.pointerLockElement !== renderer.domElement && e.button === 0) {
        try {
          Promise.resolve(renderer.domElement.requestPointerLock?.()).catch(() => undefined);
        } catch {
          // Fallback drag look remains active
        }
      }

      if (e.button === 2) {
        playControlRef.current.draggingLook = true;
      }

      playControlRef.current.swingProgress = 1;
      const hit = getRaycastHit(0, 0, 5.2, true);

      if (e.button === 0) {
        if (hit?.kind === 'entity') {
          sendWsControl({ action: 'attack', entityId: hit.entityId });
        } else if (hit?.kind === 'block') {
          playControlRef.current.digging = true;
          playControlRef.current.lastDigTarget = `${hit.x},${hit.y},${hit.z}`;
          playControlRef.current.lastDigSentAt = performance.now();
          sendWsControl({ action: 'dig', x: hit.x, y: hit.y, z: hit.z });
        } else {
          sendWsControl({ action: 'swing' });
        }
      } else if (e.button === 2) {
        if (hit?.kind === 'block') {
          sendWsControl({
            action: 'place_or_use',
            x: hit.x,
            y: hit.y,
            z: hit.z,
            faceX: hit.faceX,
            faceY: hit.faceY,
            faceZ: hit.faceZ,
            sneaking: playControlRef.current.keys.sneak,
          });
        } else {
          sendWsControl({ action: 'place_or_use', sneaking: playControlRef.current.keys.sneak });
        }
      }
    };

    const onPointerUp = (e: PointerEvent) => {
      if (playModeRef.current) {
        if (e.button === 2) playControlRef.current.draggingLook = false;
        if (e.button === 0 && playControlRef.current.digging) {
          playControlRef.current.digging = false;
          playControlRef.current.lastDigTarget = '';
          sendWsControl({ action: 'abort_dig' });
        }
        return;
      }

      if (e.button !== 0) return;
      if (Math.hypot(e.clientX - downX, e.clientY - downY) > 6) return;
      const refs = sceneRefs.current;
      if (!refs) return;

      const rect = renderer.domElement.getBoundingClientRect();
      const ndcX = ((e.clientX - rect.left) / rect.width) * 2 - 1;
      const ndcY = -((e.clientY - rect.top) / rect.height) * 2 + 1;
      const hit = getRaycastHit(ndcX, ndcY, 200, false);
      if (!hit) return;

      if (hit.kind === 'entity') {
        setSelectedEntityId(hit.entityId);
        return;
      }

      refs.selectionBox.position.set(hit.x + 0.5, hit.y + 0.5, hit.z + 0.5);
      refs.selectionBox.visible = true;
      apiFetch<{ success: boolean; block: any }>('/api/world/inspect', {
        method: 'POST',
        body: JSON.stringify({ x: hit.x, y: hit.y, z: hit.z }),
      })
        .then((res) => {
          if (res.success && res.block) setSelectedBlock(res.block);
        })
        .catch(() => {
          setSelectedBlock({
            x: hit.x,
            y: hit.y,
            z: hit.z,
            name: hit.name,
            stateId: 0,
            displayName: hit.name,
            hardness: 0,
            diggable: true,
            boundingBox: 'block',
            light: 15,
            biome: 'unknown',
            metadata: 0,
            properties: {},
            canHarvest: true,
            recommendedTool: null,
          });
        });
    };

    const onMouseMove = (e: MouseEvent) => {
      if (!playModeRef.current) return;
      const locked = document.pointerLockElement === renderer.domElement;
      if (!locked && !playControlRef.current.draggingLook && (e.buttons & 1) === 0) return;

      const sensitivity = 0.0024;
      playControlRef.current.yaw -= e.movementX * sensitivity;
      playControlRef.current.pitch = THREE.MathUtils.clamp(
        playControlRef.current.pitch - e.movementY * sensitivity,
        -Math.PI / 2 + 0.01,
        Math.PI / 2 - 0.01
      );

      const now = performance.now();
      if (now - playControlRef.current.lastLookSentAt >= 35) {
        playControlRef.current.lastLookSentAt = now;
        sendWsControl({
          action: 'look',
          yaw: playControlRef.current.yaw,
          pitch: playControlRef.current.pitch,
        });
      }
    };

    renderer.domElement.addEventListener('contextmenu', onContextMenu);
    renderer.domElement.addEventListener('pointerdown', onPointerDown);
    renderer.domElement.addEventListener('pointerup', onPointerUp);
    window.addEventListener('mousemove', onMouseMove);

    const resizeObserver = new ResizeObserver((entries) => {
      for (const entry of entries) {
        const w = Math.max(entry.contentRect.width, 200);
        const h = Math.max(entry.contentRect.height, 200);
        camera.aspect = w / h;
        camera.updateProjectionMatrix();
        renderer.setSize(w, h);
      }
    });
    resizeObserver.observe(container);

    let frameId = 0;
    let disposed = false;
    const clock = new THREE.Clock();
    let walkPhase = 0;
    let initializedCameraOnBot = false;
    let lastCrosshairCheck = 0;

    const afterDraw = (cb: () => void) => {
      const gl = renderer.getContext() as WebGL2RenderingContext;
      const sync = gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0);
      gl.flush();
      const poll = () => {
        if (disposed) return;
        const st = sync && gl.getSyncParameter(sync, gl.SYNC_STATUS);
        if (st === gl.UNSIGNALED) {
          frameId = window.setTimeout(poll, 6);
        } else {
          if (sync) gl.deleteSync(sync);
          frameId = window.setTimeout(cb, 24);
        }
      };
      frameId = window.setTimeout(poll, 6);
    };

    const tick = () => {
      if (disposed) return;
      const dt = Math.min(clock.getDelta(), 0.1);
      const elapsed = clock.elapsedTime;
      const st = stateRef.current;
      const refs = sceneRefs.current;

      if (refs) {
        const connected = st.telemetry.status === 'connected';
        refs.gridHelper.visible = st.showGrid;
        controls.enabled = !playModeRef.current;

        // Sky, underwater fog, sun, moon, clouds
        const skyState = getSkyState(st.telemetry.timeOfDay, st.telemetry.isRaining);
        const inWater = connected && st.telemetry.movement.isInWater;
        if (inWater) {
          (scene.background as THREE.Color).copy(_waterFogColor);
          refs.fog.color.copy(_waterFogColor);
          refs.fog.density = 0.05;
        } else {
          (scene.background as THREE.Color).copy(skyState.sky);
          refs.fog.color.copy(skyState.sky);
          refs.fog.density = 0.0085;
        }
        refs.hemiLight.intensity = Math.max(0.62, skyState.ambientIntensity);
        refs.sunLight.intensity = skyState.sunIntensity;
        refs.ambientLight.intensity = skyState.isNight ? 0.36 : 0.56;

        if (connected) {
          const bp = st.telemetry.position;
          refs.playerLight.position.set(bp.x, bp.y + 1.5, bp.z);
          refs.playerLight.intensity = 0.85;
        } else {
          refs.playerLight.intensity = 0;
        }

        const centerPos = connected ? refs.botRig.root.position : controls.target;
        const sunDist = 115;
        const sunX = centerPos.x + Math.cos(skyState.sunAngle) * sunDist;
        const sunY = centerPos.y + Math.sin(skyState.sunAngle) * sunDist;
        const sunZ = centerPos.z - 25;

        refs.sunMesh.position.set(sunX, sunY, sunZ);
        refs.sunMesh.lookAt(centerPos.x, centerPos.y, centerPos.z);
        refs.sunMesh.visible = sunY > centerPos.y - 18;

        const moonX = centerPos.x - Math.cos(skyState.sunAngle) * sunDist;
        const moonY = centerPos.y - Math.sin(skyState.sunAngle) * sunDist;
        refs.moonMesh.position.set(moonX, moonY, sunZ);
        refs.moonMesh.lookAt(centerPos.x, centerPos.y, centerPos.z);
        refs.moonMesh.visible = moonY > centerPos.y - 18;

        // Only update shadow camera anchor when bot moves > 4m to keep shadows stable and fast
        if (refs.lastShadowAnchor.distanceToSquared(centerPos) > 16) {
          refs.lastShadowAnchor.copy(centerPos);
        }
        const lightSourcePos = skyState.isNight ? refs.moonMesh.position : refs.sunMesh.position;
        refs.sunLight.position.set(
          refs.lastShadowAnchor.x + (lightSourcePos.x - centerPos.x) * 0.65,
          Math.max(refs.lastShadowAnchor.y + 24, lightSourcePos.y * 0.7),
          refs.lastShadowAnchor.z + (lightSourcePos.z - centerPos.z) * 0.65
        );
        refs.sunLight.target.position.copy(refs.lastShadowAnchor);

        refs.cloudsMesh.position.set(
          Math.round(centerPos.x / 32) * 32 + ((elapsed * 0.7) % 32),
          Math.max(138, centerPos.y + 62),
          Math.round(centerPos.z / 32) * 32
        );

        const isFirstPerson = connected && st.cameraMode === 'first_person';
        refs.botRig.root.visible = connected && !isFirstPerson;
        refs.fpHandGroup.visible = connected && isFirstPerson;

        if (connected) {
          const bp = st.telemetry.position;
          if (!initializedCameraOnBot) {
            refs.botRig.root.position.set(bp.x, bp.y, bp.z);
            controls.target.set(bp.x, bp.y + 1.1, bp.z);
            camera.position.set(bp.x + 12, bp.y + 11, bp.z + 12);
            playControlRef.current.yaw = st.telemetry.yaw;
            playControlRef.current.pitch = st.telemetry.pitch;
            initializedCameraOnBot = true;
          } else {
            refs.botRig.root.position.x = THREE.MathUtils.damp(refs.botRig.root.position.x, bp.x, 22, dt);
            refs.botRig.root.position.y = THREE.MathUtils.damp(refs.botRig.root.position.y, bp.y, 22, dt);
            refs.botRig.root.position.z = THREE.MathUtils.damp(refs.botRig.root.position.z, bp.z, 22, dt);
          }

          refs.gridHelper.position.set(Math.floor(bp.x), Math.floor(bp.y) - 0.02, Math.floor(bp.z));

          const activeYaw = playModeRef.current ? playControlRef.current.yaw : st.telemetry.yaw;
          const activePitch = playModeRef.current ? playControlRef.current.pitch : st.telemetry.pitch;
          const isSneaking = st.telemetry.movement.isSneaking || (playModeRef.current && playControlRef.current.keys.sneak);
          const isSprinting = st.telemetry.movement.isSprinting || (playModeRef.current && playControlRef.current.keys.sprint);

          // Sprint FOV boost (72 -> 79) like real Minecraft
          const targetFov = isSprinting && playModeRef.current ? 79 : 72;
          if (Math.abs(camera.fov - targetFov) > 0.05) {
            camera.fov = THREE.MathUtils.damp(camera.fov, targetFov, 10, dt);
            camera.updateProjectionMatrix();
          }

          // Smooth sneak crouch pose
          playControlRef.current.crouchFactor = THREE.MathUtils.damp(
            playControlRef.current.crouchFactor,
            isSneaking ? 1 : 0,
            16,
            dt
          );
          const cf = playControlRef.current.crouchFactor;
          refs.botRig.body.position.y = -cf * 0.14;
          refs.botRig.torso.rotation.x = cf * 0.36;
          refs.botRig.head.position.y = 1.4 - cf * 0.08;

          const speedSq =
            st.telemetry.movement.velocity.x ** 2 + st.telemetry.movement.velocity.z ** 2;
          refs.botRig.root.rotation.y = activeYaw;
          refs.botRig.head.rotation.x = activePitch;
          refs.botRig.heldItemMesh.visible = Boolean(st.telemetry.heldItem);

          const isMoving =
            speedSq > 0.001 ||
            st.pathfinding.active ||
            (playModeRef.current &&
              (playControlRef.current.keys.forward ||
                playControlRef.current.keys.back ||
                playControlRef.current.keys.left ||
                playControlRef.current.keys.right));

          // Arm swing progression (digging / attacking)
          if (playControlRef.current.digging) {
            playControlRef.current.swingProgress = (playControlRef.current.swingProgress + dt * 4.5) % 1;
          } else if (playControlRef.current.swingProgress > 0) {
            playControlRef.current.swingProgress = Math.max(0, playControlRef.current.swingProgress - dt * 5.2);
          }
          const swingArc = Math.sin(playControlRef.current.swingProgress * Math.PI);

          if (isMoving) {
            walkPhase += dt * (isSprinting ? 14 : isSneaking ? 6 : 9.5);
            const amp = isSprinting ? 0.72 : isSneaking ? 0.35 : 0.55;
            const swing = Math.sin(walkPhase) * amp;
            refs.botRig.leftLeg.rotation.x = swing;
            refs.botRig.rightLeg.rotation.x = -swing;
            refs.botRig.leftArm.rotation.x = -swing * 0.8 + Math.sin(elapsed * 2) * 0.03;
            refs.botRig.rightArm.rotation.x = swing * 0.8 + swingArc * 1.4;
          } else {
            const idleBreath = Math.sin(elapsed * 2.2) * 0.04;
            refs.botRig.leftLeg.rotation.x = THREE.MathUtils.damp(refs.botRig.leftLeg.rotation.x, 0, 12, dt);
            refs.botRig.rightLeg.rotation.x = THREE.MathUtils.damp(refs.botRig.rightLeg.rotation.x, 0, 12, dt);
            refs.botRig.leftArm.rotation.x = THREE.MathUtils.damp(refs.botRig.leftArm.rotation.x, idleBreath, 10, dt);
            refs.botRig.rightArm.rotation.x =
              swingArc > 0.01 ? swingArc * 1.4 : THREE.MathUtils.damp(refs.botRig.rightArm.rotation.x, -idleBreath, 10, dt);
          }

          // First-person viewmodel bob & swing (geometry/material synced via useEffect)
          const bobX = isMoving && st.telemetry.movement.onGround ? Math.cos(walkPhase * 0.5) * 0.03 : 0;
          const bobY = isMoving && st.telemetry.movement.onGround ? Math.abs(Math.sin(walkPhase * 0.5)) * 0.032 : 0;
          refs.fpHandGroup.position.set(bobX - swingArc * 0.16, -bobY + swingArc * 0.08, -swingArc * 0.14);
          refs.fpHandGroup.rotation.set(-swingArc * 0.7, swingArc * 0.35, 0);

          const bx = refs.botRig.root.position.x;
          const by = refs.botRig.root.position.y;
          const bz = refs.botRig.root.position.z;
          const eyeHeight = 1.62 - cf * 0.35;
          const viewBobY = isFirstPerson && isMoving && st.telemetry.movement.onGround ? Math.abs(Math.sin(walkPhase)) * 0.045 : 0;

          if (playModeRef.current && st.cameraMode === 'first_person') {
            const lookX = -Math.sin(activeYaw) * Math.cos(activePitch);
            const lookY = Math.sin(activePitch);
            const lookZ = -Math.cos(activeYaw) * Math.cos(activePitch);
            camera.position.set(bx, by + eyeHeight + viewBobY, bz);
            camera.lookAt(bx + lookX * 10, by + eyeHeight + viewBobY + lookY * 10, bz + lookZ * 10);
          } else if (playModeRef.current && st.cameraMode === 'third_person') {
            const backX = Math.sin(activeYaw) * 4.5 * Math.cos(activePitch * 0.5);
            const backZ = Math.cos(activeYaw) * 4.5 * Math.cos(activePitch * 0.5);
            const camY = by + eyeHeight + 1.1 - Math.sin(activePitch) * 2.2;
            camera.position.set(bx + backX, camY, bz + backZ);
            camera.lookAt(bx, by + eyeHeight, bz);
          } else if (st.cameraMode === 'follow') {
            _targetVec.set(bx, by + 1.1, bz);
            const factor = 1 - Math.exp(-9 * dt);
            const dx = (_targetVec.x - controls.target.x) * factor;
            const dy = (_targetVec.y - controls.target.y) * factor;
            const dz = (_targetVec.z - controls.target.z) * factor;
            controls.target.x += dx;
            controls.target.y += dy;
            controls.target.z += dz;
            camera.position.x += dx;
            camera.position.y += dy;
            camera.position.z += dz;
          } else if (st.cameraMode === 'first_person') {
            const lookX = -Math.sin(st.telemetry.yaw) * Math.cos(st.telemetry.pitch);
            const lookY = Math.sin(st.telemetry.pitch);
            const lookZ = -Math.cos(st.telemetry.yaw) * Math.cos(st.telemetry.pitch);
            camera.position.set(bx, by + eyeHeight + viewBobY, bz);
            controls.target.set(bx + lookX * 5, by + eyeHeight + lookY * 5, bz + lookZ * 5);
          } else if (st.cameraMode === 'third_person') {
            const backX = Math.sin(st.telemetry.yaw) * 6;
            const backZ = Math.cos(st.telemetry.yaw) * 6;
            _vec3.set(bx + backX, by + 4.0, bz + backZ);
            camera.position.lerp(_vec3, 1 - Math.exp(-8 * dt));
            controls.target.lerp(_targetVec.set(bx, by + 1.3, bz), 1 - Math.exp(-10 * dt));
          } else if (st.cameraMode === 'top_down') {
            _vec3.set(bx, by + 28, bz + 0.01);
            camera.position.lerp(_vec3, 1 - Math.exp(-6 * dt));
            controls.target.lerp(_targetVec.set(bx, by, bz), 1 - Math.exp(-7 * dt));
          } else if (st.cameraMode === 'free' && !playModeRef.current) {
            const fk = freeFlyKeysRef.current;
            if (fk.forward || fk.back || fk.left || fk.right || fk.up || fk.down) {
              const flySpeed = 16 * dt;
              const dir = _vec3;
              camera.getWorldDirection(dir);
              dir.y = 0;
              if (dir.lengthSq() > 1e-6) dir.normalize();
              const side = _targetVec.set(-dir.z, 0, dir.x);
              let mx = 0;
              let my = 0;
              let mz = 0;
              if (fk.forward) {
                mx += dir.x * flySpeed;
                mz += dir.z * flySpeed;
              }
              if (fk.back) {
                mx -= dir.x * flySpeed;
                mz -= dir.z * flySpeed;
              }
              if (fk.right) {
                mx += side.x * flySpeed;
                mz += side.z * flySpeed;
              }
              if (fk.left) {
                mx -= side.x * flySpeed;
                mz -= side.z * flySpeed;
              }
              if (fk.up) my += flySpeed;
              if (fk.down) my -= flySpeed;
              camera.position.x += mx;
              camera.position.y += my;
              camera.position.z += mz;
              controls.target.x += mx;
              controls.target.y += my;
              controls.target.z += mz;
            }
          }

          // Crosshair raycast (only nearby chunks; updates React state only when target changes!)
          if (playModeRef.current && performance.now() - lastCrosshairCheck > 65) {
            lastCrosshairCheck = performance.now();
            const hit = getRaycastHit(0, 0, 5.2, true);
            if (hit?.kind === 'block') {
              refs.selectionBox.position.set(hit.x + 0.5, hit.y + 0.5, hit.z + 0.5);
              refs.selectionBox.visible = true;
              const key = `b:${hit.x},${hit.y},${hit.z}:${hit.name}`;
              if (key !== lastCrosshairKeyRef.current) {
                lastCrosshairKeyRef.current = key;
                setCrosshairTarget({
                  kind: 'block',
                  label: `${hit.name} (${hit.x}, ${hit.y}, ${hit.z})`,
                  x: hit.x,
                  y: hit.y,
                  z: hit.z,
                  faceX: hit.faceX,
                  faceY: hit.faceY,
                  faceZ: hit.faceZ,
                });
              }
              // Continuous hold-LMB mining when crosshair enters a new block
              const coordKey = `${hit.x},${hit.y},${hit.z}`;
              if (
                playControlRef.current.digging &&
                coordKey !== playControlRef.current.lastDigTarget &&
                performance.now() - playControlRef.current.lastDigSentAt > 180
              ) {
                playControlRef.current.lastDigTarget = coordKey;
                playControlRef.current.lastDigSentAt = performance.now();
                sendWsControl({ action: 'dig', x: hit.x, y: hit.y, z: hit.z });
              }
            } else if (hit?.kind === 'entity') {
              refs.selectionBox.visible = false;
              const key = `e:${hit.entityId}:${hit.distance.toFixed(1)}`;
              if (key !== lastCrosshairKeyRef.current) {
                lastCrosshairKeyRef.current = key;
                setCrosshairTarget({
                  kind: 'entity',
                  label: `${hit.entityName} (${hit.distance.toFixed(1)}m)`,
                  entityId: hit.entityId,
                });
              }
            } else {
              refs.selectionBox.visible = false;
              if (lastCrosshairKeyRef.current !== '') {
                lastCrosshairKeyRef.current = '';
                setCrosshairTarget(null);
              }
            }
          }
        } else {
          initializedCameraOnBot = false;
        }

        // Smoothly interpolate entities & animate walking limbs
        for (const entry of refs.entityMap.values()) {
          entry.group.position.x = THREE.MathUtils.damp(entry.group.position.x, entry.targetPos.x, 12, dt);
          entry.group.position.y = THREE.MathUtils.damp(entry.group.position.y, entry.targetPos.y, 12, dt);
          entry.group.position.z = THREE.MathUtils.damp(entry.group.position.z, entry.targetPos.z, 12, dt);
          entry.group.rotation.y = entry.targetYaw;

          if (entry.category === 'item') {
            entry.group.rotation.y = elapsed * 1.8;
            entry.group.children[0].position.y = 0.24 + Math.sin(elapsed * 3) * 0.07;
          } else {
            const legs = entry.group.userData.legs as THREE.Mesh[] | undefined;
            if (legs && legs.length >= 2) {
              if (entry.speedSq > 0.002) {
                entry.walkPhase += dt * 9;
                const sw = Math.sin(entry.walkPhase) * 0.55;
                legs[0].rotation.x = sw;
                legs[1].rotation.x = -sw;
                if (legs[2]) legs[2].rotation.x = -sw * 0.8;
                if (legs[3]) legs[3].rotation.x = sw * 0.8;
              } else {
                for (const l of legs) {
                  l.rotation.x = THREE.MathUtils.damp(l.rotation.x, 0, 10, dt);
                }
              }
            }
          }
        }

        if (st.selectedEntityId !== null) {
          const selEnt = refs.entityMap.get(st.selectedEntityId);
          if (selEnt) {
            refs.entitySelectionRing.visible = true;
            refs.entitySelectionRing.position.set(
              selEnt.group.position.x,
              selEnt.group.position.y + 0.05,
              selEnt.group.position.z
            );
          } else {
            refs.entitySelectionRing.visible = false;
          }
        } else {
          refs.entitySelectionRing.visible = false;
        }
      }

      if (!playModeRef.current) {
        controls.update();
      }
      renderer.render(scene, camera);

      if (isSoftwareGl) {
        afterDraw(tick);
      } else {
        frameId = requestAnimationFrame(tick);
      }
    };

    tick();

    return () => {
      disposed = true;
      cancelledAssets = true;
      cancelAnimationFrame(frameId);
      clearTimeout(frameId);
      resizeObserver.disconnect();
      renderer.domElement.removeEventListener('contextmenu', onContextMenu);
      renderer.domElement.removeEventListener('pointerdown', onPointerDown);
      renderer.domElement.removeEventListener('pointerup', onPointerUp);
      window.removeEventListener('mousemove', onMouseMove);
      controls.dispose();
      fallbackAtlasTex.dispose();
      sceneRefs.current?.realAtlasTex?.dispose();
      opaqueMat.dispose();
      cutoutMat.dispose();
      translucentMat.dispose();
      heldBlockMat.dispose();
      heldItemMat.dispose();
      renderer.dispose();
      sceneRefs.current = null;
    };
  }, [setSelectedBlock, setSelectedEntityId]);

  useEffect(() => {
    const onPointerLockChange = () => {
      const locked = document.pointerLockElement === mountRef.current?.querySelector('canvas');
      setPointerLocked(Boolean(locked));
    };
    document.addEventListener('pointerlockchange', onPointerLockChange);
    return () => document.removeEventListener('pointerlockchange', onPointerLockChange);
  }, []);

  useEffect(() => {
    if (!playMode) {
      const k = playControlRef.current.keys;
      k.forward = k.back = k.left = k.right = k.jump = k.sprint = k.sneak = false;
      playControlRef.current.digging = false;
      playControlRef.current.draggingLook = false;
      playControlRef.current.lastDigTarget = '';
      lastCrosshairKeyRef.current = '';
      sendWsControl({ action: 'release_all' });
      setCrosshairTarget(null);
      if (document.pointerLockElement) {
        try {
          document.exitPointerLock?.();
        } catch {
          // ignore
        }
      }
      return;
    }

    playControlRef.current.yaw = stateRef.current.telemetry.yaw;
    playControlRef.current.pitch = stateRef.current.telemetry.pitch;

    const mapKeyToControl = (code: string): keyof typeof playControlRef.current.keys | null => {
      switch (code) {
        case 'KeyW':
        case 'ArrowUp':
          return 'forward';
        case 'KeyS':
        case 'ArrowDown':
          return 'back';
        case 'KeyA':
        case 'ArrowLeft':
          return 'left';
        case 'KeyD':
        case 'ArrowRight':
          return 'right';
        case 'Space':
          return 'jump';
        case 'ShiftLeft':
        case 'ShiftRight':
          return 'sneak';
        case 'ControlLeft':
        case 'ControlRight':
        case 'KeyR':
          return 'sprint';
        default:
          return null;
      }
    };

    const isInputFocused = () => {
      const tag = document.activeElement?.tagName;
      return tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT';
    };

    const onKeyDown = (e: KeyboardEvent) => {
      if (isInputFocused()) return;

      if (e.code === 'Escape') {
        if (useMineAIStore.getState().openContainer?.open) {
          sendWsControl({ action: 'container_close' });
          return;
        }
        setPlayMode(false);
        setCameraMode(prevCameraModeRef.current);
        return;
      }

      if (e.code === 'KeyF' || e.code === 'KeyE') {
        e.preventDefault();
        if (useMineAIStore.getState().openContainer?.open) {
          sendWsControl({ action: 'container_close' });
          return;
        }
        const t = crosshairTargetRef.current;
        if (t?.kind === 'block' && t.x !== undefined && t.y !== undefined && t.z !== undefined) {
          playControlRef.current.swingProgress = 1;
          sendWsControl({
            action: 'place_or_use',
            x: t.x,
            y: t.y,
            z: t.z,
            faceX: t.faceX,
            faceY: t.faceY,
            faceZ: t.faceZ,
            sneaking: playControlRef.current.keys.sneak,
          });
        } else {
          sendWsControl({ action: 'place_or_use', sneaking: playControlRef.current.keys.sneak });
        }
        return;
      }

      if (e.code === 'KeyV' || e.code === 'F5') {
        e.preventDefault();
        setCameraMode(stateRef.current.cameraMode === 'first_person' ? 'third_person' : 'first_person');
        return;
      }

      if (e.code === 'KeyQ') {
        e.preventDefault();
        sendWsControl({ action: 'drop_item' });
        return;
      }

      if (e.code.startsWith('Digit') && e.code.length === 6) {
        const digit = Number(e.code.slice(5));
        if (digit >= 1 && digit <= 9) {
          sendWsControl({ action: 'hotbar', slot: digit - 1 });
          return;
        }
      }

      const ctrl = mapKeyToControl(e.code);
      if (ctrl) {
        e.preventDefault();
        if (!playControlRef.current.keys[ctrl]) {
          playControlRef.current.keys[ctrl] = true;
          const updates: Record<string, boolean> = { [ctrl]: true };

          // Double-tap W to sprint just like real Minecraft
          if (ctrl === 'forward') {
            const now = performance.now();
            if (now - playControlRef.current.lastWDownAt < 280 && !playControlRef.current.keys.sneak) {
              playControlRef.current.keys.sprint = true;
              updates.sprint = true;
            }
            playControlRef.current.lastWDownAt = now;
          }

          sendWsControl({ action: 'state', controls: updates });
        }
      }
    };

    const onKeyUp = (e: KeyboardEvent) => {
      const ctrl = mapKeyToControl(e.code);
      if (ctrl && playControlRef.current.keys[ctrl]) {
        playControlRef.current.keys[ctrl] = false;
        const updates: Record<string, boolean> = { [ctrl]: false };
        if (ctrl === 'forward' && playControlRef.current.keys.sprint) {
          playControlRef.current.keys.sprint = false;
          updates.sprint = false;
        }
        sendWsControl({ action: 'state', controls: updates });
      }
    };

    const onWheel = (e: WheelEvent) => {
      if (!playModeRef.current) return;
      e.preventDefault();
      const cur = useMineAIStore.getState().inventory.quickBarSlot ?? 0;
      const next = (cur + (e.deltaY > 0 ? 1 : 8)) % 9;
      sendWsControl({ action: 'hotbar', slot: next });
    };

    const onBlur = () => {
      const k = playControlRef.current.keys;
      k.forward = k.back = k.left = k.right = k.jump = k.sprint = k.sneak = false;
      playControlRef.current.digging = false;
      sendWsControl({ action: 'release_all' });
    };

    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('keyup', onKeyUp);
    window.addEventListener('blur', onBlur);
    const canvasEl = mountRef.current?.querySelector('canvas');
    canvasEl?.addEventListener('wheel', onWheel, { passive: false });

    return () => {
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('keyup', onKeyUp);
      window.removeEventListener('blur', onBlur);
      canvasEl?.removeEventListener('wheel', onWheel);
      sendWsControl({ action: 'release_all' });
    };
  }, [playMode, setCameraMode]);

  const chunksRef = useRef(chunks);
  chunksRef.current = chunks;
  const lastMeshRebuildRef = useRef(0);
  const meshRebuildTimerRef = useRef<number | null>(null);

  // Per-chunk incremental mesher (rebuilds ONLY dirty/new chunks, disposes unloaded chunks!)
  useEffect(() => {
    const syncDirtyChunks = () => {
      meshRebuildTimerRef.current = null;
      lastMeshRebuildRef.current = performance.now();
      const refs = sceneRefs.current;
      if (!refs) return;

      const currentChunks = chunksRef.current;
      const cache = refs.chunkCache;

      // Remove unloaded chunks
      for (const [key, entry] of cache.entries()) {
        if (!currentChunks[key]) {
          refs.worldGroup.remove(entry.group);
          entry.opaqueMesh?.geometry.dispose();
          entry.cutoutMesh?.geometry.dispose();
          entry.translucentMesh?.geometry.dispose();
          cache.delete(key);
        }
      }

      const dirtyKeys: string[] = [];
      for (const [key, chunk] of Object.entries(currentChunks)) {
        const cached = cache.get(key);
        if (!cached || cached.timestamp !== chunk.timestamp) {
          dirtyKeys.push(key);
        }
      }

      if (dirtyKeys.length === 0) return;

      const lookup = buildSpatialLookup(currentChunks);
      const models = realModelsRef.current;

      for (const key of dirtyKeys) {
        const chunk = currentChunks[key];
        if (!chunk) continue;

        let entry = cache.get(key);
        if (!entry) {
          const group = new THREE.Group();
          group.position.set(chunk.chunkX * 16, 0, chunk.chunkZ * 16);
          refs.worldGroup.add(group);
          entry = {
            cx: chunk.chunkX,
            cz: chunk.chunkZ,
            timestamp: chunk.timestamp,
            group,
            opaqueMesh: null,
            cutoutMesh: null,
            translucentMesh: null,
          };
          cache.set(key, entry);
        } else {
          entry.timestamp = chunk.timestamp;
          if (entry.opaqueMesh) {
            entry.group.remove(entry.opaqueMesh);
            entry.opaqueMesh.geometry.dispose();
            entry.opaqueMesh = null;
          }
          if (entry.cutoutMesh) {
            entry.group.remove(entry.cutoutMesh);
            entry.cutoutMesh.geometry.dispose();
            entry.cutoutMesh = null;
          }
          if (entry.translucentMesh) {
            entry.group.remove(entry.translucentMesh);
            entry.translucentMesh.geometry.dispose();
            entry.translucentMesh = null;
          }
        }

        const built = buildChunkGeometry(chunk, lookup, models);
        if (built.opaqueGeometry) {
          const m = new THREE.Mesh(built.opaqueGeometry, refs.opaqueMat);
          m.castShadow = true;
          m.receiveShadow = true;
          entry.group.add(m);
          entry.opaqueMesh = m;
        }
        if (built.cutoutGeometry) {
          const m = new THREE.Mesh(built.cutoutGeometry, refs.cutoutMat);
          m.castShadow = true;
          m.receiveShadow = true;
          entry.group.add(m);
          entry.cutoutMesh = m;
        }
        if (built.translucentGeometry) {
          const m = new THREE.Mesh(built.translucentGeometry, refs.translucentMat);
          m.renderOrder = 2;
          entry.group.add(m);
          entry.translucentMesh = m;
        }
      }
    };

    const elapsed = performance.now() - lastMeshRebuildRef.current;
    const isCleared = Object.keys(chunks).length === 0;

    if (isCleared || elapsed >= 120) {
      if (meshRebuildTimerRef.current !== null) {
        window.clearTimeout(meshRebuildTimerRef.current);
        meshRebuildTimerRef.current = null;
      }
      syncDirtyChunks();
    } else if (meshRebuildTimerRef.current === null) {
      meshRebuildTimerRef.current = window.setTimeout(syncDirtyChunks, 120 - elapsed);
    }
  }, [chunks, chunkVersion, modelsVersion]);

  useEffect(() => {
    return () => {
      if (meshRebuildTimerRef.current !== null) {
        window.clearTimeout(meshRebuildTimerRef.current);
        meshRebuildTimerRef.current = null;
      }
    };
  }, []);

  // Sync real 3D held item & textured hand model (1st-person and 3rd-person)
  const heldItemName = telemetry.heldItem?.name ?? null;
  useEffect(() => {
    const refs = sceneRefs.current;
    if (!refs) return;

    const visual = getHeldItemVisual(heldItemName, realModelsRef.current, itemTextures, () => {
      setHeldItemVersion((v) => v + 1);
    });

    if (!visual) {
      refs.fpArm.visible = true;
      refs.fpHeldItemMesh.visible = false;
      refs.botRig.heldItemMesh.visible = false;
      return;
    }

    const mat = visual.usesAtlas ? refs.heldBlockMat : refs.heldItemMat;

    refs.fpArm.visible = false;
    refs.fpHeldItemMesh.geometry = visual.geometry;
    refs.fpHeldItemMesh.material = mat;
    refs.fpHeldItemMesh.visible = true;

    refs.botRig.heldItemMesh.geometry = visual.geometry;
    refs.botRig.heldItemMesh.material = mat;
    refs.botRig.heldItemMesh.visible = true;

    if (visual.kind === 'block') {
      refs.fpHeldItemMesh.position.set(0.36, -0.3, -0.58);
      refs.fpHeldItemMesh.scale.set(0.26, 0.26, 0.26);
      refs.fpHeldItemMesh.rotation.set(0.15, 0.65, 0);

      refs.botRig.heldItemMesh.position.set(0, -0.52, -0.2);
      refs.botRig.heldItemMesh.scale.set(0.24, 0.24, 0.24);
      refs.botRig.heldItemMesh.rotation.set(0, Math.PI * 0.25, 0);
    } else {
      refs.fpHeldItemMesh.position.set(0.34, -0.24, -0.56);
      refs.fpHeldItemMesh.scale.set(0.35, 0.35, 0.35);
      refs.fpHeldItemMesh.rotation.set(0.05, -0.55, -0.18);

      refs.botRig.heldItemMesh.position.set(0, -0.54, -0.26);
      refs.botRig.heldItemMesh.scale.set(0.34, 0.34, 0.34);
      refs.botRig.heldItemMesh.rotation.set(-0.25, Math.PI * 0.5, 0);
    }
  }, [heldItemName, modelsVersion, itemTextures, heldItemVersion]);

  // Release pointer lock automatically whenever a Chest/Container UI opens
  useEffect(() => {
    if (openContainer?.open && document.pointerLockElement) {
      try {
        document.exitPointerLock?.();
      } catch {
        // ignore
      }
    }
  }, [openContainer?.open]);

  // Update warm torch/lantern/glowstone PointLights near the bot
  useEffect(() => {
    const refs = sceneRefs.current;
    if (!refs) return;
    const bp = telemetry.position;
    const emitters: Array<{ x: number; y: number; z: number; distSq: number; color: number }> = [];

    for (const chunk of Object.values(chunks)) {
      const ox = chunk.chunkX * 16;
      const oz = chunk.chunkZ * 16;
      if (Math.abs(ox + 8 - bp.x) > 28 || Math.abs(oz + 8 - bp.z) > 28) continue;
      for (const blk of chunk.blocks) {
        if (!isLightEmitterBlock(blk.name)) continue;
        const wx = ox + blk.x + 0.5;
        const wy = blk.y + 0.65;
        const wz = oz + blk.z + 0.5;
        const dx = wx - bp.x;
        const dy = wy - bp.y;
        const dz = wz - bp.z;
        const distSq = dx * dx + dy * dy + dz * dz;
        if (distSq <= 484) {
          const isSoul = blk.name.includes('soul');
          const isSea = blk.name.includes('sea_lantern');
          emitters.push({
            x: wx,
            y: wy,
            z: wz,
            distSq,
            color: isSoul ? 0x5eead4 : isSea ? 0xbaf3f8 : 0xffb85c,
          });
        }
      }
    }

    emitters.sort((a, b) => a.distSq - b.distSq);
    for (let i = 0; i < refs.torchLights.length; i++) {
      const light = refs.torchLights[i];
      const em = emitters[i];
      if (em) {
        light.position.set(em.x, em.y, em.z);
        light.color.setHex(em.color);
        light.intensity = 2.1;
      } else {
        light.intensity = 0;
      }
    }
  }, [chunks, chunkVersion, Math.round(telemetry.position.x / 4), Math.round(telemetry.position.z / 4)]);

  // Sync 3D entity targets (smoothly interpolated in tick())
  useEffect(() => {
    const refs = sceneRefs.current;
    if (!refs) return;

    const seen = new Set<number>();
    for (const ent of entities) {
      seen.add(ent.id);
      let entry = refs.entityMap.get(ent.id);
      const speedSq = ent.velocity.x ** 2 + ent.velocity.z ** 2;
      if (!entry || entry.category !== ent.category || entry.name !== ent.name) {
        if (entry) refs.entityGroup.remove(entry.group);
        const group = createEntityMesh(ent.category, ent.name);
        group.userData.entityId = ent.id;
        group.userData.entityName = ent.displayName || ent.name;
        group.position.set(ent.position.x, ent.position.y, ent.position.z);
        group.rotation.y = ent.yaw;
        refs.entityGroup.add(group);
        entry = {
          group,
          category: ent.category,
          name: ent.name,
          targetPos: new THREE.Vector3(ent.position.x, ent.position.y, ent.position.z),
          targetYaw: ent.yaw,
          speedSq,
          walkPhase: 0,
        };
        refs.entityMap.set(ent.id, entry);
      } else {
        entry.targetPos.set(ent.position.x, ent.position.y, ent.position.z);
        entry.targetYaw = ent.yaw;
        entry.speedSq = speedSq;
      }
    }

    for (const [id, entry] of refs.entityMap.entries()) {
      if (!seen.has(id)) {
        refs.entityGroup.remove(entry.group);
        refs.entityMap.delete(id);
      }
    }
  }, [entities]);

  // Sync live pathfinding route & waypoints
  useEffect(() => {
    const refs = sceneRefs.current;
    if (!refs) return;

    while (refs.pathGroup.children.length > 0) {
      const child = refs.pathGroup.children.pop()!;
      refs.pathGroup.remove(child);
    }

    const isError = pathfinding.status === 'unreachable' || pathfinding.status === 'blocked' || pathfinding.status === 'error';
    const routeColor = isError ? 0xef4444 : 0xf97316;

    if (pathfinding.waypoints.length > 1) {
      const pts = pathfinding.waypoints.map((w) => new THREE.Vector3(w.x, w.y + 0.15, w.z));
      const lineGeo = new THREE.BufferGeometry().setFromPoints(pts);
      const lineMat = new THREE.LineBasicMaterial({ color: routeColor, linewidth: 2 });
      refs.pathGroup.add(new THREE.Line(lineGeo, lineMat));

      const nodeGeo = new THREE.BoxGeometry(0.18, 0.18, 0.18);
      const nodeMat = new THREE.MeshBasicMaterial({ color: 0x22c55e });
      for (let i = 0; i < pts.length; i += Math.max(1, Math.floor(pts.length / 20))) {
        const dot = new THREE.Mesh(nodeGeo, nodeMat);
        dot.position.copy(pts[i]);
        refs.pathGroup.add(dot);
      }
    }

    if (pathfinding.target && (pathfinding.active || isError)) {
      const t = pathfinding.target;
      const beaconGeo = new THREE.CylinderGeometry(0.08, 0.25, 2.2, 8);
      const beaconMat = new THREE.MeshBasicMaterial({
        color: routeColor,
        transparent: true,
        opacity: 0.85,
      });
      const beacon = new THREE.Mesh(beaconGeo, beaconMat);
      beacon.position.set(t.x + 0.5, t.y + 1.1, t.z + 0.5);
      refs.pathGroup.add(beacon);
    }
  }, [pathfinding]);

  // Sync 3D building schematic preview ghost blocks
  useEffect(() => {
    const refs = sceneRefs.current;
    if (!refs) return;

    while (refs.previewGroup.children.length > 0) {
      const child = refs.previewGroup.children.pop()!;
      refs.previewGroup.remove(child);
    }

    if (buildPreview.blocks.length === 0) return;

    const geo = new THREE.BoxGeometry(0.98, 0.98, 0.98);
    const matPending = new THREE.MeshBasicMaterial({ color: 0xf97316, transparent: true, opacity: 0.35 });
    const matPlaced = new THREE.MeshBasicMaterial({ color: 0x22c55e, transparent: true, opacity: 0.22, wireframe: true });
    const matFailed = new THREE.MeshBasicMaterial({ color: 0xef4444, transparent: true, opacity: 0.45 });

      for (const blk of buildPreview.blocks) {
      const mat =
        blk.status === 'placed'
          ? matPlaced
          : blk.status === 'failed' || blk.status === 'missing_material'
          ? matFailed
          : matPending;
      const mesh = new THREE.Mesh(geo, mat);
      mesh.position.set(blk.x + 0.5, blk.y + 0.5, blk.z + 0.5);
      refs.previewGroup.add(mesh);
    }
  }, [buildPreview]);

  // Camera-only WASD free-fly in Freeroam (Free) mode without ever touching bot controls
  useEffect(() => {
    const fk = freeFlyKeysRef.current;
    fk.forward = fk.back = fk.left = fk.right = fk.up = fk.down = false;
    if (playMode || cameraMode !== 'free') return;

    const isInputFocused = () => {
      const tag = document.activeElement?.tagName;
      return tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT';
    };

    const onKeyDown = (e: KeyboardEvent) => {
      if (isInputFocused() || useMineAIStore.getState().openContainer?.open) return;
      if (e.code === 'KeyW') fk.forward = true;
      else if (e.code === 'KeyS') fk.back = true;
      else if (e.code === 'KeyA') fk.left = true;
      else if (e.code === 'KeyD') fk.right = true;
      else if (e.code === 'Space') fk.up = true;
      else if (e.code === 'ShiftLeft' || e.code === 'ShiftRight') fk.down = true;
    };

    const onKeyUp = (e: KeyboardEvent) => {
      if (e.code === 'KeyW') fk.forward = false;
      else if (e.code === 'KeyS') fk.back = false;
      else if (e.code === 'KeyA') fk.left = false;
      else if (e.code === 'KeyD') fk.right = false;
      else if (e.code === 'Space') fk.up = false;
      else if (e.code === 'ShiftLeft' || e.code === 'ShiftRight') fk.down = false;
    };

    const onBlur = () => {
      fk.forward = fk.back = fk.left = fk.right = fk.up = fk.down = false;
    };

    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('keyup', onKeyUp);
    window.addEventListener('blur', onBlur);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('keyup', onKeyUp);
      window.removeEventListener('blur', onBlur);
      fk.forward = fk.back = fk.left = fk.right = fk.up = fk.down = false;
    };
  }, [playMode, cameraMode]);

  // Render Restricted No-Break Zones in 3D viewer
  useEffect(() => {
    const refs = sceneRefs.current;
    if (!refs) return;
    while (refs.restrictedGroup.children.length > 0) {
      refs.restrictedGroup.remove(refs.restrictedGroup.children.pop()!);
    }
    const baseY = Math.round(telemetry.position?.y ?? 64);
    for (const z of restrictedZones) {
      const sx = Math.max(1, z.maxX - z.minX + 1);
      const sz = Math.max(1, z.maxZ - z.minZ + 1);
      const sy = z.maxY - z.minY > 120 ? 24 : Math.max(1, z.maxY - z.minY + 1);
      const cy = z.maxY - z.minY > 120 ? baseY + 4 : (z.minY + z.maxY + 1) / 2;
      const cx = (z.minX + z.maxX + 1) / 2;
      const cz = (z.minZ + z.maxZ + 1) / 2;

      const boxGeo = new THREE.BoxGeometry(sx, sy, sz);
      const fillMat = new THREE.MeshBasicMaterial({
        color: 0xef4444,
        transparent: true,
        opacity: 0.14,
        depthWrite: false,
      });
      const fillMesh = new THREE.Mesh(boxGeo, fillMat);
      fillMesh.position.set(cx, cy, cz);
      refs.restrictedGroup.add(fillMesh);

      const edges = new THREE.EdgesGeometry(boxGeo);
      const wire = new THREE.LineSegments(edges, new THREE.LineBasicMaterial({ color: 0xf87171 }));
      wire.position.set(cx, cy, cz);
      refs.restrictedGroup.add(wire);
    }
  }, [restrictedZones, Math.round((telemetry.position?.y ?? 64) / 8)]);

  useEffect(() => {
    const refs = sceneRefs.current;
    if (!refs || cameraResetCounter === 0) return;
    const bp = telemetry.position;
    if (telemetry.status === 'connected') {
      refs.controls.target.set(bp.x, bp.y + 1.1, bp.z);
      refs.camera.position.set(bp.x + 12, bp.y + 11, bp.z + 12);
    } else {
      refs.controls.target.set(0, 64, 0);
      refs.camera.position.set(16, 78, 22);
    }
  }, [cameraResetCounter]);

  useEffect(() => {
    const refs = sceneRefs.current;
    if (!refs || playMode) return;
    if (selectedBlock) {
      refs.selectionBox.position.set(selectedBlock.x + 0.5, selectedBlock.y + 0.5, selectedBlock.z + 0.5);
      refs.selectionBox.visible = true;
    } else {
      refs.selectionBox.visible = false;
    }
  }, [selectedBlock, playMode]);

  const { loadedChunkCount, totalVisibleBlocks } = useMemo(() => {
    const chunkList = Object.values(chunks);
    let total = 0;
    for (let i = 0; i < chunkList.length; i++) {
      total += chunkList[i].blocks.length;
    }
    return { loadedChunkCount: chunkList.length, totalVisibleBlocks: total };
  }, [chunks]);

  const togglePlayMode = () => {
    if (telemetry.status !== 'connected') return;
    if (!playMode) {
      prevCameraModeRef.current = cameraMode;
      setCameraMode('first_person');
      setPlayMode(true);
      const canvas = mountRef.current?.querySelector('canvas');
      try {
        Promise.resolve(canvas?.requestPointerLock?.()).catch(() => undefined);
      } catch {
        // Fallback look via mouse drag
      }
    } else {
      setPlayMode(false);
      setCameraMode(prevCameraModeRef.current);
    }
  };

  const hotbarSlots: Array<InventoryItem | null> = useMemo(() => {
    const slots: Array<InventoryItem | null> = [];
    for (let i = 36; i <= 44; i++) {
      slots.push(inventory.slots[i] ?? null);
    }
    return slots;
  }, [inventory.slots]);

  const activeSlot = inventory.quickBarSlot ?? 0;
  const armorPoints = useMemo(() => getArmorPoints(inventory), [inventory]);

  const cameraModes: Array<{ id: CameraMode; label: string }> = [
    { id: 'first_person', label: '1st Person' },
    { id: 'third_person', label: '3rd Person' },
    { id: 'follow', label: 'Follow' },
    { id: 'free', label: 'Free' },
    { id: 'top_down', label: 'Top-Down' },
  ];

  const hp = Math.max(0, Math.min(20, Math.round(telemetry.health)));
  const food = Math.max(0, Math.min(20, Math.round(telemetry.food)));
  const xpPct = Math.max(0, Math.min(100, Math.round((telemetry.experience.progress || 0) * 100)));

  return (
    <div className="relative w-full h-full bg-[#111418] overflow-hidden select-none">
      {/* Isolated WebGL Canvas Container */}
      <div ref={mountRef} className={`w-full h-full ${playMode ? 'cursor-crosshair' : ''}`} />

      {/* Crisp Minecraft Pixel Crosshair when in Play Mode */}
      {playMode && telemetry.status === 'connected' && !openContainer?.open && (
        <div className="absolute inset-0 pointer-events-none flex items-center justify-center">
          <div className="relative w-4 h-4 flex items-center justify-center mix-blend-difference">
            <div className="absolute w-3.5 h-[2px] bg-white" />
            <div className="absolute h-3.5 w-[2px] bg-white" />
          </div>
        </div>
      )}

      {/* Top-Left Minimal Coordinates & World Feed Readout */}
      {showCoords && (
        <div className="absolute top-3 left-3 pointer-events-none bg-[#14171B]/90 border border-[var(--border-subtle)] rounded px-3 py-1.5 text-xs font-mono tabular-nums text-[#E6E8EB] flex items-center gap-3">
          <span className="flex items-center gap-1.5 text-[var(--accent)]">
            <MapPin className="w-3.5 h-3.5" />
            {telemetry.status === 'connected'
              ? `X ${telemetry.position.x.toFixed(1)}  Y ${telemetry.position.y.toFixed(1)}  Z ${telemetry.position.z.toFixed(1)}`
              : 'OFFLINE · NO WORLD FEED'}
          </span>
          <span className="text-[#4B5563]">|</span>
          <span className="text-[#9CA3AF]">
            Chunks: <span className="text-[#E6E8EB]">{loadedChunkCount}</span>
          </span>
          <span className="text-[#4B5563]">|</span>
          <span className="text-[#9CA3AF]">
            Voxels: <span className="text-[#E6E8EB]">{totalVisibleBlocks.toLocaleString()}</span>
          </span>
          {!compact && telemetry.status === 'connected' && (
            <>
              <span className="text-[#4B5563]">|</span>
              <span className="text-[#9CA3AF]">
                Biome: <span className="text-[#E6E8EB]">{telemetry.biome}</span>
              </span>
            </>
          )}
        </div>
      )}

      {/* Play Mode Controls Banner (Top-Center) */}
      {playMode && telemetry.status === 'connected' && (
        <div className="absolute top-12 left-1/2 -translate-x-1/2 pointer-events-none bg-[#14171B]/90 border border-[var(--accent)]/50 rounded px-2.5 py-1 text-[10px] font-mono text-[#E6E8EB] max-w-[94%] truncate flex items-center gap-1.5">
          <span className="w-2 h-2 rounded-full bg-[var(--accent)] shrink-0" />
          <span className="truncate">
            {pointerLocked ? 'Mouse Locked' : 'Click lock / RMB-Drag look'} · WASD (2xW Sprint) · Space Jump · Shift Sneak · LMB Mine · RMB/E/F Open Chest & Place · 1-9 Hotbar · V View · Esc Exit
          </span>
        </div>
      )}

      {/* Active Pathfinding / Build Preview Readout (Top-Right) */}
      {(pathfinding.active || pathfinding.status === 'unreachable' || pathfinding.status === 'blocked' || buildPreview.blocks.length > 0) && (
        <div className="absolute top-3 right-3 bg-[#14171B]/92 border border-[var(--border-subtle)] rounded px-3 py-1.5 text-xs font-mono tabular-nums flex flex-col gap-1 max-w-xs">
          {pathfinding.goalDescription && (
            <div className="flex items-center justify-between gap-3">
              <span className={pathfinding.status === 'unreachable' || pathfinding.status === 'blocked' ? 'text-[#EF4444]' : 'text-[#F97316]'}>
                {pathfinding.status.toUpperCase()}
              </span>
              <span className="text-[#E6E8EB] truncate">{pathfinding.goalDescription}</span>
            </div>
          )}
          {pathfinding.active && (
            <div className="text-[#9CA3AF] text-[11px]">
              Waypoints: {pathfinding.waypoints.length} · Dist: {pathfinding.distanceRemaining}m
              {pathfinding.recoveryAttempts > 0 ? ` · Recovery #${pathfinding.recoveryAttempts}` : ''}
            </div>
          )}
          {pathfinding.status === 'recovering' && pathfinding.lastRecoveryAction && (
            <div className="text-[#F97316] text-[11px]">{pathfinding.lastRecoveryAction}</div>
          )}
          {pathfinding.lastFailureReason && (
            <div className="text-[#EF4444] text-[11px]">{pathfinding.lastFailureReason}</div>
          )}
          {buildPreview.blocks.length > 0 && (
            <div className="text-[#F97316] text-[11px] flex items-center gap-1.5">
              <Layers className="w-3 h-3" />
              Preview: {buildPreview.blueprintName} ({buildPreview.blocks.filter((b) => b.status === 'placed').length}/{buildPreview.blocks.length})
            </div>
          )}
        </div>
      )}

      {/* Honest Empty-World Overlay when Disconnected */}
      {telemetry.status !== 'connected' && loadedChunkCount === 0 && (
        <div className="absolute inset-0 flex items-center justify-center pointer-events-none">
          <div className="pointer-events-auto bg-[#16191E]/95 border border-[#2B323B] rounded-md px-6 py-5 max-w-md text-center">
            <div className="flex items-center justify-center gap-2 text-[#F97316] text-xs font-mono tracking-wider mb-2">
              <Compass className="w-4 h-4" />
              <span>LIVE 3D WORLD VIEWER STANDBY</span>
            </div>
            <h3 className="font-display text-base font-semibold text-[#E6E8EB] mb-1.5">
              Awaiting Observed Minecraft Chunks
            </h3>
            <p className="text-xs text-[#9CA3AF] leading-relaxed mb-4">
              MINEAI renders only real terrain, blocks, and entities streamed from a connected Minecraft Java server. Connect to any Java server (1.8.x–26.3) or start the built-in local test server in Settings.
            </p>
            <div className="flex items-center justify-center gap-2">
              <button
                onClick={() => useMineAIStore.getState().setActiveNav('settings')}
                className="px-3.5 py-2 rounded text-xs font-medium bg-[var(--accent)] text-[var(--accent-contrast)] hover:bg-[var(--accent-hover)] transition-colors whitespace-nowrap shrink-0 cursor-pointer"
              >
                Open Server Connection
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Crisp Pixel-Art Minecraft Survival HUD */}
      {playMode && telemetry.status === 'connected' && (
        <MinecraftHud
          hp={hp}
          food={food}
          armorPoints={armorPoints}
          xpLevel={telemetry.experience.level}
          xpPct={xpPct}
          hotbarSlots={hotbarSlots}
          activeSlot={activeSlot}
          itemTextures={itemTextures}
          crosshairLabel={crosshairTarget?.label ?? null}
        />
      )}

      {/* Open Chest / Container UI Modal */}
      {openContainer?.open && (
        <ChestContainerModal container={openContainer} itemTextures={itemTextures} />
      )}

      {/* Bottom Compact Viewer Control Dock */}
      <div className="absolute bottom-3 left-1/2 -translate-x-1/2 bg-[#14171B]/95 border border-[var(--border-subtle)] rounded-md px-2 py-1.5 flex items-center gap-1.5 max-w-[96%] overflow-x-auto">
        <button
          onClick={togglePlayMode}
          disabled={telemetry.status !== 'connected'}
          className={`px-2.5 py-1 rounded text-[11px] font-semibold flex items-center gap-1.5 transition-colors whitespace-nowrap shrink-0 cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed ${
            playMode
              ? 'bg-[#EF4444] text-white hover:bg-[#DC2626]'
              : 'bg-[var(--accent)] text-[var(--accent-contrast)] hover:bg-[var(--accent-hover)]'
          }`}
          title="Play directly with WASD, mouse look, break, and place blocks like Minecraft"
        >
          <Gamepad2 className="w-3.5 h-3.5" />
          {playMode ? 'Exit Play' : 'Play (WASD)'}
        </button>

        <div className="flex items-center gap-1 pl-1.5 pr-2 border-l border-r border-[var(--border-subtle)]">
          <Video className="w-3.5 h-3.5 text-[#9CA3AF] shrink-0 mr-0.5" />
          {cameraModes.map((m) => (
            <button
              key={m.id}
              onClick={() => {
                if (playMode && m.id !== 'first_person' && m.id !== 'third_person') {
                  setPlayMode(false);
                }
                setCameraMode(m.id);
              }}
              className={`px-2 py-1 rounded text-[11px] font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                cameraMode === m.id
                  ? 'bg-[var(--accent)] text-[var(--accent-contrast)]'
                  : 'text-[#9CA3AF] hover:text-[#E6E8EB] hover:bg-[#22272E]'
              }`}
            >
              {m.label}
            </button>
          ))}
        </div>

        <button
          onClick={() => setShowGrid(!showGrid)}
          className={`px-2 py-1 rounded text-[11px] font-medium flex items-center gap-1 transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
            showGrid ? 'bg-[#252B33] text-[var(--accent)]' : 'text-[#9CA3AF] hover:text-[#E6E8EB]'
          }`}
          title="Toggle Reference Grid"
        >
          <Grid className="w-3 h-3" />
          Grid
        </button>

        <button
          onClick={() => setShowCoords(!showCoords)}
          className={`px-2 py-1 rounded text-[11px] font-medium flex items-center gap-1 transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
            showCoords ? 'bg-[#252B33] text-[var(--accent)]' : 'text-[#9CA3AF] hover:text-[#E6E8EB]'
          }`}
          title="Toggle Coordinate HUD"
        >
          <Eye className="w-3 h-3" />
          Coords
        </button>

        <button
          onClick={triggerCameraReset}
          className="px-2 py-1 rounded text-[11px] font-medium flex items-center gap-1 text-[#9CA3AF] hover:text-[#E6E8EB] hover:bg-[#22272E] transition-colors whitespace-nowrap shrink-0 cursor-pointer"
          title="Reset Camera Position"
        >
          <RotateCcw className="w-3 h-3" />
          Reset
        </button>

        {!playMode && (
          <span className="hidden xl:inline-flex items-center gap-1 pl-2 border-l border-[var(--border-subtle)] text-[11px] text-[#7D8590] whitespace-nowrap shrink-0">
            <Crosshair className="w-3 h-3 text-[#F97316]" />
            Click voxel/entity to inspect · Click Play for WASD
          </span>
        )}
      </div>
    </div>
  );
};
