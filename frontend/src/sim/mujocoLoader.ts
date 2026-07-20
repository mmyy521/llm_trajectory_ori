// Load MuJoCo WASM and scene model with all mesh dependencies

import loadMujocoModule from "mujoco-js";

export interface MujocoState {
  mj: any;
  model: any;
  data: any;
  /** Restore all qpos, qvel, ctrl to initial state */
  resetScene: () => void;
  /** Replace the state restored by resetScene with the current simulation state. */
  saveResetState: () => void;
}

const MUJOCO_BASE_PATH = "/mujoco/";

// Singleton: only load once
let loadPromise: Promise<MujocoState> | null = null;

export function loadMujoco(): Promise<MujocoState> {
  if (!loadPromise) {
    loadPromise = doLoad();
  }
  return loadPromise;
}

async function doLoad(): Promise<MujocoState> {
  // Start the WASM init (the longest pole, ~800ms download + compile) and both
  // XML fetches immediately. As soon as the panda XML lands, begin fetching all
  // mesh bytes in parallel — these only need the file list, not the WASM module,
  // so the ~800ms of mesh downloads overlap the WASM download instead of running
  // strictly after it.
  const mjPromise = initWasm();
  const pandaXmlPromise = fetchText(`${MUJOCO_BASE_PATH}franka_emika_panda/panda.xml`);
  const sceneXmlPromise = fetchText(`${MUJOCO_BASE_PATH}scene.xml`);
  const meshDataPromise = pandaXmlPromise.then(fetchMeshBuffers);
  const bananaMeshPromise = fetchBuffer(`${MUJOCO_BASE_PATH}assets/banana.obj`);

  const [mj, pandaXml, sceneXml, meshData, bananaMesh] = await Promise.all([
    mjPromise,
    pandaXmlPromise,
    sceneXmlPromise,
    meshDataPromise,
    bananaMeshPromise,
  ]);

  // Merge XMLs and write everything (meshes + scene) into the VFS — needs mj.
  const mergedXml = buildMergedScene(pandaXml, sceneXml);
  mkdirRecursive(mj, "/working/franka_emika_panda");
  mj.FS.writeFile("/working/scene.xml", mergedXml);
  mj.FS.writeFile("/working/franka_emika_panda/panda.xml", pandaXml);
  writeMeshBuffers(mj, meshData);
  mkdirRecursive(mj, "/working/franka_emika_panda/assets");
  mj.FS.writeFile("/working/franka_emika_panda/assets/banana.obj", new Uint8Array(bananaMesh));

  const model = mj.MjModel.loadFromXML("/working/scene.xml");
  const data = new mj.MjData(model);

  // Apply home keyframe to arm joints only (first 9 qpos: 7 arm + 2 finger)
  if (model.nkey > 0) {
    const ARM_NQ = 9;
    for (let i = 0; i < ARM_NQ; i++) data.qpos[i] = model.key_qpos[i];
    for (let i = 0; i < model.nu; i++) data.ctrl[i] = model.key_ctrl[i];
  }

  mj.mj_forward(model, data);

  // Init mocap to hand position
  const handId = mj.mj_name2id(model, mj.mjtObj.mjOBJ_BODY.value, "hand");
  if (handId >= 0 && data.mocap_pos.length >= 3) {
    data.mocap_pos[0] = data.xpos[handId * 3 + 0];
    data.mocap_pos[1] = data.xpos[handId * 3 + 1];
    data.mocap_pos[2] = data.xpos[handId * 3 + 2];
    if (data.mocap_quat.length >= 4) {
      data.mocap_quat[0] = data.xquat[handId * 4 + 0];
      data.mocap_quat[1] = data.xquat[handId * 4 + 1];
      data.mocap_quat[2] = data.xquat[handId * 4 + 2];
      data.mocap_quat[3] = data.xquat[handId * 4 + 3];
    }
  }

  // Save initial state for scene reset
  const initQpos = new Float64Array(model.nq);
  const initQvel = new Float64Array(model.nv);
  const initCtrl = new Float64Array(model.nu);
  function saveResetState() {
    for (let i = 0; i < model.nq; i++) initQpos[i] = data.qpos[i];
    for (let i = 0; i < model.nv; i++) initQvel[i] = data.qvel[i];
    for (let i = 0; i < model.nu; i++) initCtrl[i] = data.ctrl[i];
  }
  saveResetState();

  function resetScene() {
    for (let i = 0; i < model.nq; i++) data.qpos[i] = initQpos[i];
    for (let i = 0; i < model.nv; i++) data.qvel[i] = initQvel[i];
    for (let i = 0; i < model.nu; i++) data.ctrl[i] = initCtrl[i];
    mj.mj_forward(model, data);
  }

  return { mj, model, data, resetScene, saveResetState };
}

