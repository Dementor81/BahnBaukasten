"use strict";

import { Track } from "../../track.ts";
import { Switch } from "../../switch.ts";
import { geometry } from "../../tools.ts";
import type { V2 } from "../../tools.ts";
import { CONFIG } from "../../config.ts";
import {
   RAILS,
   TRACK_CURVE_ANGLE_FACTOR,
   TRACK_CURVE_MIN_SIZE,
   TRACK_CURVE_MIN_STRAIGHT,
} from "./constants.ts";
import type { AdvancedRendering } from "./AdvancedRendering.ts";

export class AdvancedTrackCalculations {
   constructor(readonly renderer: AdvancedRendering) {}

   /**
    * Angle-aware ideal curve length at a Track-Track joint.
    * 0 turn (straight continuation) -> TRACK_CURVE_MIN_SIZE; 90° kink -> + TRACK_CURVE_ANGLE_FACTOR.
    */
   private getJointCurveBaseSize(thisUnit: V2, nextUnit: V2): number {
      const turn = geometry.angleBetweenRad(thisUnit, nextUnit);
      return TRACK_CURVE_MIN_SIZE + TRACK_CURVE_ANGLE_FACTOR * Math.sin(turn / 2);
   }

   /** Final tangent length reserved on `track`'s `side`, clamped so both ends fit within track.length. */
   private getTrackEndOffset(track: Track, side: "start" | "end"): number {
      const conn = track.connectionAt(side === "start" ? track.nodeA : track.nodeB);
      if (!conn) return -CONFIG.GRID_SIZE;
      if (conn instanceof Switch) return this.renderer.switchCalculations.getBranchSize(conn, track);

      const ideal = this.getJointCurveBaseSize(track.unit, conn.unit);

      const otherConn = track.connectionAt(side === "start" ? track.nodeB : track.nodeA);
      const otherIdeal = !otherConn
         ? CONFIG.GRID_SIZE
         : otherConn instanceof Switch
            ? this.renderer.switchCalculations.getBranchSize(otherConn, track)
            : this.getJointCurveBaseSize(track.unit, otherConn.unit);

      const available = track.length - TRACK_CURVE_MIN_STRAIGHT;
      if (ideal + otherIdeal <= available) return ideal;
      return ideal * (available / (ideal + otherIdeal));
   }

   calculateTrackPoints(track: any) {
      const endConnection = track.connectionAt(track.nodeB);

      const startOffset = this.getTrackEndOffset(track, "start");
      const startPoint = track.start.add(geometry.multiply(track.unit, startOffset));

      let straightEndPoint = track.end;
      let curveEnd: any = null;
      let controlPoint: any = null;
      let nextUnit: any = null;

      if (endConnection) {
         const endOffset = this.getTrackEndOffset(track, "end");
         straightEndPoint = track.end.sub(geometry.multiply(track.unit, endOffset));

         if (endConnection instanceof Track) {
            nextUnit = endConnection.unit;
            const nextStartOffset = this.getTrackEndOffset(endConnection, "start");
            curveEnd = endConnection.start.add(geometry.multiply(nextUnit, nextStartOffset));
            controlPoint = geometry.getIntersectionPointX(straightEndPoint, track.unit, curveEnd, nextUnit);
         }
      } else {
         straightEndPoint = track.end.add(geometry.multiply(track.unit, CONFIG.GRID_SIZE));
      }

      const centerLine: any = {
         track,
         start: startPoint,
         straightEnd: straightEndPoint,
         unit: track.unit,
         curveEnd,
         controlPoint,
         nextUnit,
      };

      centerLine.rails = this.parallelOffsetLines(centerLine, this.renderer.rail_distance);
      centerLine.sleeperOutline = this.parallelOffsetLines(centerLine, this.renderer.schwellenHöhe_2);

      return centerLine;
   }

