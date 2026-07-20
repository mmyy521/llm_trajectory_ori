import type { Scene } from "./scene";
import type { ToolCall, Trajectory, Waypoint, WaypointGroup } from "./types";
import { getHandler } from "./primitives";

/** Safe TCP pose outside the table's -Y edge, used before and after a plan. */
export const SAFE_RETRACT_POSITION = { x: 0.30, y: -0.48, z: 0.65 } as const;

function safetyGroup(phase: "start" | "end"): WaypointGroup {
  const toolCall: ToolCall = { name: `trajectory_${phase}_retract`, params: {} };
  return {
    label: phase === "start" ? "安全收回（动作前）" : "安全收回（动作后）",
    toolCall,
    waypoints: [{
      position: SAFE_RETRACT_POSITION,
      label: `retract_outside_table_${phase}`,
    }],
  };
}

export function resolve(
  toolCalls: readonly ToolCall[],
  scene: Scene,
): Trajectory {
  const groups: WaypointGroup[] = [];
  const allWaypoints: Waypoint[] = [];

  if (toolCalls.length > 0) {
    const startSafety = safetyGroup("start");
    groups.push(startSafety);
    allWaypoints.push(...startSafety.waypoints);
  }

  for (const call of toolCalls) {
    const prim = getHandler(call.name);
    const result = prim.handler(scene, call.params);

    // Handler returns either a single Waypoint or Waypoint[] (higher-order)
    const waypoints = Array.isArray(result) ? result : [result];

    const params = Object.entries(call.params || {})
      .map(([k, v]) => `${k}=${JSON.stringify(v)}`)
      .join(", ");

    groups.push({
      label: `${call.name}(${params})`,
      toolCall: call,
      waypoints,
    });

    allWaypoints.push(...waypoints);
  }

  if (toolCalls.length > 0) {
    const endSafety = safetyGroup("end");
    groups.push(endSafety);
    allWaypoints.push(...endSafety.waypoints);
  }

  return {
    metadata: { safeRetractPosition: SAFE_RETRACT_POSITION },
    groups,
    waypoints: allWaypoints,
  };
}