async function initWasm(): Promise<any> {
  return await loadMujocoModule();
}

interface MeshFile {
  file: string;
  buffer: ArrayBuffer;
}

interface MeshData {
  meshdir: string;
  files: MeshFile[];
}

// Fetch all mesh bytes in parallel. Only needs the panda XML (for the file list),
// NOT the WASM module — so this can run concurrently with the WASM download.
async function fetchMeshBuffers(pandaXml: string): Promise<MeshData> {
  const parser = new DOMParser();
  const doc = parser.parseFromString(pandaXml, "text/xml");
  const meshdir = doc.querySelector("compiler")?.getAttribute("meshdir") || "assets";

  const meshFiles = new Set<string>();
  for (const mesh of doc.querySelectorAll("mesh[file]")) {
    const file = mesh.getAttribute("file");
    if (file) meshFiles.add(file);
  }

  const meshBasePath = `${MUJOCO_BASE_PATH}franka_emika_panda/${meshdir}/`;
  const results = await Promise.all([...meshFiles].map(async (file): Promise<MeshFile | null> => {
    try {
      const response = await fetch(meshBasePath + file);
      if (!response.ok) return null;
      return { file, buffer: await response.arrayBuffer() };
    } catch {
      return null; // skip failed meshes
    }
  }));

  return { meshdir, files: results.filter((r): r is MeshFile => r !== null) };
}

// Write already-fetched mesh bytes into MuJoCo's virtual filesystem (needs mj).
function writeMeshBuffers(mj: any, meshData: MeshData): void {
  const vfsMeshDir = `/working/franka_emika_panda/${meshData.meshdir}`;
  mkdirRecursive(mj, "/working/franka_emika_panda");
  mkdirRecursive(mj, vfsMeshDir);
  for (const { file, buffer } of meshData.files) {
    mj.FS.writeFile(`${vfsMeshDir}/${file}`, new Uint8Array(buffer));
  }
}

function buildMergedScene(pandaXml: string, sceneXml: string): string {
  const pandaInner = pandaXml
    .replace(/<mujoco[^>]*>/, "")
    .replace(/<\/mujoco>/, "")
    .replace('meshdir="assets"', 'meshdir="franka_emika_panda/assets"')
    // Boost gripper 4x
    .replace('forcerange="-100 100" ctrlrange="0 255"', 'forcerange="-400 400" ctrlrange="0 255"')
    .replace('gainprm="0.01568627451 0 0" biasprm="0 -100 -10"', 'gainprm="0.06274509804 0 0" biasprm="0 -400 -40"')
    .trim();

  return sceneXml.replace(
    /<include\s+file="franka_emika_panda\/panda.xml"\s*\/>/,
    pandaInner,
  );
}

function mkdirRecursive(mj: any, path: string): void {
  const parts = path.split("/").filter(Boolean);
  let current = "";
  for (const part of parts) {
    current += `/${part}`;
    try { mj.FS.mkdir(current); } catch { /* exists */ }
  }
}

async function fetchText(url: string): Promise<string> {
  const response = await fetch(url);
  if (!response.ok) throw new Error(`Failed to fetch ${url}: ${response.status}`);
  return response.text();
}

async function fetchBuffer(url: string): Promise<ArrayBuffer> {
  const response = await fetch(url);
  if (!response.ok) throw new Error(`Failed to fetch ${url}: ${response.status}`);
  return response.arrayBuffer();
}
