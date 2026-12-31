import test from "node:test";
import assert from "node:assert/strict";
import { geometry, Point } from "../app/code/tools.ts";

const origin = new Point(0, 0);

test("endpoint ordering uses y for vertical tracks and excludes equal points", () => {
   assert.ok(geometry.isBefore(origin, new Point(0, 1)));
   assert.ok(geometry.isBefore(origin, new Point(1, -1)));
   assert.equal(geometry.isBefore(origin, new Point(0, 0)), false);
});

test("projection clamps to either endpoint and handles zero-length segments", () => {
   const end = new Point(2, 2);
   const project = p => geometry.nearestPointOnLine(origin, end, p);
   assert.deepEqual(project(new Point(0, 2)), new Point(1, 1));
   assert.deepEqual(project(new Point(-1, 0)), origin);
   assert.deepEqual(project(new Point(5, 1)), end);
   assert.deepEqual(geometry.nearestPointOnLine(end, end, origin), end);
   assert.equal(geometry.distance(origin, end), 2.828);
   assert.equal(geometry.unroundedDistance(origin, end), Math.hypot(2, 2));
});

test("segment intersections include endpoints and exclude extensions", () => {
   const line = { start: origin, end: new Point(2, 0) };
   const vertical = x => ({ start: new Point(x, -1), end: new Point(x, 1) });
   assert.deepEqual(geometry.getIntersectionPoint(line, vertical(2)), line.end);
   assert.equal(geometry.getIntersectionPoint(line, vertical(3)), null);
   assert.equal(geometry.getIntersectionPoint(vertical(1), vertical(2)), null);
   assert.deepEqual(geometry.getIntersectionPointX(origin, line.end, vertical(3).start, new Point(0, 1)), new Point(3, 0));
});

test("collinear segments can overlap without a unique intersection point", () => {
   const x = n => new Point(n, 0);
   assert.ok(geometry.doLineSegmentsIntersect(origin, x(3), x(4), x(2)));
   assert.equal(geometry.doLineSegmentsIntersect(origin, x(1), x(2), x(3)), false);
   assert.equal(geometry.getIntersectionPoint({ start: origin, end: x(3) }, { start: x(4), end: x(2) }), null);
});

test("quadratic curve sampling and lookup agree", () => {
   const control = new Point(0, 2);
   const end = new Point(4, 0);
   assert.deepEqual(geometry.getPointOnCurve(0.5, origin, control, end), new Point(1, 1));
   assert.equal(geometry.getBezierYAtX(1, origin, control, end), 1);
   assert.equal(geometry.getDegreeOfTangentOnCurve(0, origin, control, end), 90);
});
