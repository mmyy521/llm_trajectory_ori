import type { PrimitiveDef, Waypoint } from "./types";
import { offsetPosition } from "./types";

// ── Atomic primitives ──

const move_to_point: PrimitiveDef = {
  name: "move_to_point",
  description: "Move the end-effector to the named object's position.",
  parameters: {
    type: "object",
    properties: {
      point_name: { type: "string", description: "Name of the target object" },
    },
    required: ["point_name"],
  },
  handler: (scene, params) => {
    const obj = scene.getObject(params.point_name as string);
    return { position: obj.position, label: `move_to(${params.point_name})` };
  },
};

const move_to_point_offset: PrimitiveDef = {
  name: "move_to_point_offset",
  description: "Move to a position offset from the named object.",
  parameters: {
    type: "object",
    properties: {
      point_name: { type: "string", description: "Name of the object" },
      x_offset: { type: "number", description: "X offset in meters" },
      y_offset: { type: "number", description: "Y offset in meters" },
      z_offset: { type: "number", description: "Z offset in meters" },
    },
    required: ["point_name", "x_offset", "y_offset", "z_offset"],
  },
  handler: (scene, params) => {
    const obj = scene.getObject(params.point_name as string);
    const pos = offsetPosition(
      obj.position,
      params.x_offset as number,
      params.y_offset as number,
      params.z_offset as number,
    );
    return { position: pos, label: `move_to_offset(${params.point_name})` };
  },
};

const open_gripper: PrimitiveDef = {
  name: "open_gripper",
  description: "Open the gripper to release an object.",
  parameters: { type: "object", properties: {}, required: [] },
  handler: () => ({ gripper: "open", label: "open_gripper" }),
};

const close_gripper: PrimitiveDef = {
  name: "close_gripper",
  description: "Close the gripper to grasp an object.",
  parameters: { type: "object", properties: {}, required: [] },
  handler: () => ({ gripper: "close", label: "close_gripper" }),
};

const wait_prim: PrimitiveDef = {
  name: "wait",
  description: "Pause execution for the specified duration.",
  parameters: {
    type: "object",
    properties: { seconds: { type: "number", description: "Duration in seconds" } },
    required: ["seconds"],
  },
  handler: (_scene, params) => ({
    wait: params.seconds as number,
    label: `wait(${params.seconds})`,
  }),
};

// ── Higher-order primitives (return Waypoint[]) ──

const pick: PrimitiveDef = {
  name: "pick",
  description: "Pick up an object. Approaches from above, opens gripper, lowers to object, closes gripper, and lifts up.",
  parameters: {
    type: "object",
    properties: {
      object_name: { type: "string", description: "Name of the object to pick up" },
    },
    required: ["object_name"],
  },
  handler: (scene, params): Waypoint[] => {
    const name = params.object_name as string;
    const obj = scene.getObject(name);
    const above = offsetPosition(obj.position, 0, 0, 0.10);
    const lift = offsetPosition(obj.position, 0, 0, 0.15);
    return [
      { position: above, label: `approach_above(${name})` },
      { wait: 0.3, label: "settle" },
      { gripper: "open", label: "open_gripper" },
      { position: obj.position, label: `lower_to(${name})` },
      { wait: 0.3, label: "settle" },
      { gripper: "close", label: "close_gripper" },
      { wait: 0.3, label: "settle" },
      { position: lift, label: `lift(${name})` },
    ];
  },
};

