import assert from "node:assert/strict";
import { registerHooks } from "node:module";
import test from "node:test";
import { TrackTraveller } from "../app/code/TrackTraveller.ts";
import { Point } from "../app/code/tools.ts";

// Keep the real network, switch, track and train classes, without loading the editor UI.
const stubs = new Set([
   "application.ts", "storage.ts", "ui.ts", "editorCommitter.ts", "pixiPrimitives.ts",
   "CouplingPointInteraction.ts", "DecouplingPointInteraction.ts", "signalRenderer.ts", "railway_crossing.ts",
]);
const hooks = registerHooks({
   load(url, context, next) {
      if (!stubs.has(url.split("/").pop())) return next(url, context);
      return {
         shortCircuit: true, format: "module",
         source: `export const Application = { getInstance: () => ({
               renderingManager: { renderer: { renderAllTrains() {} }, update() {} }
            }) };
            export const ui = { showInfoToast() {} };
            export let STORAGE, EditorCommitter, gleisGraphics, circleHitArea,
            CouplingPointInteraction, DecouplingPointInteraction, SignalRenderer; export const RailwayCrossing = { allCrossings: [] };`,
      };
   },
});
const { railNetwork } = await import("../app/code/railNetwork.ts");
const { Train } = await import("../app/code/train.ts");
const { Track } = await import("../app/code/track.ts");
const { Signal } = await import("../app/code/signal.ts");
const { AdvancedTrackCalculations } = await import("../app/code/rendering/advanced/AdvancedTrackCalculations.ts");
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

test("orthogonal crossings join both rail pairs and reserve one sleeper length regardless of build order", (t) => {
   t.after(() => railNetwork.clear());
   const renderer = new AdvancedTrackCalculations({ rail_distance: 14, schwellenHöhe_2: 25 });
   for (const verticalFirst of [true, false]) {
      railNetwork.clear();
      const x = 300;
      const paths = [
         [new Point(x - 200, 0), new Point(x + 200, 0)],
         [new Point(x, -200), new Point(x, 200)],
      ];
      if (verticalFirst) paths.reverse();
      for (const path of paths) railNetwork.addPath(path);
      const node = railNetwork.nodeAt(new Point(x, 0));
      assert.equal(railNetwork.degree(node), 4);
      assert.equal(node.switchView, null);
      for (const track of railNetwork.edgesAt(node)) {
         const line = renderer.calculateTrackPoints(track);
         const atStart = track.nodeA === node;
         const vertical = track.vector.x === 0;
         assert.deepEqual(atStart ? line.start : line.straightEnd, node.location);
         assert.equal(atStart ? line.sleeperStartInset : line.sleeperEndInset, vertical ? 25 : 0);
         assert.equal(atStart ? line.sleeperEndInset : line.sleeperStartInset, 0);
         const opposite = renderer.calculateTrackPoints(track.connectionAt(node));
         for (const rail of ["inner", "outer"]) {
            assert.deepEqual(line.rails.straight[rail][atStart ? "start" : "end"],
               opposite.rails.straight[rail][atStart ? "end" : "start"]);
         }
      }
   }
});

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

function turnout(x) {
   const stem = edge(x, 0, x, 400);
   const straight = edge(x, 400, x, 800);
   const branch = edge(x, 400, x - 300, 700);
   const toggle = () => stem.nodeB.switchView.toggle(new Point(x, 400));
   toggle();
   const first = Train.addTrain(stem, 3, 200);
   const last = Train.getLastCar(first);
   assert.ok(Train.moveTrain(first, 0, 80));
   assert.equal(last.track, branch);
   return { stem, straight, branch, first, last, toggle };
}

test("a conflicting turnout blocks only the step that would split the train", () => {
   const { stem, straight, branch, first, last, toggle } = turnout(2200);
   toggle();
   // The next car reaches the points after 15 units. Landing there is still valid.
   assert.ok(Train.moveTrain(first, 0, 15));
   const cars = [first, first.trainCoupledBack, last.trainCoupledFront, last];
   const snapshot = () => cars.map(car => [car.track.id, car.pos, car.trackDirection]);
   const before = snapshot();
   assert.equal(last.track, branch);
   assert.equal(Train.movementPossible(first, 0, 0.001), false);
   assert.equal(Train.moveTrain(first, 0, 0.001), false);
   assert.equal(Train.moveTrain(last, -100, 100), false);
   assert.deepEqual(snapshot(), before);
   assert.ok(Train.moveTrain(first, 0, -80));
   assert.equal(last.track, stem);
   assert.ok(Train.moveTrain(first, 0, 80));
   assert.equal(last.track, straight);
});

