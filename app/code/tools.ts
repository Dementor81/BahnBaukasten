"use strict";

import { NumberUtils } from './utils.ts';

// ============================================================================
// Type Definitions
// ============================================================================

/** A point or vector with x and y coordinates */
export interface IPoint {
   x: number;
   y: number;
}

/** A line segment with start and end points */
export interface ILine {
   start: IPoint;
   end: IPoint;
}

// ============================================================================
// Utility Functions
// ============================================================================

export function findFieldNameForObject(container: Record<string, unknown>, ref: unknown): string | null {
   return Object.keys(container).find(key => container[key] === ref) ?? null;
}

export function swap<T>(current: T, value1: T, value2: T): T {
   return current === value1 ? value2 : value1;
}

export function getCDataValue(element: Element): string | null {
   const cdataNode = Array.from(element.childNodes)
      .find(node => node.nodeType === Node.CDATA_SECTION_NODE);
   return cdataNode?.nodeValue ?? null;
}

// ============================================================================
// Geometry Object
// ============================================================================

export const geometry = {
   PRECISION: 3,

   isBefore(a: IPoint, b: IPoint): boolean {
      return a.x < b.x || (a.x === b.x && a.y < b.y);
   },

   distance(p1: IPoint, p2: IPoint): number {
      return this.length(this.sub(p1, p2));
   },

   length(v: IPoint): number {
      return NumberUtils.round(Math.sqrt(v.x * v.x + v.y * v.y), this.PRECISION);
   },

   unroundedDistance(a: IPoint, b: IPoint): number {
      return Math.hypot(a.x - b.x, a.y - b.y);
   },

   slope(p1: IPoint, p2: IPoint): number {
      return (p1.y - p2.y) / (p1.x - p2.x);
   },

   degToRad(deg: number): number {
      return deg * Math.PI / 180;
   },

   radToDeg(rad: number): number {
      return rad * (180 / Math.PI);
   },

   crossProduct(a: IPoint, b: IPoint): number {
      return a.x * b.y - a.y * b.x;
   },

   getIntersectionPoint(line1: ILine, line2: ILine): Point | null {
      const a = this.sub(line1.end, line1.start);
      const b = this.sub(line2.end, line2.start);
      const denominator = this.crossProduct(a, b);
      if (denominator === 0) return null;

      const offset = this.sub(line2.start, line1.start);
      const t = this.crossProduct(offset, b) / denominator;
      const u = this.crossProduct(offset, a) / denominator;
      if (t < 0 || t > 1 || u < 0 || u > 1) return null;
      return new Point(line1.start.x + t * a.x, line1.start.y + t * a.y);
   },

   /** Intersection of infinite lines given their origins and directions. */
   getIntersectionPointX(p1: IPoint, d1: IPoint, p2: IPoint, d2: IPoint): Point | null {
      const denominator = this.crossProduct(d1, d2);
      if (denominator === 0) return null;
      const t = this.crossProduct(this.sub(p2, p1), d2) / denominator;
      return new Point(p1.x + t * d1.x, p1.y + t * d1.y);
   },

   /**
    * Checks if a target point lies on the line segment defined by two points.
    */
   pointOnLine(point1: IPoint, point2: IPoint, targetPoint: IPoint): boolean {
      const dx = point2.x - point1.x;
      const dy = point2.y - point1.y;
      const px = targetPoint.x - point1.x;
      const py = targetPoint.y - point1.y;
      if (px * dy !== py * dx) return false;
      if (dx === 0 && dy === 0) return px === 0 && py === 0;
      const t = Math.abs(dx) >= Math.abs(dy) ? px / dx : py / dy;
      return t >= 0 && t <= 1;
   },

   /**
    * Returns true if 2 line segments intersect each other
    */
   doLineSegmentsIntersect(p1: IPoint, q1: IPoint, p2: IPoint, q2: IPoint): boolean {
      const orientation = (p: IPoint, q: IPoint, r: IPoint) =>
         Math.sign(this.crossProduct(this.sub(q, p), this.sub(r, q)));

      const a = orientation(p1, q1, p2);
      const b = orientation(p1, q1, q2);
      const c = orientation(p2, q2, p1);
      const d = orientation(p2, q2, q1);
      if (a !== b && c !== d) return true;

      // Collinear segments also intersect when their bounds touch or overlap.
      const inBounds = (p: IPoint, start: IPoint, end: IPoint) =>
         NumberUtils.between(p.x, start.x, end.x) && NumberUtils.between(p.y, start.y, end.y);
      return (a === 0 && inBounds(p2, p1, q1)) || (b === 0 && inBounds(q2, p1, q1)) ||
         (c === 0 && inBounds(p1, p2, q2)) || (d === 0 && inBounds(q1, p2, q2));
   },

   nearestPointOnLine(start: IPoint, end: IPoint, point: IPoint): Point {
      const delta = this.sub(end, start);
      const lengthSquared = this.dotProduct(delta, delta);
      if (lengthSquared === 0) return Point.fromPoint(start);

      const projection = this.dotProduct(this.sub(point, start), delta) / lengthSquared;
      const t = Math.max(0, Math.min(1, projection));
      return new Point(start.x + t * delta.x, start.y + t * delta.y);
   },

   /**
    * Calculates a point which is perpendicular to the given vector
    */
   perpendicular(v: IPoint): V2 {
      return new V2({
         y: v.x,
         x: -v.y,
      });
   },

   /**
    * Returns the unit vector of the given vector
    */
   unit(v: IPoint, l?: number): IPoint {
      const length = l ?? this.length(v);
      return this.multiply(v, 1 / length);
   },

   multiply(v: IPoint, s: number): IPoint {
      return {
         x: NumberUtils.round(v.x * s, this.PRECISION),
         y: NumberUtils.round(v.y * s, this.PRECISION),
      };
   },

   add(v1: IPoint, v2: IPoint): Point {
      return new Point(v1.x + v2.x, v1.y + v2.y);
   },

   sub(v1: IPoint, v2: IPoint): Point {
      return new Point(v1.x - v2.x, v1.y - v2.y);
   },

   calculateAngle(reference: IPoint, point1: IPoint, point2: IPoint): number {
      return this.radToDeg(this.angleBetweenRad(this.sub(point1, reference), this.sub(point2, reference)));
   },

   /** Angle between two vectors, in radians (0 to π). */
   angleBetweenRad(v1: IPoint, v2: IPoint): number {
      const mag1 = this.length(v1);
      const mag2 = this.length(v2);
      if (mag1 === 0 || mag2 === 0) return 0;
      const cos = Math.max(-1, Math.min(1, this.dotProduct(v1, v2) / (mag1 * mag2)));
      return Math.acos(cos);
   },

   dotProduct(v1: IPoint, v2: IPoint): number {
      return v1.x * v2.x + v1.y * v2.y;
   },

   /** Y on a quadratic Bézier curve, or null outside its x range. */
   getBezierYAtX(x: number, p0: IPoint, p1: IPoint, p2: IPoint): number | null {
      const A = p0.x - 2 * p1.x + p2.x;
      const B = 2 * (p1.x - p0.x);
      const C = p0.x - x;

      if (Math.abs(A) < 0.0001) {
         const t = -C / B;
         if (t >= 0 && t <= 1) return (1 - t) * p0.y + t * p2.y;
         return null;
      }

      const discriminant = B * B - 4 * A * C;
      if (discriminant < 0) return null; // No intersection

      const sqrtD = Math.sqrt(discriminant);
      const t1 = (-B + sqrtD) / (2 * A);
      const t2 = (-B - sqrtD) / (2 * A);

      const t = (t1 >= 0 && t1 <= 1) ? t1 : ((t2 >= 0 && t2 <= 1) ? t2 : null);
      if (t === null) return null; // Track has ended or hasn't started yet

      return this.getPointOnCurve(t, p0, p1, p2).y;
   },

   getLinearYAtX(x: number, p0: IPoint, p1: IPoint): number | null {
      if (!NumberUtils.between(x, p0.x, p1.x)) return null;
      if (Math.abs(p1.x - p0.x) < 0.0001) return null;
      const t = (x - p0.x) / (p1.x - p0.x);
      return p0.y + t * (p1.y - p0.y);
   },

   /** Point on a quadratic Bézier curve at t in [0, 1]. */
   getPointOnCurve(t: number, p0: IPoint, cp: IPoint, p1: IPoint): Point {
      const oneMinusT = 1 - t;
      const tSquared = t * t;
      const oneMinusTSquared = oneMinusT * oneMinusT;
      const twoTimesT = 2 * oneMinusT * t;

      return new Point(
         oneMinusTSquared * p0.x + twoTimesT * cp.x + tSquared * p1.x,
         oneMinusTSquared * p0.y + twoTimesT * cp.y + tSquared * p1.y
      );
   },

   getDegreeOfTangentOnCurve(t: number, p0: IPoint, cp: IPoint, p1: IPoint): number {
      const mt = 1 - t;
      const dx = 2 * (mt * (cp.x - p0.x) + t * (p1.x - cp.x));
      const dy = 2 * (mt * (cp.y - p0.y) + t * (p1.y - cp.y));
      return this.radToDeg(Math.atan2(dy, dx));
   }
};

