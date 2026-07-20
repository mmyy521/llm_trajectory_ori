import { describe, it, expect } from "vitest";
import { Scene } from "../src/core/scene";
import {
  getHandler,
  registeredNames,
  toOpenAITools,
} from "../src/core/primitives";

const scene = new Scene("test", [
  { name: "Banana", position: { x: 0.3, y: 0.1, z: 0.02 }, category: "fruit" },
  { name: "Bowl", position: { x: 0.7, y: 0.0, z: 0.0 }, category: "container" },
]);

describe("registry", () => {
  it("has all primitives registered", () => {
    const names = registeredNames();
    expect(names).toContain("move_to_point");
    expect(names).toContain("move_to_point_offset");
    expect(names).toContain("open_gripper");
    expect(names).toContain("close_gripper");
    expect(names).toContain("wait");
    expect(names).toContain("pick");
    expect(names).toContain("place");
    expect(names).toContain("flip_180");
    expect(names).toContain("flip_x_90");
    expect(names).toContain("edge_flip_90");
  });

  it("throws on unknown primitive", () => {
    expect(() => getHandler("fly_away")).toThrow("fly_away");
  });
});

describe("toOpenAITools", () => {
  it("generates valid schemas", () => {
    const tools = toOpenAITools();
    expect(tools.length).toBeGreaterThanOrEqual(5);
    const move = tools.find(
      (t: any) => t.function.name === "move_to_point",
    ) as any;
    expect(move.type).toBe("function");
    expect(move.function.parameters.properties.point_name.type).toBe("string");
  });

  it("includes higher-order primitives", () => {
    const tools = toOpenAITools() as any[];
    const pickTool = tools.find((t) => t.function.name === "pick");
    expect(pickTool).toBeDefined();
    expect(pickTool.function.parameters.properties.object_name.type).toBe("string");
    const placeTool = tools.find((t) => t.function.name === "place");
    expect(placeTool).toBeDefined();
    const flipTool = tools.find((t) => t.function.name === "flip_180");
    expect(flipTool).toBeDefined();
    expect(tools.find((t) => t.function.name === "flip_x_90")).toBeDefined();
    expect(tools.find((t) => t.function.name === "edge_flip_90")).toBeDefined();
  });

  it("excludes scene param from schemas", () => {
    const tools = toOpenAITools() as any[];
    for (const tool of tools) {
      expect(tool.function.parameters.properties).not.toHaveProperty("scene");
    }
  });
});

describe("atomic handlers", () => {
  it("move_to_point resolves position", () => {
    const prim = getHandler("move_to_point");
    const wp = prim.handler(scene, { point_name: "Banana" });
    const result = Array.isArray(wp) ? wp[0] : wp;
    expect(result.position).toEqual({ x: 0.3, y: 0.1, z: 0.02 });
    expect(result.label).toContain("Banana");
  });

  it("move_to_point_offset adds offset", () => {
    const prim = getHandler("move_to_point_offset");
    const wp = prim.handler(scene, {
      point_name: "Banana", x_offset: 0, y_offset: 0, z_offset: 0.1,
    });
    const result = Array.isArray(wp) ? wp[0] : wp;
    expect(result.position!.z).toBeCloseTo(0.12);
  });

  it("open_gripper returns gripper waypoint", () => {
    const wp = getHandler("open_gripper").handler(scene, {});
    const result = Array.isArray(wp) ? wp[0] : wp;
    expect(result.gripper).toBe("open");
  });

  it("close_gripper returns gripper waypoint", () => {
    const wp = getHandler("close_gripper").handler(scene, {});
    const result = Array.isArray(wp) ? wp[0] : wp;
    expect(result.gripper).toBe("close");
  });

  it("wait returns wait waypoint", () => {
    const wp = getHandler("wait").handler(scene, { seconds: 2.5 });
    const result = Array.isArray(wp) ? wp[0] : wp;
    expect(result.wait).toBe(2.5);
  });

  it("throws on unknown object", () => {
    const prim = getHandler("move_to_point");
    expect(() => prim.handler(scene, { point_name: "Mango" })).toThrow("Mango");
  });
});