   getTrackLabelPlacement(centerLine: any): { x: number; y: number; rotation: number } {
      const start = centerLine.start;
      const straightEnd = centerLine.straightEnd;
      const straightX = straightEnd.x - start.x;
      const straightY = straightEnd.y - start.y;
      const straightLength = Math.hypot(straightX, straightY);
      const curveControl = centerLine.controlPoint;
      const curveEnd = centerLine.curveEnd;

      if (!curveControl || !curveEnd) {
         return {
            x: (start.x + straightEnd.x) / 2,
            y: (start.y + straightEnd.y) / 2,
            rotation: Math.atan2(straightY, straightX),
         };
      }

      const curvePoints = [straightEnd];
      const curveSteps = 32;
      for (let i = 1; i <= curveSteps; i++) {
         const t = i / curveSteps;
         const oneMinusT = 1 - t;
         curvePoints.push({
            x: oneMinusT * oneMinusT * straightEnd.x + 2 * oneMinusT * t * curveControl.x + t * t * curveEnd.x,
            y: oneMinusT * oneMinusT * straightEnd.y + 2 * oneMinusT * t * curveControl.y + t * t * curveEnd.y,
         });
      }

      let curveLength = 0;
      for (let i = 1; i < curvePoints.length; i++) {
         curveLength += Math.hypot(
            curvePoints[i].x - curvePoints[i - 1].x,
            curvePoints[i].y - curvePoints[i - 1].y
         );
      }

      let remaining = (straightLength + curveLength) / 2;
      if (remaining <= straightLength && straightLength > 0) {
         const t = remaining / straightLength;
         return {
            x: start.x + straightX * t,
            y: start.y + straightY * t,
            rotation: Math.atan2(straightY, straightX),
         };
      }
      remaining -= straightLength;

      for (let i = 1; i < curvePoints.length; i++) {
         const segmentStart = curvePoints[i - 1];
         const segmentEnd = curvePoints[i];
         const segmentX = segmentEnd.x - segmentStart.x;
         const segmentY = segmentEnd.y - segmentStart.y;
         const segmentLength = Math.hypot(segmentX, segmentY);
         if (remaining <= segmentLength || i === curvePoints.length - 1) {
            const t = segmentLength === 0 ? 0 : remaining / segmentLength;
            return {
               x: segmentStart.x + segmentX * t,
               y: segmentStart.y + segmentY * t,
               rotation: Math.atan2(segmentY, segmentX),
            };
         }
         remaining -= segmentLength;
      }

      return {
         x: curveEnd.x,
         y: curveEnd.y,
         rotation: Math.atan2(curveEnd.y - curveControl.y, curveEnd.x - curveControl.x),
      };
   }

   /** Lines parallel to the centerLine (straight + optional curve), offset perpendicular by `offset`. */
   private parallelOffsetLines(centerLine: any, offset: number) {
      const offsetVec = geometry.perpendicular(centerLine.unit.multiply(offset));
      const result: any = {
         straight: {
            inner: { start: centerLine.start.add(offsetVec), end: centerLine.straightEnd.add(offsetVec) },
            outer: { start: centerLine.start.sub(offsetVec), end: centerLine.straightEnd.sub(offsetVec) },
         },
      };

      if (centerLine.controlPoint) {
         const nextOffsetVec = geometry.perpendicular(centerLine.nextUnit.multiply(offset));
         const innerStart = result.straight.inner.end;
         const outerStart = result.straight.outer.end;
         const innerEnd = centerLine.curveEnd.add(nextOffsetVec);
         const outerEnd = centerLine.curveEnd.sub(nextOffsetVec);

         result.curve = {
            inner: { start: innerStart, end: innerEnd, cp: geometry.getIntersectionPointX(innerStart, centerLine.unit, innerEnd, centerLine.nextUnit) },
            outer: { start: outerStart, end: outerEnd, cp: geometry.getIntersectionPointX(outerStart, centerLine.unit, outerEnd, centerLine.nextUnit) },
         };
      }

      return result;
   }

   calculateRailBounds(centerLine: any) {
      let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
      const updateBounds = (point: any) => {
         minX = Math.min(minX, point.x);
         minY = Math.min(minY, point.y);
         maxX = Math.max(maxX, point.x);
         maxY = Math.max(maxY, point.y);
      };

      const { inner, outer } = centerLine.rails.straight;
      updateBounds(inner.start);
      updateBounds(inner.end);
      updateBounds(outer.start);
      updateBounds(outer.end);

      if (centerLine.rails.curve) {
         const curve = centerLine.rails.curve;
         updateBounds(curve.inner.start);
         updateBounds(curve.inner.end);
         updateBounds(curve.outer.start);
         updateBounds(curve.outer.end);
      }

      const padding = RAILS[0][0] * 0.5;
      return {
         x: minX - padding,
         y: minY - padding,
         width: maxX - minX + padding * 2,
         height: maxY - minY + padding * 2,
      };
   }
}