const pick_marker: PrimitiveDef = {
  name: "pick_marker",
  description: "Pick up the horizontally placed marker after rotating the wrist 90 degrees to align the parallel jaws with it.",
  parameters: { type: "object", properties: {}, required: [] },
  handler: (scene): Waypoint[] => {
    const name = "marker";
    const obj = scene.getObject(name);
    const above = offsetPosition(obj.position, 0, 0, 0.10);
    const lift = offsetPosition(obj.position, 0, 0, 0.15);
    return [
      { position: above, label: `approach_above(${name})` },
      { wait: 0.3, label: "approach_settle" },
      { wristRotation: Math.PI / 2, label: `align_gripper_with(${name})` },
      { wait: 0.2, label: "wrist_alignment_settle" },
      { gripper: "open", label: "open_gripper" },
      { position: obj.position, lockWrist: true, label: `lower_to(${name})` },
      { wait: 0.3, label: "grasp_alignment_settle" },
      { gripper: "close", label: "close_gripper" },
      { wait: 0.3, label: "grasp_settle" },
      { position: lift, lockWrist: true, label: `lift(${name})` },
    ];
  },
};

const place: PrimitiveDef = {
  name: "place",
  description: "Place the currently held object at a target location. Moves above target, opens gripper to drop, then lifts away.",
  parameters: {
    type: "object",
    properties: {
      target_name: { type: "string", description: "Name of the target object/location to place at" },
      z_offset: { type: "number", description: "Height above target to release (default 0.08)" },
    },
    required: ["target_name"],
  },
  handler: (scene, params): Waypoint[] => {
    const name = params.target_name as string;
    const obj = scene.getObject(name);
    const dropHeight = (params.z_offset as number) ?? 0.08;
    // First get directly above the target (high), then lower straight down
    const approachHigh = offsetPosition(obj.position, 0, 0, 0.15);
    const releaseHeight = dropHeight;
    const release = offsetPosition(obj.position, 0, 0, releaseHeight);
    const liftAway = offsetPosition(obj.position, 0, 0, 0.15);
    return [
      { position: approachHigh, label: `approach_above(${name})` },
      { wait: 0.3, label: "settle" },
      { position: release, label: `lower_to(${name})` },
      { wait: 0.2, label: "settle" },
      { gripper: "open", label: "release" },
      { wait: 0.2, label: "settle" },
      { position: liftAway, label: `lift_away(${name})` },
    ];
  },
};

const flip_180: PrimitiveDef = {
  name: "flip_180",
  description: "Pick up an object, rotate the wrist by 180 degrees, and release it so its orientation is reversed.",
  parameters: {
    type: "object",
    properties: {
      object_name: { type: "string", description: "Exact name of the object to flip" },
    },
    required: ["object_name"],
  },
  handler: (scene, params): Waypoint[] => {
    const name = params.object_name as string;
    const obj = scene.getObject(name);
    const above = offsetPosition(obj.position, 0, 0, 0.10); //定义位置是物体z轴加0.1m
    const lift = offsetPosition(obj.position, 0, 0, 0.10);
    return [
      //
      { position: above, label: `approach_above(${name})` }, //移动到物体正上方
      // { wristRotation: Math.PI / 2, label: `align_gripper_90(${name})` },//腕部第七关节旋转 90°
      { gripper: "open", label: "open_gripper" }, //打开夹爪
      { position: obj.position, lockWrist: true, label: `lower_to(${name})` }, //将夹爪下降到物体中心坐标
      
      { wait: 0.2, label: "alignment_settle" }, //等待一下
      { gripper: "close", label: "close_gripper" }, //闭合夹爪
      { wait: 0.3, label: "grasp_settle" }, 
      { position: lift, lockWrist: true, label: `lift(${name})` },//将香蕉抬起
      { wristRotation: Math.PI, label: `flip_180(${name})` }, //旋转180度
      { wait: 0.4, label: "flip_settle" }, //
      { position: obj.position, lockWrist: true, label: `lower_to(${name})` }, //下降到原本的高度
      { gripper: "open", label: `release_flipped(${name})` }, //打开夹爪
      { wait: 0.5, label: "drop_settle" },
      { position: lift, lockWrist: true, label: `lift_away(${name})` }, //最后抬起夹爪
      { wristRotation: -Math.PI, label: `restore_wrist(${name})` },
      { wait: 0.2, label: "wrist_restore_settle" },
    ];
  },
};