describe("higher-order handlers", () => {
  it("pick returns multiple waypoints", () => {
    const prim = getHandler("pick");
    const result = prim.handler(scene, { object_name: "Banana" });
    expect(Array.isArray(result)).toBe(true);
    const wps = result as any[];
    expect(wps.length).toBe(8); // approach, settle, open, lower, settle, close, settle, lift
    expect(wps[0].label).toContain("approach");
    expect(wps[2].gripper).toBe("open");
    expect(wps[5].gripper).toBe("close");
    expect(wps[7].label).toContain("lift");
  });

  it("place returns multiple waypoints", () => {
    const prim = getHandler("place");
    const result = prim.handler(scene, { target_name: "Bowl" });
    expect(Array.isArray(result)).toBe(true);
    const wps = result as any[];
    expect(wps.length).toBe(7); // hover, settle, lower, settle, open, settle, lift
    expect(wps[0].label).toContain("approach");
    expect(wps[2].label).toContain("lower");
    expect(wps[4].gripper).toBe("open");
    expect(wps[6].label).toContain("lift");
  });

  it("flip grasps, rotates the wrist 180 degrees, and releases", () => {
    const result = getHandler("flip_180").handler(scene, { object_name: "Banana" });
    expect(Array.isArray(result)).toBe(true);
    const wps = result as any[];
    const alignIndex = wps.findIndex((wp) => wp.wristRotation === Math.PI / 2);
    const closeIndex = wps.findIndex((wp) => wp.gripper === "close");
    expect(alignIndex).toBeGreaterThan(-1);
    expect(alignIndex).toBeLessThan(closeIndex);
    expect(wps.find((wp) => wp.gripper === "close")).toBeDefined();
    expect(wps.find((wp) => wp.wristRotation === Math.PI)).toBeDefined();
    expect(wps.find((wp) => wp.label.includes("release_flipped"))?.gripper).toBe("open");
    expect(wps.at(-1).label).toContain("lift_away");
  });

  it("flip_x_90 rotates the object 90 degrees around the tool-local X axis", () => {
    const result = getHandler("flip_x_90").handler(scene, { object_name: "Banana" });
    const wps = result as any[];
    const rotations = wps.filter((wp) => wp.toolRotation?.axis === "x");
    expect(rotations.reduce((sum, wp) => sum + wp.toolRotation.angle, 0)).toBeCloseTo(Math.PI / 2);
    expect(rotations.every((wp) => wp.toolRotation.frame === "local")).toBe(true);
    expect(wps.find((wp) => wp.label.includes("set_pivot_edge"))?.preserveOrientation).toBe(true);
    expect(wps.filter((wp) => wp.label.startsWith("pivot_flip_")).length).toBe(3);
    expect(wps.find((wp) => wp.label === "pivot_contact_settle")?.wait).toBe(0.5);
    expect(wps.findIndex((wp) => wp.label.includes("retreat_sideways"))).toBeGreaterThan(
      wps.findIndex((wp) => wp.label.includes("release_x_flipped")),
    );
    expect(wps.at(-1).label).toContain("lift_away");
  });

  it("edge_flip_90 uses two supported 45-degree pivot steps", () => {
    const result = getHandler("edge_flip_90").handler(scene, { object_name: "Banana" });
    const wps = result as any[];
    const pivots = wps.filter((wp) => wp.label.startsWith("edge_pivot_") && wp.toolRotation);
    expect(pivots).toHaveLength(2);
    expect(pivots[0].toolRotation.angle).toBeCloseTo(Math.PI / 4);
    expect(pivots[1].toolRotation.angle).toBeCloseTo(Math.PI / 4);
    expect(pivots.reduce((sum, wp) => sum + wp.toolRotation.angle, 0)).toBeCloseTo(Math.PI / 2);
    expect(wps.find((wp) => wp.label.includes("set_bottom_edge"))).toBeDefined();
    const shiftIndex = wps.findIndex((wp) => wp.label.includes("shift_left_before_pivot"));
    const pivotIndex = wps.findIndex((wp) => wp.label.startsWith("edge_pivot_"));
    expect(shiftIndex).toBeGreaterThan(-1);
    expect(shiftIndex).toBeLessThan(pivotIndex);
    expect(wps[shiftIndex].position.y).toBeCloseTo(0.16);
    expect(wps.findIndex((wp) => wp.label.includes("retreat_sideways"))).toBeGreaterThan(
      wps.findIndex((wp) => wp.label.includes("release_edge_flipped")),
    );
  });
});
