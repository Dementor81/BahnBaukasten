"use strict";

import type { Track } from "../../track.ts";
import type { Switch } from "../../switch.ts";
import { geometry, Point, V2 } from "../../tools.ts";
import { CONFIG } from "../../config.ts";
import {
   SWITCH_WING_RAIL_LENGTH,
   SWITCH_WING_RAIL_SLOPE_FACTOR,
   SWITCH_WING_RAIL_THICKNESS,
} from "./constants.ts";
import type { AdvancedRendering } from "./AdvancedRendering.ts";

export class AdvancedSwitchCalculations {
   readonly renderer: AdvancedRendering;

   constructor(renderer: AdvancedRendering) {
      this.renderer = renderer;
   }

   private getSwitchLocalFrame(sw: Switch) {
      const { cos, sin } = sw.track1;
      const branch = sw.directions[2];
      const x = cos * branch.x + sin * branch.y;
      const y = -sin * branch.x + cos * branch.y;

      // The drawing template always diverges toward positive x and negative y.
      return {
         origin: sw.location,
         cos,
         sin,
         mirrorSignX: x < 0 ? -1 : 1,
         mirrorSignY: y > 0 ? -1 : 1,
         curvedUnit: new V2(new Point(Math.abs(x), -Math.abs(y))),
      };
   }

   toWorldPoint(localPoint: any, frame: any) {
      const reflectedX = localPoint.x * frame.mirrorSignX;
      const reflectedY = localPoint.y * frame.mirrorSignY;
      return geometry.add(
         frame.origin,
         new Point(
            frame.cos * reflectedX - frame.sin * reflectedY,
            frame.sin * reflectedX + frame.cos * reflectedY
         )
      );
   }

   isPointLike(value: any): boolean {
      return value != null && typeof value === "object" && typeof value.x === "number" && typeof value.y === "number";
   }

   transformSwitchParameterToWorld(data: any, localFrame?: any) {
      const frame = localFrame ?? data?.localFrame;
      if (!frame) return data;

      const transformNode = (value: any, key = ""): any => {
         if (value == null || typeof value !== "object") return value;
         if (this.isPointLike(value)) {
            if (key === "unit") return value;
            return this.toWorldPoint(value, frame);
         }
         if (Array.isArray(value)) {
            return value.map((entry) => transformNode(entry, key));
         }

         const result: any = {};
         for (const childKey of Object.keys(value)) {
            if (childKey === "localFrame") continue;
            result[childKey] = transformNode(value[childKey], childKey);
         }
         return result;
      };

      if (Array.isArray(data)) {
         return transformNode(data);
      }

      return {
         localFrame: frame,
         ...transformNode(data),
      };
   }

   getSleepersRenderingValues(switchRenderingValues: any): { position: Point, length: number }[] {
      const r = this.renderer;
      const { maintrack, straightBranch, curvedBranch, curvedBranch2 } = switchRenderingValues.branches;
      const branchSize = switchRenderingValues.branchSize;
      const switchLengthStraight = geometry.distance(maintrack.sleepers.upper, straightBranch.sleepers.upper);
      const amountOfSleepers = Math.floor(switchLengthStraight / r.sleeperIntervall);
      const remainingSpace = switchLengthStraight % r.sleeperIntervall;
      const sleepersIntervall =
         amountOfSleepers > 0
            ? r.sleeperIntervall + remainingSpace / amountOfSleepers
            : r.sleeperIntervall;

      const sleeperCurveControlPoints = {
         upper: geometry.getIntersectionPointX(
            maintrack.sleepers.upper,
            maintrack.unit,
            curvedBranch.sleepers.upper,
            curvedBranch.unit
         ),
         lower: curvedBranch2
            ? geometry.getIntersectionPointX(
               curvedBranch2.sleepers.lower,
               curvedBranch2.unit,
               straightBranch.sleepers.lower,
               straightBranch.unit
            )
            : null,
      };

      let x = maintrack.sleepers.upper.x + (r.schwellenBreite + r.schwellenGap) / 2;
      const sleepers: { position: Point, length: number }[] = [];
      while (x < branchSize) {
         const y_upper = geometry.getBezierYAtX(x, maintrack.sleepers.upper, sleeperCurveControlPoints.upper!, curvedBranch.sleepers.upper)
            ?? geometry.getLinearYAtX(x, curvedBranch.sleepers.upper, curvedBranch.sleepers.lower);
         const y_lower = sleeperCurveControlPoints.lower
            ? (geometry.getBezierYAtX(x, curvedBranch2.sleepers.lower, sleeperCurveControlPoints.lower, straightBranch.sleepers.lower)
               ?? geometry.getLinearYAtX(x, curvedBranch2.sleepers.lower, curvedBranch2.sleepers.upper))
            : r.schwellenHöhe_2;
         if (y_upper !== null && y_lower != null) {
            sleepers.push({ position: new Point(x, (y_upper + y_lower) / 2), length: Math.abs(y_upper) + Math.abs(y_lower) });
         }
         x += sleepersIntervall;
      }
      return sleepers;
   }