// const flip_x_90: PrimitiveDef = {
//   name: "flip_x_90",
//   description: "Pick up an object, place one edge on the table as a pivot, then roll it 90 degrees around that supported edge.",
//   parameters: {
//     type: "object",
//     properties: {
//       object_name: { type: "string", description: "Exact name of the object to turn over" },
//     },
//     required: ["object_name"],
//   },
//   handler: (scene, params): Waypoint[] => {
//     const name = params.object_name as string;
//     const obj = scene.getObject(name);
//     const above = offsetPosition(obj.position, 0, 0, 0.10);
//     const lift = offsetPosition(obj.position, 0, 0, 0.12);
//     const tableHeight = scene.tableBounds?.height ?? obj.position.z - 0.02;
//     const pivotRadius = 0.022;
//     const pivotY = obj.position.y - pivotRadius;
//     const startDy = obj.position.y - pivotY;
//     const startDz = obj.position.z - tableHeight;
//     const pivotPoint = (angle: number) => ({
//       x: obj.position.x,
//       y: pivotY + startDy * Math.cos(angle) - startDz * Math.sin(angle),
//       z: tableHeight + startDy * Math.sin(angle) + startDz * Math.cos(angle),
//     });
//     const pivot90 = pivotPoint(Math.PI / 2);
//     const releaseRetreat = offsetPosition(pivot90, 0, -0.06, 0.06);
//     return [
//       { position: above, label: `approach_above(${name})` },
//       // { wristRotation: Math.PI / 2, label: `align_gripper_90(${name})` },
//       { gripper: "open", label: "open_gripper" },
//       { position: obj.position, lockWrist: true, label: `lower_to(${name})` },
//       { gripper: "close", label: "close_gripper" },
//       { wait: 0.3, label: "grasp_settle" },
//       { position: lift, lockWrist: true, label: `lift(${name})` },
//       // { position: obj.position, preserveOrientation: true, label: `set_pivot_edge(${name})` },
//       // { wait: 0.5, label: "pivot_contact_settle" },
//       // { position: pivot30, toolRotation: { axis: "x", angle: Math.PI / 6, frame: "local" }, label: `pivot_flip_30(${name})` },
//       // { wait: 0.2, label: "pivot_30_settle" },
//       // { position: pivot60, toolRotation: { axis: "x", angle: Math.PI / 6, frame: "local" }, label: `pivot_flip_60(${name})` },
//       // { wait: 0.2, label: "pivot_60_settle" },
//       //第二个臂旋转
//       { position: pivot90, toolRotation: { axis: "x", angle: Math.PI / 2, frame: "local" }, label: `pivot_flip_90(${name})` },
      
//       //腕部的臂旋转
//       // { wristRotation: Math.PI, label: `flip_180(${name})` }, //旋转180度
//       { wait: 0.5, label: "pivot_90_settle" },
//       { gripper: "open", label: `release_x_flipped(${name})` },
//       { wait: 0.6, label: "release_settle" },
//       { position: releaseRetreat, preserveOrientation: true, label: `retreat_sideways(${name})` },
//       { wait: 0.2, label: "retreat_settle" },
//       { position: lift, label: `lift_away(${name})` },
//     ];
//   },
// };

