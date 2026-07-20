import * as THREE from "three";
import { OrbitControls } from "three/examples/jsm/controls/OrbitControls.js";
import type { MujocoState } from "./mujocoLoader";

const WRIST_WIDTH = 320;
const WRIST_HEIGHT = 200;
const WRIST_MOUNT_OFFSET = 0.065;
const OVERHEAD_DEPTH_WIDTH = 320;
const OVERHEAD_DEPTH_HEIGHT = 200;

export interface DepthFrame {
  width: number;
  height: number;
  /** Row-major depth in metres; Infinity means no geometry was observed. */
  data: Float32Array;
  near: number;
  far: number;
}

export interface RendererState {
  scene: THREE.Scene;
  camera: THREE.PerspectiveCamera;
  overheadCamera: THREE.PerspectiveCamera;
  wristCamera: THREE.PerspectiveCamera;
  renderer: THREE.WebGLRenderer;
  overheadRenderer: THREE.WebGLRenderer;
  overheadDepthRenderer: THREE.WebGLRenderer;
  wristRenderer: THREE.WebGLRenderer;
  overheadDepthTarget: THREE.WebGLRenderTarget;
  packedDepthMaterial: THREE.MeshDepthMaterial;
  displayDepthMaterial: THREE.MeshDepthMaterial;
  controls: OrbitControls;
  handBodyId: number;
}

function createCheckerboardTexture(): THREE.CanvasTexture {
  const size = 512;
  const squares = 8;
  const canvas = document.createElement("canvas");
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext("2d")!;

  const sqSize = size / squares;
  for (let i = 0; i < squares; i++) {
    for (let j = 0; j < squares; j++) {
      const dark = (i + j) % 2 === 0;
      ctx.fillStyle = dark ? "#2a3040" : "#323848";
      ctx.fillRect(i * sqSize, j * sqSize, sqSize, sqSize);
    }
  }

  const texture = new THREE.CanvasTexture(canvas);
  texture.wrapS = THREE.RepeatWrapping;
  texture.wrapT = THREE.RepeatWrapping;
  texture.repeat.set(4, 4);
  return texture;
}