test("a trailing move can leave the unselected branch, but reversing into the wrong leg is blocked", () => {
   const { stem, branch, first, last, toggle } = turnout(2800);
   assert.ok(Train.moveTrain(first, 0, 160));
   assert.equal(first.track, branch);
   toggle();
   assert.ok(Train.moveTrain(first, 80, -80));
   assert.equal(first.track, stem);
   assert.equal(Train.moveTrain(first, 0, 80), false);
   assert.ok(Train.moveTrain(first, 0, 10));
   assert.equal(last.track, branch);
   assert.ok(Math.abs((400 - first.pos) + (branch.length - last.pos) - 160) < 1e-8);
});

test("restore recovers the occupied branch, including a short edge between car centres", () => {
   const { stem, branch, first, last, toggle } = turnout(3400);
   toggle();
   railNetwork.splitEdge(stem, new Point(3400, 395));
   const cars = [first, first.trainCoupledBack, last.trainCoupledFront, last];
   const copies = cars.map(car => Train.FromObject(car.stringify()));
   const original = Train.allTrains;
   try {
      Train.allTrains = copies;
      copies.forEach(car => car.restore());
      assert.ok(Train.moveTrain(copies[3], 10, 0));
      assert.equal(copies[3].track, branch);
      assert.ok(copies[3].pos > last.pos);
      assert.ok(copies[0].pos < first.pos);
   } finally {
      Train.allTrains = original;
   }
});

test("no partial commit at a dead end, after uncoupling or after recoupling", () => {
   const track = edge(4000, 0, 4400, 0);
   const first = Train.addTrain(track, 1, 200);
   const last = first.trainCoupledBack;
   assert.equal(Train.moveTrain(first, 160), false);
   assert.deepEqual([first.pos, last.pos], [200, 250]);
   first.uncouple();
   assert.ok(Train.moveTrain(last, 15));
   assert.deepEqual([first.pos, last.pos], [200, 265]);
   first.coupleBack(last);
   assert.ok(Train.moveTrain(first, 10));
   assert.deepEqual([first.pos, last.pos], [210, 260]);
   const [left, right] = railNetwork.splitEdge(track, new Point(4230, 0));
   assert.ok(Train.moveTrain(last, -5));
   assert.equal(first.track, left);
   assert.equal(last.track, right);
   assert.deepEqual([first.pos, last.pos], [205, 25]);
});

test("a broken connection between cars parks the train", () => {
   const first = Train.addTrain(edge(4600, 0, 4800, 0), 0, 175);
   const last = Train.addTrain(edge(4810, 0, 5000, 0), 0, 20);
   first.coupleBack(last);
   assert.equal(Train.movementPossible(first, 5), false);
   assert.equal(Train.moveTrain(first, 5), false);
   assert.deepEqual([first.pos, last.pos], [175, 20]);
});

test("a gap with no matching rail distance is rejected even with a selected branch", () => {
   const stem = edge(5200, 0, 5300, 0);
   edge(5300, 0, 5320, 0);
   edge(5300, 0, 5310, 10);
   edge(5310, 10, 5320, 0);
   const exit = edge(5320, 0, 5420, 0);
   const first = Train.addTrain(stem, 0, 80);
   const last = Train.addTrain(exit, 0, 20);
   first.pos = 95;
   last.pos = 5;
   first.coupleBack(last);
   let reported = false;
   assert.equal(Train.moveTrain(first, 1, 0, () => { reported = true; }), false);
   assert.ok(reported);
   assert.deepEqual([first.pos, last.pos], [95, 5]);
});

