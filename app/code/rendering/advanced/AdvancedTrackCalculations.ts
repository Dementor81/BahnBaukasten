"use strict";

import { railNetwork } from "../../railNetwork.ts";
import type { Node } from "../../node.ts";
import { Track } from "../../track.ts";
import { Switch } from "../../switch.ts";
import { geometry } from "../../tools.ts";
import { CONFIG } from "../../config.ts";
import {
   RAILS,
   TRACK_CURVE_ANGLE_FACTOR,
   TRACK_CURVE_MIN_SIZE,
   TRACK_CURVE_MIN_STRAIGHT,
} from "./constants.ts";
import type { AdvancedRendering } from "./AdvancedRendering.ts";

export class AdvancedTrackCalculations {
   readonly renderer: AdvancedRendering;

   constructor(renderer: AdvancedRendering) {
      this.renderer = renderer;
   }

   /**
    * Angle-aware ideal curve length at a Track-Track joint.
    * Straight continuations meet at the node. Only turns need room for a curve.
    */
   private getJointCurveBaseSize(track: Track, side: "start" | "end", nextTrack: Track): number {
      const a = track.vector, b = nextTrack.vector;
      if (a.x * b.y === a.y * b.x) return 0;

      const location = side === "start" ? track.start : track.end;
      const trackOutward = side === "start" ? track.unit : track.unit.invert();
      const nextOutward = nextTrack.start.equals(location) ? nextTrack.unit : nextTrack.unit.invert();
      // Measure the change from the incoming tangent to the outgoing tangent.
      // Using each track's stored unit directly makes the result depend on
      // which endpoint happened to be nodeA when the track was created.
      const turn = geometry.angleBetweenRad(trackOutward.invert(), nextOutward);
      return TRACK_CURVE_MIN_SIZE + TRACK_CURVE_ANGLE_FACTOR * Math.sin(turn / 2);
   }

   /** Final tangent length reserved on `track`'s `side`, clamped so both ends fit within track.length. */
   private getTrackEndOffset(track: Track, side: "start" | "end"): number {
      const conn = track.connectionAt(side === "start" ? track.nodeA : track.nodeB);
      if (!conn) return -CONFIG.GRID_SIZE;
      if (conn instanceof Switch) return this.renderer.switchCalculations.getBranchSize(conn, track);

      const ideal = this.getJointCurveBaseSize(track, side, conn);

      const otherSide = side === "start" ? "end" : "start";
      const otherNode = otherSide === "start" ? track.nodeA : track.nodeB;
      const otherConn = track.connectionAt(otherNode);
      const otherIdeal = !otherConn
         ? CONFIG.GRID_SIZE
         : otherConn instanceof Switch
            ? this.renderer.switchCalculations.getBranchSize(otherConn, track)
            : this.getJointCurveBaseSize(track, otherSide, otherConn);

      const available = Math.max(0, track.length - TRACK_CURVE_MIN_STRAIGHT);
      if (ideal + otherIdeal <= available) return ideal;
      return ideal * (available / (ideal + otherIdeal));
   }

   // Keep the shallower route's sleepers across the whole crossing, independent of build order.
   private sleeperInset(track: Track, node: Node, through: Track | Switch | null): number {
      if (!(through instanceof Track) || railNetwork.degree(node) !== 4) return 0;
      const [a, b] = railNetwork.edgesAt(node).filter(edge => edge !== track && edge !== through);
      if (geometry.dotProduct(track.vector, a.vector) !== 0 || a.connectionAt(node) !== b) return 0;
      const { x, y } = track.vector;
      const steeper = Math.abs(y) > Math.abs(x) || (Math.abs(y) === Math.abs(x) && x * y > 0);
      return steeper ? this.renderer.schwellenHöhe_2 : 0;
   }