export function initRenderer(
  canvas: HTMLCanvasElement,
  overheadCanvas: HTMLCanvasElement,
  overheadDepthCanvas: HTMLCanvasElement,
  wristCanvas: HTMLCanvasElement,
  mujocoState: MujocoState,
): RendererState {
  const scene = new THREE.Scene();

  // Dark gradient background
  scene.background = new THREE.Color(0x1a1a2e);

  // Distance fog — fades objects into the background
  scene.fog = new THREE.Fog(0x1a1a2e, 2.5, 6.0);

  const camera = new THREE.PerspectiveCamera(
    45,
    canvas.clientWidth / canvas.clientHeight,
    0.01,
    100,
  );
  camera.position.set(1.2, -1.2, 1.4);
  camera.up.set(0, 0, 1);
  camera.lookAt(0.4, 0, 0.3);

  // Fixed calibrated-style camera above the centre of the tabletop. Unlike
  // the orbit camera, this pose never changes with mouse interaction.
  const overheadCamera = new THREE.PerspectiveCamera(
    50,
    WRIST_WIDTH / WRIST_HEIGHT,
    0.05,
    3.0,
  );
  overheadCamera.position.set(0.45, 0, 1.3);
  overheadCamera.up.set(0, 1, 0);
  overheadCamera.lookAt(0.45, 0, 0.315);
  overheadCamera.updateMatrixWorld(true);

  // Wrist-mounted RGB-D camera. Three.js cameras look down local -Z; its
  // world pose is updated from MuJoCo's hand body before every render.
  const wristCamera = new THREE.PerspectiveCamera(
    60,
    WRIST_WIDTH / WRIST_HEIGHT,
    0.02,
    2.0,
  );

  const renderer = new THREE.WebGLRenderer({ canvas, antialias: true });
  renderer.setPixelRatio(window.devicePixelRatio);
  renderer.setSize(canvas.clientWidth, canvas.clientHeight);
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFSoftShadowMap;
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.2;

  const overheadRenderer = new THREE.WebGLRenderer({
    canvas: overheadCanvas,
    antialias: true,
    preserveDrawingBuffer: true,
  });
  // Keep the sensor buffer exactly 320x200. Using devicePixelRatio here would
  // upload 640x400 on a DPR=2 display while the OBB overlay and depth frame
  // still use 320x200 coordinates, shifting every box and depth lookup.
  overheadRenderer.setPixelRatio(1);
  overheadRenderer.setSize(WRIST_WIDTH, WRIST_HEIGHT, false);
  overheadRenderer.toneMapping = THREE.ACESFilmicToneMapping;
  overheadRenderer.toneMappingExposure = 1.2;

  // Separate visible depth channel. BasicDepthPacking displays near surfaces
  // brighter and far surfaces darker on the depth preview canvas.
  const overheadDepthRenderer = new THREE.WebGLRenderer({
    canvas: overheadDepthCanvas,
    antialias: false,
    preserveDrawingBuffer: true,
  });
  overheadDepthRenderer.setPixelRatio(1);
  overheadDepthRenderer.setSize(OVERHEAD_DEPTH_WIDTH, OVERHEAD_DEPTH_HEIGHT, false);
  const displayDepthMaterial = new THREE.MeshDepthMaterial({
    depthPacking: THREE.BasicDepthPacking,
  });

  // Packed RGBA depth target used for programmatic metric-depth capture.
  const overheadDepthTarget = new THREE.WebGLRenderTarget(
    OVERHEAD_DEPTH_WIDTH,
    OVERHEAD_DEPTH_HEIGHT,
    {
      minFilter: THREE.NearestFilter,
      magFilter: THREE.NearestFilter,
      format: THREE.RGBAFormat,
      type: THREE.UnsignedByteType,
      depthBuffer: true,
    },
  );
  const packedDepthMaterial = new THREE.MeshDepthMaterial({
    depthPacking: THREE.RGBADepthPacking,
  });

  const wristRenderer = new THREE.WebGLRenderer({
    canvas: wristCanvas,
    antialias: true,
    preserveDrawingBuffer: true,
  });
  wristRenderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
  wristRenderer.setSize(WRIST_WIDTH, WRIST_HEIGHT, false);
  wristRenderer.toneMapping = THREE.ACESFilmicToneMapping;
  wristRenderer.toneMappingExposure = 1.2;

  // Warm key light (main)
  const keyLight = new THREE.DirectionalLight(0xfff0e0, 1.0);
  keyLight.position.set(2, -1.5, 3);
  keyLight.castShadow = true;
  keyLight.shadow.mapSize.width = 2048;
  keyLight.shadow.mapSize.height = 2048;
  keyLight.shadow.camera.near = 0.1;
  keyLight.shadow.camera.far = 10;
  keyLight.shadow.camera.left = -2;
  keyLight.shadow.camera.right = 2;
  keyLight.shadow.camera.top = 2;
  keyLight.shadow.camera.bottom = -2;
  keyLight.shadow.bias = 0;
  keyLight.shadow.normalBias = 0.04;
  scene.add(keyLight);

  // Cool fill light (opposite side, softer)
  const fillLight = new THREE.DirectionalLight(0xc0d0ff, 0.4);
  fillLight.position.set(-1.5, 2, 2);
  scene.add(fillLight);

  // Ambient — subtle, not flat
  const ambient = new THREE.AmbientLight(0x404060, 0.5);
  scene.add(ambient);

  // Hemisphere light — sky/ground gradient
  const hemi = new THREE.HemisphereLight(0x606080, 0x303040, 0.3);
  scene.add(hemi);

  // Checkerboard ground plane (replaces the MuJoCo floor geom visually)
  const groundGeo = new THREE.PlaneGeometry(10, 10);
  const groundMat = new THREE.MeshStandardMaterial({
    map: createCheckerboardTexture(),
    roughness: 0.85,
    metalness: 0.05,
  });
  const ground = new THREE.Mesh(groundGeo, groundMat);
  ground.receiveShadow = true;
  ground.position.z = -0.001; // just below z=0 to avoid z-fighting with MuJoCo floor
  scene.add(ground);

  const controls = new OrbitControls(camera, canvas);
  controls.target.set(0.4, 0, 0.3);
  controls.enableDamping = true;
  controls.dampingFactor = 0.1;
  controls.update();

  const { mj, model } = mujocoState;
  const handBodyId = mj.mj_name2id(
    model,
    mj.mjtObj.mjOBJ_BODY.value,
    "hand",
  );
  if (handBodyId < 0) throw new Error("MuJoCo body 'hand' not found");

  return {
    scene,
    camera,
    overheadCamera,
    wristCamera,
    renderer,
    overheadRenderer,
    overheadDepthRenderer,
    wristRenderer,
    overheadDepthTarget,
    packedDepthMaterial,
    displayDepthMaterial,
    controls,
    handBodyId,
  };
}