const edge_flip_90: PrimitiveDef = {
  name: "edge_flip_90",
  description: "Flip a cube 90 degrees using one bottom edge as a table-supported pivot, then release and retreat sideways.",
  parameters: {
    type: "object",
    properties: {
      object_name: { type: "string", description: "Exact name of the cube to flip over one edge" },
    },
    required: ["object_name"],
  },
  handler: (scene, params): Waypoint[] => {
    const name = params.object_name as string;
    const obj = scene.getObject(name);
    const tableHeight = scene.tableBounds?.height ?? obj.position.z - 0.03;
    const halfSize = 0.03;
    const above = offsetPosition(obj.position, 0, 0, 0.10);
    const slightLift = offsetPosition(obj.position, 0, 0, 0.04);
    // The +X pivot moves the centre one cube edge toward -Y (right).
    // Shift one edge toward +Y (left) first, so the final centre returns to
    // the cube's original tabletop Y coordinate after the 90-degree flip.
    const leftShift = halfSize * 2;
    const shiftedLift = offsetPosition(slightLift, 0, leftShift, 0);
    const shiftedTablePosition = offsetPosition(obj.position, 0, leftShift, 0);

    // Pivot line is the cube's bottom edge parallel to world X.
    const pivotY = shiftedTablePosition.y - halfSize;
    const startDy = halfSize;
    const startDz = shiftedTablePosition.z - tableHeight;
    const pivotPoint = (angle: number) => ({
      x: shiftedTablePosition.x,
      y: pivotY + startDy * Math.cos(angle) - startDz * Math.sin(angle),
      z: tableHeight + startDy * Math.sin(angle) + startDz * Math.cos(angle),
    });

    const finalPosition = pivotPoint(Math.PI / 2);
    const pivotWaypoints: Waypoint[] = [
      {
        position: pivotPoint(Math.PI / 4),
        toolRotation: { axis: "x", angle: Math.PI / 4, frame: "world" },
        label: `edge_pivot_45(${name})`,
      },
      { wait: 0.25, label: "edge_pivot_45_settle" },
      {
        position: finalPosition,
        toolRotation: { axis: "x", angle: Math.PI / 4, frame: "world" },
        label: `edge_pivot_90(${name})`,
      },
    ];
    const sideRetreat = offsetPosition(finalPosition, 0, -0.08, 0.06);
    const liftAway = offsetPosition(sideRetreat, 0, 0, 0.08);

    return [
      { position: above, label: `approach_above(${name})` },
      { gripper: "open", label: "open_gripper" },
      { position: obj.position, label: `lower_to(${name})` },
      { gripper: "close", label: "close_gripper" },
      { wait: 0.4, label: "grasp_settle" },
      { position: slightLift, lockWrist: true, label: `slight_lift(${name})` },
      { wait: 0.2, label: "lift_settle" },
      { position: shiftedLift, lockWrist: true, label: `shift_left_before_pivot(${name})` },
      { wait: 0.2, label: "left_shift_settle" },
      { position: shiftedTablePosition, lockWrist: true, label: `set_bottom_edge_on_table(${name})` },
      { wait: 0.5, label: "pivot_edge_contact_settle" },
      ...pivotWaypoints,
      { wait: 0.5, label: "new_face_contact_settle" },
      { gripper: "open", label: `release_edge_flipped(${name})` },
      { wait: 0.5, label: "release_settle" },
      { position: sideRetreat, preserveOrientation: true, label: `retreat_sideways(${name})` },
      { wait: 0.2, label: "retreat_settle" },
      { position: liftAway, label: `lift_away(${name})` },
    ];
  },
};

// ── Registry ──

// Only higher-order primitives are exposed to the LLM as tools
const LLM_PRIMITIVES: readonly PrimitiveDef[] = [pick, pick_marker, place, flip_180, edge_flip_90, move_to_point, move_to_point_offset, open_gripper, close_gripper, wait_prim];

// All primitives (including atomic) for the transpiler
export const ALL_PRIMITIVES: readonly PrimitiveDef[] = [
  move_to_point, move_to_point_offset, open_gripper, close_gripper, wait_prim,
  pick, pick_marker, place, flip_180, edge_flip_90,
];

const registry = new Map<string, PrimitiveDef>(
  ALL_PRIMITIVES.map((p) => [p.name, p]),
);

export function getHandler(name: string): PrimitiveDef {
  const prim = registry.get(name);
  if (!prim) {
    throw new Error(
      `Unknown primitive '${name}'. Available: ${[...registry.keys()].join(", ")}`,
    );
  }
  return prim;
}

export function toOpenAITools(): object[] {
  return LLM_PRIMITIVES.map((p) => ({
    type: "function" as const,
    function: {
      name: p.name,
      description: p.description,
      parameters: p.parameters,
    },
  }));
}

export function registeredNames(): string[] {
  return [...registry.keys()];
}
