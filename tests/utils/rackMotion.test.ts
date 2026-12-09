import { describe, expect, it } from "vitest";
import {
  isPointInRackDragZone,
  matchRackTiles,
  rackSlotShift,
  rackTargetIndexAtX,
} from "../../src/utils/rackMotion";

describe("matchRackTiles", () => {
  it("keeps unmoved tiles still and tracks moved ones", () => {
    expect(matchRackTiles(["A", "B", "C"], ["C", "B", "A"])).toEqual([
      { kind: "slot", from: 2 },
      { kind: "slot", from: 1 },
      { kind: "slot", from: 0 },
    ]);
  });

  it("pairs duplicate letters without reusing a slot", () => {
    const m = matchRackTiles(["E", "E", "R"], ["R", "E", "E"]);
    expect(m[1]).toEqual({ kind: "slot", from: 1 });
    expect(m.map((s) => (s.kind === "slot" ? s.from : -1)).sort()).toEqual([0, 1, 2]);
  });

  it("flies tiles back from the board on Clear", () => {
    // Rack had Q, I; the cleared word used T and a blank.
    expect(matchRackTiles(["Q", "I"], ["Q", "T", "I", "BLANK"], ["T", "BLANK"])).toEqual([
      { kind: "slot", from: 0 },
      { kind: "returned", originIndex: 0 },
      { kind: "slot", from: 1 },
      { kind: "returned", originIndex: 1 },
    ]);
  });

  it("leaves new tiles with no known origin alone", () => {
    expect(matchRackTiles([], ["A"])).toEqual([{ kind: "none" }]);
  });
});

describe("rackSlotShift", () => {
  it("slides intervening tiles left when dragging rightward", () => {
    const shifts = [0, 1, 2, 3, 4, 5, 6].map((i) => rackSlotShift(i, 1, 4));
    expect(shifts).toEqual([0, 0, -1, -1, -1, 0, 0]);
  });

  it("slides intervening tiles right when dragging leftward", () => {
    const shifts = [0, 1, 2, 3, 4, 5, 6].map((i) => rackSlotShift(i, 4, 1));
    expect(shifts).toEqual([0, 1, 1, 1, 0, 0, 0]);
  });

  it("returns 0 when not dragging, targeting same slot, or outside rack", () => {
    expect(rackSlotShift(2, null, 4)).toBe(0);
    expect(rackSlotShift(2, 1, null)).toBe(0);
    expect(rackSlotShift(2, 2, 2)).toBe(0);
  });
});

describe("rackTargetIndexAtX", () => {
  // 5 slots of width 38px with 4px gap (pitch 42px), centers at 19, 61, 103, 145, 187.
  const slots = [0, 1, 2, 3, 4].map((i) => ({ left: i * 42, width: 38 }));

  it("snaps to the nearest slot and clamps beyond both edges", () => {
    expect(rackTargetIndexAtX(-40, slots)).toBe(0);
    expect(rackTargetIndexAtX(19, slots)).toBe(0);
    expect(rackTargetIndexAtX(103, slots)).toBe(2);
    expect(rackTargetIndexAtX(320, slots)).toBe(4);
    expect(rackTargetIndexAtX(50, [])).toBe(-1);
  });

  it("applies magnetic hysteresis at slot boundaries to prevent jitter", () => {
    // Midpoint between slot 1 (center 61) and slot 2 (center 103) is 82.
    // Staying just 1px past the midpoint keeps slot 1 locked:
    expect(rackTargetIndexAtX(83, slots, 1)).toBe(1);
    // Crossing well past the deadband snaps magnetically to slot 2:
    expect(rackTargetIndexAtX(88, slots, 1)).toBe(2);
    // Trembling back 1px past midpoint keeps slot 2 locked:
    expect(rackTargetIndexAtX(81, slots, 2)).toBe(2);
    // Fast jump across multiple slots switches immediately:
    expect(rackTargetIndexAtX(185, slots, 0)).toBe(4);
  });
});

describe("isPointInRackDragZone", () => {
  const rackRect = { left: 100, right: 400, top: 600, bottom: 650 };

  it("keeps horizontal drags locked despite slight thumb drift", () => {
    expect(isPointInRackDragZone(250, 625, rackRect)).toBe(true);
    expect(isPointInRackDragZone(250, 680, rackRect)).toBe(true);
    expect(isPointInRackDragZone(80, 625, rackRect)).toBe(true);
  });

  it("releases when moving well above the rack onto the board or far away", () => {
    expect(isPointInRackDragZone(250, 560, rackRect)).toBe(false);
    expect(isPointInRackDragZone(250, 720, rackRect)).toBe(false);
    expect(isPointInRackDragZone(50, 625, rackRect)).toBe(false);
  });
});