/** Attach the wrist camera to the Franka hand and point it along hand +Z. */
export function syncWristCamera(
  state: RendererState,
  mujocoState: MujocoState,
): void {
  const { data } = mujocoState;
  const { wristCamera, handBodyId } = state;
  const pi = handBodyId * 3;
  const mi = handBodyId * 9;
  const m = data.xmat;

  // Columns of MuJoCo's body rotation matrix are its local world-space axes.
  const yAxis = new THREE.Vector3(m[mi + 1], m[mi + 4], m[mi + 7]);
  const zAxis = new THREE.Vector3(m[mi + 2], m[mi + 5], m[mi + 8]);
  wristCamera.position.set(
    data.xpos[pi] + WRIST_MOUNT_OFFSET * zAxis.x,
    data.xpos[pi + 1] + WRIST_MOUNT_OFFSET * zAxis.y,
    data.xpos[pi + 2] + WRIST_MOUNT_OFFSET * zAxis.z,
  );
  wristCamera.up.copy(yAxis);
  wristCamera.lookAt(wristCamera.position.clone().add(zAxis));
  wristCamera.updateMatrixWorld(true);
}

export function handleResize(
  state: RendererState,
  width: number,
  height: number,
): void {
  state.camera.aspect = width / height;
  state.camera.updateProjectionMatrix();
  state.renderer.setSize(width, height);
}

export function render(state: RendererState): void {
  state.controls.update();
  state.renderer.render(state.scene, state.camera);
  state.overheadRenderer.render(state.scene, state.overheadCamera);

  const previousOverride = state.scene.overrideMaterial;
  const previousBackground = state.scene.background;
  const previousFog = state.scene.fog;
  state.scene.overrideMaterial = state.displayDepthMaterial;
  state.scene.background = new THREE.Color(0x000000);
  state.scene.fog = null;
  state.overheadDepthRenderer.render(state.scene, state.overheadCamera);
  state.scene.overrideMaterial = previousOverride;
  state.scene.background = previousBackground;
  state.scene.fog = previousFog;

  state.wristRenderer.render(state.scene, state.wristCamera);
}

/** Capture the fixed overhead camera depth as metric values in metres. */
export function captureOverheadDepth(state: RendererState): DepthFrame {
  const { scene, overheadCamera: camera, renderer, overheadDepthTarget: target } = state;
  const previousOverride = scene.overrideMaterial;
  const previousBackground = scene.background;
  const previousFog = scene.fog;

  scene.overrideMaterial = state.packedDepthMaterial;
  scene.background = new THREE.Color(0xffffff);
  scene.fog = null;
  renderer.setRenderTarget(target);
  renderer.clear();
  renderer.render(scene, camera);

  const packed = new Uint8Array(OVERHEAD_DEPTH_WIDTH * OVERHEAD_DEPTH_HEIGHT * 4);
  renderer.readRenderTargetPixels(
    target,
    0,
    0,
    OVERHEAD_DEPTH_WIDTH,
    OVERHEAD_DEPTH_HEIGHT,
    packed,
  );
  renderer.setRenderTarget(null);
  scene.overrideMaterial = previousOverride;
  scene.background = previousBackground;
  scene.fog = previousFog;

  const depth = new Float32Array(OVERHEAD_DEPTH_WIDTH * OVERHEAD_DEPTH_HEIGHT);
  for (let i = 0; i < depth.length; i++) {
    const p = i * 4;
    // Inverse of Three.js RGBADepthPacking (24+ bits of normalized depth).
    const normalized =
      packed[p] / 4294967296 +
      packed[p + 1] / 16777216 +
      packed[p + 2] / 65536 +
      packed[p + 3] / 256;
    if (normalized >= 0.999999) {
      depth[i] = Infinity;
      continue;
    }
    const viewZ = (camera.near * camera.far) /
      ((camera.far - camera.near) * normalized - camera.far);
    depth[i] = -viewZ;
  }

  return {
    width: OVERHEAD_DEPTH_WIDTH,
    height: OVERHEAD_DEPTH_HEIGHT,
    data: depth,
    near: camera.near,
    far: camera.far,
  };
}
