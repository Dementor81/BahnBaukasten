import assert from "node:assert/strict";
import { registerHooks } from "node:module";
import test from "node:test";
import { TrackTraveller } from "../app/code/TrackTraveller.ts";
import { Point } from "../app/code/tools.ts";

// Keep the real network, switch, track and train classes, without loading the editor UI.
const stubs = new Set([
   "application.ts", "storage.ts", "ui.ts", "editorCommitter.ts", "pixiPrimitives.ts",
   "CouplingPointInteraction.ts", "DecouplingPointInteraction.ts", "signal.ts", "railway_crossing.ts",
]);
const hooks = registerHooks({
   load(url, context, next) {
      if (!stubs.has(url.split("/").pop())) return next(url, context);
      return {
         shortCircuit: true, format: "module",
         source: `export let Application, STORAGE, ui, EditorCommitter, gleisGraphics, circleHitArea,
            CouplingPointInteraction, DecouplingPointInteraction, Signal, RailwayCrossing;`,
      };
   },
});
const { railNetwork } = await import("../app/code/railNetwork.ts");
const { Train } = await import("../app/code/train.ts");
const { Track } = await import("../app/code/track.ts");
hooks.deregister();

for (const exit of ["A", "B"]) {
   for (const entry of ["A", "B"]) {
      test(`cross ${exit} to ${entry} and reverse with either route orientation`, () => {
         const joint = { location: new Point(0, 0) }, left = { location: new Point(-100, 0) }, right = { location: new Point(100, 0) };
         const a = new Track(...(exit === "A" ? [joint, left] : [left, joint]), 1);
         const b = new Track(...(entry === "A" ? [joint, right] : [right, joint]), 2);
         const traveller = new TrackTraveller({
            nextTrack(track, node) {
               assert.equal(node, joint);
               return track === a ? b : a;
            },
         });
         const start = { track: a, km: 50, direction: exit === "A" ? -1 : 1 };
         for (const sign of [1, -1]) {
            const origin = sign === 1 ? start : TrackTraveller.reverse(start);
            assert.equal(traveller.advance(origin, sign * 50).track, a);
            const end = traveller.advance(origin, sign * 60);
            assert.equal(end.track, b);
            assert.equal(end.km, entry === "A" ? 10 : 90);
            assert.equal(end.direction, entry === "A" ? sign : -sign);
            assert.deepEqual(traveller.advance(end, -sign * 60), origin);
         }
      });
   }
}

function edge(x1, y1, x2, y2) {
   const node = (x, y) => railNetwork.getOrCreateNode(new Point(x, y));
   return railNetwork.addEdge(node(x1, y1), node(x2, y2));
}

test("vertical switch selects straight or B-to-B branch and follows the mouse on reversal", () => {
   const stem = edge(0, 0, 0, 100);
   const straight = edge(0, 100, 0, 200);
   const branch = edge(0, 100, -100, 200);
   const car = Train.addTrain(stem, 0, 75);
   Train.moveTrain(car, 10, 0);
   assert.equal(car.pos, 75);
   Train.moveTrain(car, 0, 35);
   assert.equal(car.track, straight);
   assert.equal(car.pos, 10);
   Train.moveTrain(car, 0, -35);
   stem.nodeB.switchView.toggle(new Point(0, 100));
   assert.ok(Train.movementPossible(car, 0, 35));
   assert.equal(car.track, stem);
   assert.equal(car.pos, 75);
   Train.moveTrain(car, 0, 35);
   assert.equal(car.track, branch);
   assert.equal(car.pos, branch.length - 10);
   const x = car._coordinates.x;
   Train.moveTrain(car, 4, 0);
   assert.ok(Math.abs(car._coordinates.x - x - 2) < 0.002);
   Train.moveTrain(car, 20, -20);
   assert.equal(car.track, stem);
   const pos = car.pos;
   Train.moveTrain(car, 0, -5);
   assert.equal(car.pos, pos - 5);
});

test("one drag spans multiple tracks and a dead end rejects the entire move", () => {
   const first = edge(500, 0, 600, 0);
   edge(600, 0, 610, 0);
   const last = edge(610, 0, 710, 0);
   const car = Train.addTrain(first, 0, 75);
   assert.ok(Train.moveTrain(car, 50));
   assert.equal(car.track, last);
   assert.equal(car.pos, 15);
   assert.equal(Train.moveTrain(car, 100), false);
   assert.equal(car.track, last);
   assert.equal(car.pos, 15);
   assert.ok(Train.moveTrain(car, -50));
   assert.equal(car.track, first);
   assert.equal(car.pos, 75);
});

test("loops allow repeated visits within the 64-crossing limit", () => {
   const tracks = [edge(800, 0, 900, 0), edge(900, 0, 900, 100),
      edge(800, 100, 900, 100), edge(800, 0, 800, 100)];
   const traveller = new TrackTraveller(railNetwork);
   const start = { track: tracks[0], km: 10, direction: 1 };
   assert.deepEqual(traveller.advance(start, 6400), start);
   assert.equal(traveller.advance(start, 6500), null);
});

test("dragging a car on the branch uses its tangent while the locomotive is still vertical", () => {
   const stem = edge(1500, 0, 1500, 400);
   edge(1500, 400, 1500, 800);
   const branch = edge(1500, 400, 1200, 700);
   stem.nodeB.switchView.toggle(new Point(1500, 400));
   const first = Train.addTrain(stem, 3, 200);
   const last = Train.getLastCar(first);
   assert.ok(Train.moveTrain(last, 0, 80));
   assert.equal(last.track, branch);
   const x = last._coordinates.x;
   const km = first.pos;
   assert.ok(Train.moveTrain(last, 10, 0));
   assert.ok(last._coordinates.x > x);
   assert.ok(first.pos < km);
   assert.ok(Train.moveTrain(last, -10, 0));
   assert.equal(first.pos, km);
});