   getSwitchBranchRenderingValues(unit: V2, anchor: Point | V2) {
      const r = this.renderer;
      const perpendicular = geometry.perpendicular(unit);
      const railOffset = perpendicular.multiply(r.rail_distance);
      const sleeperOffset = perpendicular.multiply(r.schwellenHöhe_2);

      return {
         unit,
         rails: {
            upper: anchor.sub(railOffset),
            lower: anchor.add(railOffset),
         },
         sleepers: {
            upper: anchor.sub(sleeperOffset),
            lower: anchor.add(sleeperOffset),
         },
      };
   }

   getBranchSize(sw: Switch, track: Track | null = null): number {
      if (!sw.track4 && track === sw.track1) return CONFIG.GRID_SIZE;
      return this.branchSizeFor(this.getSwitchLocalFrame(sw).curvedUnit);
   }

   private branchSizeFor(branchUnit: V2): number {
      const r = this.renderer;
      const spineUnit = new V2(new Point(1, 0));
      let size = CONFIG.GRID_SIZE;
      let distance = 0;
      let iteration = 0;
      while (distance < r.schwellenHöhe && iteration < 100) {
         size += 5;
         iteration++;
         distance = geometry.distance(spineUnit.multiply(size), branchUnit.multiply(size));
      }
      return size;
   }

   getSwitchRenderingValues(sw: Switch) {
      const localFrame = this.getSwitchLocalFrame(sw);
      const spineUnit = new V2(new Point(1, 0));
      const { curvedUnit } = localFrame;
      const branchSize = this.branchSizeFor(curvedUnit);
      const maintrack = this.getSwitchBranchRenderingValues(spineUnit, new Point(sw.track4 ? -branchSize : -CONFIG.GRID_SIZE, 0));
      const straightBranch = this.getSwitchBranchRenderingValues(spineUnit, new Point(branchSize, 0));

      const curvedBranch = this.getSwitchBranchRenderingValues(curvedUnit, curvedUnit.multiply(branchSize));

      let curvedBranch2 = null;
      if (sw.track4) {
         // Keep both crossing branches in the same local orientation. The
         // second branch is the opposite half of the same straight track, so
         // its anchor is behind the switch while its rail sides stay aligned
         // with curvedBranch.
         curvedBranch2 = this.getSwitchBranchRenderingValues(curvedUnit, curvedUnit.multiply(-branchSize));
      }

      const branches = { maintrack, straightBranch, curvedBranch, curvedBranch2 };

      const frog = geometry.getIntersectionPointX(
         straightBranch.rails.upper,
         straightBranch.unit,
         curvedBranch.rails.lower,
         curvedBranch.unit
      )!;

      const curves: { upperRail: Point; lowerRail: Point; lowerRail2?: Point } = {
         upperRail: geometry.getIntersectionPointX(
            maintrack.rails.upper,
            maintrack.unit,
            curvedBranch.rails.upper,
            curvedBranch.unit
         )!,
         lowerRail: geometry.getIntersectionPointX(
            maintrack.rails.lower,
            maintrack.unit,
            curvedBranch.rails.lower,
            curvedBranch.unit
         )!,
      };

      if (curvedBranch2) {
         curves.lowerRail2 = geometry.getIntersectionPointX(
            curvedBranch2.rails.lower,
            curvedBranch2.unit,
            straightBranch.rails.lower,
            straightBranch.unit
         )!;
      }

      const spread = Math.abs(sw.track3.slope - sw.track2.slope);
      const slope = Number.isFinite(spread) ? spread : Math.abs(curvedUnit.y / curvedUnit.x);
      const offset = SWITCH_WING_RAIL_THICKNESS * (1 + (1 - slope) * SWITCH_WING_RAIL_SLOPE_FACTOR);
      const wingRailUpper = frog.add(new Point(-offset, 0));
      const wingRail = {
         upper: wingRailUpper,
         upperEnd: wingRailUpper.add(geometry.multiply(curvedBranch.unit, SWITCH_WING_RAIL_LENGTH)),
         lower: frog.sub(geometry.multiply(curvedBranch.unit, offset)),
         lowerEnd: new Point(0, 0),
      };
      wingRail.lowerEnd = wingRail.lower.add(geometry.multiply(straightBranch.unit, SWITCH_WING_RAIL_LENGTH));

      let frog2: Point | null = null;
      let wingRail2: { upper: Point; upperEnd: Point; lower: Point; lowerEnd: Point } | null = null;
      if (sw.track4) {
         frog2 = frog.mirror();
         wingRail2 = {
            upper: wingRail.upper.mirror(),
            upperEnd: wingRail.upperEnd.mirror(),
            lower: wingRail.lower.mirror(),
            lowerEnd: wingRail.lowerEnd.mirror(),
         };
      }

      const points = {
         frog,
         frog2,
         curves,
         wingRail,
         wingRail2,
         switchRail: new Point(maintrack.rails.upper.x - 5, maintrack.rails.upper.y + 2.5),
         switchRailEnd: new Point(maintrack.rails.upper.x + 30, maintrack.rails.upper.y + 1.5),
      };

      return {
         localFrame,
         branches,
         branchSize,
         points: points,
      };
   }
}