   calculateTrackPoints(track: Track) {
      const startConnection = track.connectionAt(track.nodeA);
      const endConnection = track.connectionAt(track.nodeB);

      const startOffset = this.getTrackEndOffset(track, "start");
      const startPoint = track.start.add(geometry.multiply(track.unit, startOffset));

      let startCurve: any = null;
      // A joint is normally rendered by the track whose nodeB is at the
      // joint. If both tracks use the joint as nodeA, choose one owner by id
      // and render the curve at this track's start instead.
      if (
         startOffset > 0 &&
         startConnection instanceof Track &&
         startConnection.start.equals(track.start) &&
         track.id < startConnection.id
      ) {
         const previousUnit = startConnection.unit;
         const previousOffset = this.getTrackEndOffset(startConnection, "start");
         const curveStart = track.start.add(geometry.multiply(previousUnit, previousOffset));
         const controlPoint = geometry.getIntersectionPointX(
            curveStart,
            previousUnit.invert(),
            startPoint,
            track.unit
         );
         if (controlPoint) {
            startCurve = {
               start: curveStart,
               end: startPoint,
               controlPoint,
               startUnit: previousUnit.invert(),
               endUnit: track.unit,
            };
         }
      }

      let straightEndPoint = track.end;
      let endCurve: any = null;

      if (endConnection) {
         const endOffset = this.getTrackEndOffset(track, "end");
         straightEndPoint = track.end.sub(geometry.multiply(track.unit, endOffset));

         if (endOffset > 0 && endConnection instanceof Track) {
            const nextSide = endConnection.start.equals(track.end) ? "start" : "end";
            const nextUnit = nextSide === "start"
               ? endConnection.unit
               : endConnection.unit.invert();
            const nextStartOffset = this.getTrackEndOffset(endConnection, nextSide);
            const curveEnd = track.end.add(geometry.multiply(nextUnit, nextStartOffset));
            if (nextSide !== "end" || track.id < endConnection.id) {
               const controlPoint = geometry.getIntersectionPointX(straightEndPoint, track.unit, curveEnd, nextUnit);
               if (controlPoint) {
                  endCurve = {
                     start: straightEndPoint,
                     end: curveEnd,
                     controlPoint,
                     startUnit: track.unit,
                     endUnit: nextUnit,
                  };
               }
            }
         }
      } else {
         straightEndPoint = track.end.add(geometry.multiply(track.unit, CONFIG.GRID_SIZE));
      }

      const centerLine: any = {
         track,
         start: startPoint,
         straightEnd: straightEndPoint,
         sleeperStartInset: this.sleeperInset(track, track.nodeA, startConnection),
         sleeperEndInset: this.sleeperInset(track, track.nodeB, endConnection),
         unit: track.unit,
         startCurve,
         endCurve,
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
      const curveControl = centerLine.endCurve?.controlPoint;
      const curveEnd = centerLine.endCurve?.end;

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

      const offsetCurve = (curve: any) => {
         if (!curve?.controlPoint) return null;
         const startOffset = geometry.perpendicular(curve.startUnit.multiply(offset));
         const endOffset = geometry.perpendicular(curve.endUnit.multiply(offset));
         const innerStart = curve.start.add(startOffset);
         const outerStart = curve.start.sub(startOffset);
         const innerEnd = curve.end.add(endOffset);
         const outerEnd = curve.end.sub(endOffset);
         return {
            inner: {
               start: innerStart,
               end: innerEnd,
               cp: geometry.getIntersectionPointX(innerStart, curve.startUnit, innerEnd, curve.endUnit),
            },
            outer: {
               start: outerStart,
               end: outerEnd,
               cp: geometry.getIntersectionPointX(outerStart, curve.startUnit, outerEnd, curve.endUnit),
            },
         };
      };

      result.startCurve = offsetCurve(centerLine.startCurve);
      result.curve = offsetCurve(centerLine.endCurve);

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

      for (const curve of [centerLine.rails.startCurve, centerLine.rails.curve]) {
         if (!curve) continue;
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
