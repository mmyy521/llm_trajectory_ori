import * as THREE from "three";
import { captureOverheadDepth, type RendererState } from "./threeRenderer";
import type { MujocoState } from "./mujocoLoader";

export interface InferenceResult {
  class_name: string;
  confidence: number;
  /** Four OBB corners: [x1,y1,x2,y2,x3,y3,x4,y4], top-left origin. */
  coordinates: number[];
}

export interface Yolov8Inference {
  header: { frame_id: string; stamp: number };
  yolov8_inference: InferenceResult[];
}

/** Maximum camera-to-ground-truth XYZ error accepted as a correct detection. */
export const POSITION_MATCH_THRESHOLD_METERS = 0.10;

export interface TargetPoint {
  /** Index of the source detection in yolov8_inference. */
  detectionIndex: number;
  class_name: string;
  /** Depth-derived world coordinates and object yaw; null if depth is unavailable. */
  data: [number, number, number, number] | null;
  /** Ground-truth MuJoCo body-origin world coordinates. */
  actual: [number, number, number] | null;
  /** Euclidean distance between actual and depth-derived XYZ, in metres. */
  error: number | null;
}

const ALLOWED_CLASSES = new Set([
  "green_cube",
  "red_cube",
  "yellow_cube",
  "banana",
]);

function canvasToBlob(canvas: HTMLCanvasElement): Promise<Blob> {
  return new Promise((resolve, reject) => {
    canvas.toBlob(
      (blob) => blob ? resolve(blob) : reject(new Error("Failed to encode overhead RGB frame")),
      "image/jpeg",
      0.92,
    );
  });
}

/** Send the rendered overhead RGB frame to the Python YOLOv8-OBB service. */
export async function detectOverheadObjects(
  state: RendererState,
): Promise<Yolov8Inference> {
  const image = await canvasToBlob(state.overheadRenderer.domElement);
  const form = new FormData();
  form.append("image", image, "overhead.jpg");

  const response = await fetch("/yolo-api/detect", {
    method: "POST",
    body: form,
  });
  if (!response.ok) {
    const detail = await response.text();
    throw new Error(`YOLO API ${response.status}: ${detail}`);
  }

  const inference = await response.json() as Yolov8Inference;
  inference.yolov8_inference = inference.yolov8_inference.filter(
    (item) => ALLOWED_CLASSES.has(item.class_name) && item.coordinates.length === 8,
  );
  return inference;
}