test("coupled cars stay spaced for two laps each way around an octagon", () => {
   const points = [[0,0],[300,0],[400,100],[400,400],[300,500],[0,500],[-100,400],[-100,100]];
   const loop = points.map(([x, y], i) => {
      const [u, v] = points[(i + 1) % points.length];
      return edge(6000 + x, y, 6000 + u, v);
   });
   const first = Train.addTrain(loop[0], 3, 60);
   const cars = [first, first.trainCoupledBack, first.trainCoupledBack.trainCoupledBack, Train.getLastCar(first)];
   const length = loop.reduce((sum, track) => sum + track.length, 0);
   function position(car) {
      const i = loop.indexOf(car.track);
      const forward = car.track.nodeA.location.equals(new Point(6000 + points[i][0], points[i][1]));
      return loop.slice(0, i).reduce((sum, track) => sum + track.length, 0) +
         (forward ? car.pos : car.track.length - car.pos);
   }
   for (const sign of [1, -1]) {
      for (let step = 0; step < 100; step++) {
         const grabbed = cars[step % cars.length];
         const i = loop.indexOf(grabbed.track);
         const [x, y] = points[i], [u, v] = points[(i + 1) % points.length];
         const scale = sign * length / 50 / ((u - x) * grabbed.track.unit.x + (v - y) * grabbed.track.unit.y);
         assert.ok(Train.moveTrain(grabbed, (u - x) * Math.abs(scale) * sign, (v - y) * Math.abs(scale) * sign));
         for (const [j, offset] of [0, 50, 105, 160].entries()) {
            const expected = (60 + sign * (step + 1) * length / 50 + offset + length * 3) % length;
            assert.ok(Math.abs(position(cars[j]) - expected) < 1e-7);
         }
      }
   }
});

test("short edges between cars block a conflicting move until the switch is corrected", () => {
   const stem = edge(7000, 0, 7200, 0);
   const straight = edge(7200, 0, 7220, 0);
   const branch = edge(7200, 0, 7210, 10);
   edge(7210, 10, 7220, 0);
   const exit = edge(7220, 0, 7420, 0);
   const first = Train.addTrain(stem, 1, 100);
   const last = first.trainCoupledBack;
   stem.nodeB.switchView.toggle(new Point(7200, 0));
   assert.ok(Train.moveTrain(first, 90));
   assert.equal(first.track, stem);
   assert.equal(last.track, exit);
   const km = last.pos;
   stem.nodeB.switchView.toggle(new Point(7200, 0));
   assert.ok(Train.moveTrain(first, 2));
   assert.ok(Math.abs(last.pos - km - 2) < 1e-8);
   assert.equal(Train.moveTrain(first, 12), false);
   assert.equal(first.track, stem);
   assert.equal(first.pos, 192);
   assert.ok(Math.abs(last.pos - km - 2) < 1e-8);
   stem.nodeB.switchView.toggle(new Point(7200, 0));
   assert.ok(Train.moveTrain(first, 12));
   assert.equal(first.track, branch);
   assert.notEqual(first.track, straight);
});

function signalAt(track, km, facing = 1, handler) {
   const signal = new Signal({
      rules: [],
      getAnimationKindsForAspect: () => [],
      hasDependencyHandler: () => Boolean(handler),
      checkSignalDependency: handler,
   });
   track.AddSignal(signal, km, facing === -1, false);
   return signal;
}

test("signal scans follow a vertical turnout and reverse local facing across B-to-B", () => {
   const stem = edge(8000, 0, 8000, 100);
   const straight = edge(8000, 100, 8000, 200);
   const branch = edge(7900, 200, 8000, 100);
   const source = signalAt(stem, 60);
   const through = signalAt(straight, 20);
   signalAt(branch, 130, 1); // Faces the other way.
   const near = signalAt(branch, 100, -1);
   const far = signalAt(branch, 30, -1);
   far.setSignalAspect("HPsig", true, false);
   assert.equal(source.search4Signal(source, 1), through);
   stem.nodeB.switchView.toggle(new Point(8000, 100));
   assert.equal(source.search4Signal(source, 1), near);
   assert.equal(source.search4Signal(source, 1, "HPsig"), far);
   assert.equal(near.search4Signal(near, -1), source);
   assert.equal(far.search4Signal(far, 1), null);
});