// ============================================================================
// Classes
// ============================================================================

export class V2 implements IPoint {
   private readonly _p: IPoint;

   get x(): number {
      return this._p.x;
   }

   get y(): number {
      return this._p.y;
   }

   constructor(p: IPoint) {
      this._p = p;
   }

   add(v: IPoint): V2 {
      return new V2(geometry.add(this, v));
   }

   sub(v: IPoint): V2 {
      return new V2(geometry.sub(this, v));
   }

   multiply(s: number): V2 {
      return new V2(geometry.multiply(this, s));
   }

   invert(): V2 {
      return new V2({ x: -this.x, y: -this.y });
   }

   dot(v: IPoint): number {
      return geometry.dotProduct(this, v);
   }
}

export class Point implements IPoint {
   x: number;
   y: number;

   static fromPoint(p: IPoint): Point {
      return new Point(p.x, p.y);
   }

   constructor(x: number, y: number) {
      this.x = x;
      this.y = y;
   }

   add(v: IPoint): Point {
      return geometry.add(this, v);
   }

   sub(v: IPoint): Point {
      return geometry.sub(this, v);
   }

   equals(p: IPoint): boolean {
      return p.x == this.x && p.y == this.y;
   }

   mirror(): Point {
      return new Point(-this.x, -this.y);
   }
}