/** Convert each OBB centre plus metric depth into world [x,y,z,yaw]. */
export function detectionsToTargetPoints(
  state: RendererState,
  inference: Yolov8Inference,
  mujocoState: MujocoState,
): TargetPoint[] {
  const frame = captureOverheadDepth(state);
  const camera = state.overheadCamera;
  camera.updateMatrixWorld(true);

  const fy = frame.height / (2 * Math.tan(THREE.MathUtils.degToRad(camera.fov) / 2));
  const fx = fy * camera.aspect;
  const cx = frame.width / 2;
  const cy = frame.height / 2;

  const sampleDepth = (u: number, v: number, radius: number): number => {
    const samples: number[] = [];
    for (let dy = -radius; dy <= radius; dy++) {
      for (let dx = -radius; dx <= radius; dx++) {
        const x = Math.max(0, Math.min(frame.width - 1, Math.round(u + dx)));
        const topY = Math.max(0, Math.min(frame.height - 1, Math.round(v + dy)));
        const webglY = frame.height - 1 - topY;
        const depth = frame.data[webglY * frame.width + x];
        // Values at the near plane usually mean an all-zero/invalid packed
        // depth pixel rather than a real surface.
        if (Number.isFinite(depth) && depth > camera.near + 0.005 && depth < camera.far) {
          samples.push(depth);
        }
      }
    }
    // Lower quartile rejects table pixels around an OBB centre.
    samples.sort((a, b) => a - b);
    return samples.length ? samples[Math.floor(samples.length * 0.25)] : Infinity;
  };

  const sampleRaycastDepth = (u: number, v: number, radius: number): number => {
    const samples: number[] = [];
    const raycaster = new THREE.Raycaster();
    const step = Math.max(1, Math.floor(radius / 4));
    for (let dy = -radius; dy <= radius; dy += step) {
      for (let dx = -radius; dx <= radius; dx += step) {
        const px = Math.max(0, Math.min(frame.width - 1, u + dx));
        const py = Math.max(0, Math.min(frame.height - 1, v + dy));
        raycaster.setFromCamera(
          new THREE.Vector2(px / frame.width * 2 - 1, 1 - py / frame.height * 2),
          camera,
        );
        const hit = raycaster.intersectObjects(state.scene.children, true).find((intersection) => {
          const mesh = intersection.object as THREE.Mesh;
          if (!mesh.isMesh || !mesh.visible) return false;
          const materials = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
          return materials.some((material) => material.visible && material.opacity > 0.01);
        });
        if (!hit) continue;
        const cameraPoint = hit.point.clone().applyMatrix4(camera.matrixWorldInverse);
        const depth = -cameraPoint.z;
        if (depth > camera.near + 0.005 && depth < camera.far) samples.push(depth);
      }
    }
    samples.sort((a, b) => a - b);
    return samples.length ? samples[Math.floor(samples.length * 0.25)] : Infinity;
  };

  const targets: TargetPoint[] = [];
  for (const [detectionIndex, detection] of inference.yolov8_inference.entries()) {
    const c = detection.coordinates;
    const u = (c[0] + c[2] + c[4] + c[6]) / 4;
    const v = (c[1] + c[3] + c[5] + c[7]) / 4;
    // A curved or rotated object (especially banana) may not occupy the exact
    // centre of its OBB. Scale the search window with the shorter box edge,
    // capped to avoid sampling unrelated nearby objects.
    const edge01 = Math.hypot(c[2] - c[0], c[3] - c[1]);
    const edge12 = Math.hypot(c[4] - c[2], c[5] - c[3]);
    const sampleRadius = Math.max(3, Math.min(12, Math.round(Math.min(edge01, edge12) * 0.35)));
    let depth = sampleDepth(u, v, sampleRadius);
    if (!Number.isFinite(depth)) {
      depth = sampleRaycastDepth(u, v, sampleRadius);
    }

    const imageAngle = Math.atan2(c[3] - c[1], c[2] - c[0]);
    const worldDirection = new THREE.Vector3(
      Math.cos(imageAngle),
      -Math.sin(imageAngle),
      0,
    ).transformDirection(camera.matrixWorld);
    const yaw = Math.atan2(worldDirection.y, worldDirection.x);

    let bodyId = mujocoState.mj.mj_name2id(
      mujocoState.model,
      mujocoState.mj.mjtObj.mjOBJ_BODY.value,
      detection.class_name,
    );
    // Some mujoco-js builds do not reliably resolve dynamically supplied
    // strings through mj_name2id. Fall back to enumerating body names.
    if (!(bodyId >= 0)) {
      const wantedName = detection.class_name.trim().toLowerCase();
      bodyId = -1;
      for (let candidateId = 0; candidateId < mujocoState.model.nbody; candidateId++) {
        const candidateName = mujocoState.mj.mj_id2name(
          mujocoState.model,
          mujocoState.mj.mjtObj.mjOBJ_BODY.value,
          candidateId,
        );
        if (candidateName?.trim().toLowerCase() === wantedName) {
          bodyId = candidateId;
          break;
        }
      }
    }
    const actual: [number, number, number] | null = bodyId >= 0
      ? [
          Number(mujocoState.data.xpos[bodyId * 3].toFixed(4)),
          Number(mujocoState.data.xpos[bodyId * 3 + 1].toFixed(4)),
          Number(mujocoState.data.xpos[bodyId * 3 + 2].toFixed(4)),
        ]
      : null;
    let projected: [number, number, number, number] | null = null;
    if (Number.isFinite(depth)) {
      const cameraPoint = new THREE.Vector3(
        (u - cx) * depth / fx,
        -(v - cy) * depth / fy,
        -depth,
      );
      const worldPoint = cameraPoint.applyMatrix4(camera.matrixWorld);
      projected = [
        Number(worldPoint.x.toFixed(4)),
        Number(worldPoint.y.toFixed(4)),
        Number(worldPoint.z.toFixed(4)),
        Number(yaw.toFixed(4)),
      ];
    }
    const error = actual === null || projected === null ? null : Number(Math.hypot(
      actual[0] - projected[0],
      actual[1] - projected[1],
      actual[2] - projected[2],
    ).toFixed(4));

    targets.push({
      detectionIndex,
      class_name: detection.class_name,
      data: projected,
      actual,
      error,
    });
  }
  return targets;
}