test("both dependency passes retain their source across an A-to-A joint and stop when handled", () => {
   const stem = edge(8500, 100, 8500, 200);
   const branch = edge(8500, 100, 8600, 0);
   const calls = [];
   const handler = (receiver, partner) => {
      calls.push([receiver, partner]);
      return receiver === advance && partner === main;
   };
   signalAt(stem, 95, -1, handler);
   const advance = signalAt(stem, 70, -1, handler);
   const middle = signalAt(branch, 25, 1, handler);
   const main = signalAt(branch, 80, 1);
   signalAt(branch, 105);
   advance.setSignalAspect("VRsig");
   assert.deepEqual(calls, [[advance, middle], [advance, main]]);
   calls.length = 0;
   main.setSignalAspect("HPsig");
   assert.deepEqual(calls, [[middle, main], [advance, main]]);
});

test("a loop revisits the skipped part of the starting track exactly once", () => {
   const start = edge(9000, 0, 9100, 0);
   edge(9100, 0, 9100, 100);
   edge(9000, 100, 9100, 100);
   edge(9000, 0, 9000, 100);
   const seen = [];
   const source = signalAt(start, 50, 1, (_, partner) => { seen.push(partner); return false; });
   const before = signalAt(start, 20);
   const after = signalAt(start, 80);
   source.setSignalAspect("slave");
   assert.deepEqual(seen, [after, before]);
   assert.equal(source.search4Signal(source, 1, "missing"), null);
   assert.equal(source.search4Signal(source, -1, "missing"), null);
});

// Call the timer callback synchronously and stub only the start/stop button.
function automatic(t, train) {
   const original = globalThis.$;
   globalThis.$ = () => ({ removeClass() { return this; }, addClass() { return this; }, html() {} });
   t.after(() => {
      Train.stopAllTrains();
      if (original === undefined) delete globalThis.$;
      else globalThis.$ = original;
   });
   Train.startTrain(train);
}

for (const sign of [1, -1]) {
   test(`automatic movement through ${sign === 1 ? "B-to-B" : "A-to-A"} maintains speed across restart and reversal`, t => {
      const x = sign === 1 ? 9500 : 10000;
      const stem = edge(x, 0, x, 100);
      const jointY = sign === 1 ? 100 : 0;
      const branch = edge(x, jointY, x - sign * 100, jointY + sign * 100);
      const car = Train.addTrain(stem, 0, 50);
      car.movementDirection = sign;
      const speed = Train.MOVEMENT_SPEED;
      car.pos = sign === 1 ? stem.length - speed : speed;
      automatic(t, car);
      Train.updateMovingTrains();
      assert.equal(car.track, stem);
      assert.equal(car.pos, jointY);
      Train.updateMovingTrains();
      assert.equal(car.track, branch);
      const entry = sign === 1 ? branch.length : 0;
      assert.equal(car.pos, entry - sign * speed);
      Train.stopTrain(car);
      Train.startTrain(car);
      Train.updateMovingTrains();
      assert.equal(car.pos, entry - sign * 2 * speed);
      car.movementDirection = -sign;
      for (let i = 0; i < 3; i++) Train.updateMovingTrains();
      assert.equal(car.track, stem);
      assert.equal(car.pos, jointY - sign * speed);
   });
}

test("automatic movement stops the entire train at a conflicting switch and can restart in reverse", t => {
   const { first, last, toggle } = turnout(10600);
   toggle();
   automatic(t, first);
   for (let i = 0; i < 7; i++) Train.updateMovingTrains();
   assert.ok(Train.movingTrains.has(first));
   const positions = [first.pos, last.pos];
   Train.updateMovingTrains();
   assert.deepEqual([first.pos, last.pos], positions);
   assert.equal(Train.movingTrains.has(first), false);
   assert.equal(Train.movementTimer, null);
   first.movementDirection = -1;
   Train.startTrain(first);
   Train.updateMovingTrains();
   assert.equal(first.pos, positions[0] - Train.MOVEMENT_SPEED);
   assert.equal(last.pos, positions[1] + Train.MOVEMENT_SPEED);
});
