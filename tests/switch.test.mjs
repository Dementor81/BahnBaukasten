import assert from "node:assert/strict";
import test from "node:test";
import { Switch } from "../app/code/switch.ts";
import { Point, V2, geometry } from "../app/code/tools.ts";
import { AdvancedSwitchCalculations } from "../app/code/rendering/advanced/AdvancedSwitchCalculations.ts";

const location = new Point(0, 0);
const renderer = new AdvancedSwitchCalculations({
   rail_distance: 6, schwellenHöhe: 20, schwellenHöhe_2: 10,
   schwellenBreite: 4, schwellenGap: 4, sleeperIntervall: 8,
});

function leg(x, y, id) {
   const far = new Point(x, y);
   const [start, end] = x < 0 || (x === 0 && y < 0) ? [far, location] : [location, far];
   const dx = end.x - start.x, dy = end.y - start.y;
   const unit = new V2(geometry.unit(new Point(dx, dy), Math.hypot(dx, dy)));
   const rad = Math.atan2(dy, dx);
   return { id, start, end, unit, rad, cos: Math.cos(rad), sin: Math.sin(rad), slope: dy / dx };
}

for (const x of [-300, -100, 100, 300]) {
   test(`vertical DKW with lower branch at (${x}, 300)`, () => {
      const expected = [leg(0, 300, 1), leg(0, -300, 2), leg(-x, -300, 3), leg(x, 300, 4)];
      for (const tracks of [expected, [...expected].reverse()]) {
         const ordered = Switch.resolveTracks(location, tracks);
         assert.ok(ordered);
         const sw = new Switch({ location, selected: {} }, ordered);
         assert.deepEqual(sw.tracks.map(t => t.id), [1, 2, 3, 4]);

         const values = renderer.getSwitchRenderingValues(sw);
         const world = renderer.transformSwitchParameterToWorld(values);
         const { maintrack, straightBranch, curvedBranch, curvedBranch2 } = world.branches;
         [maintrack, straightBranch, curvedBranch, curvedBranch2].forEach(({ rails }, i) => {
            const center = geometry.multiply(rails.upper.add(rails.lower), 0.5);
            assert.ok(geometry.distance(center, sw.directions[i].multiply(values.branchSize)) < 1e-6);
         });
         const sleepers = renderer.getSleepersRenderingValues(values);
         assert.ok(sleepers.length > 0);
         assert.ok(sleepers.every(s => Number.isFinite(s.position.y) && s.length > 0));
         sw.toggle(new Point(0, -10));
         assert.equal(sw.branch, expected[2]);
         sw.toggle(new Point(0, 10));
         assert.equal(sw.from, expected[3]);
      }
   });
}

test("vertical crossings beyond 45 degrees stay plain crossings", () => {
   for (const y of [0, 100]) {
      assert.equal(Switch.resolveTracks(location, [
         leg(0, 300, 1), leg(0, -300, 2), leg(-300, -y, 3), leg(300, y, 4),
      ]), null);
   }
});

for (const x of [-150, 150]) {
   for (const y of [-150, 150]) {
      test(`vertical turnout joins all three tracks with branch at (${x}, ${y})`, () => {
         const common = leg(0, -2 * y, 1);
         const straight = leg(0, 2 * y, 2);
         const branch = leg(x, y, 3);
         for (const tracks of [[common, straight, branch], [branch, straight, common]]) {
            const ordered = Switch.resolveTracks(location, tracks);
            assert.ok(ordered);
            const sw = new Switch({ location, selected: {} }, ordered);
            const world = renderer.transformSwitchParameterToWorld(renderer.getSwitchRenderingValues(sw));
            const { maintrack, straightBranch, curvedBranch } = world.branches;
            for (const [track, segment] of [[common, maintrack], [straight, straightBranch], [branch, curvedBranch]]) {
               const center = geometry.multiply(segment.rails.upper.add(segment.rails.lower), 0.5);
               const direction = track.start === location ? track.unit : track.unit.invert();
               const trim = renderer.getBranchSize(sw, track);
               assert.equal(geometry.distance(center, direction.multiply(trim)), 0);
            }
            sw.toggle(location);
            assert.equal(sw.from, common);
            assert.equal(sw.branch, branch);
         }
      });
   }
}

function* permutations(items) {
   if (!items.length) yield [];
   for (const item of items) {
      for (const rest of permutations(items.filter(other => other !== item))) yield [item, ...rest];
   }
}

test("leg order and selected routes survive rebuilding horizontal and diagonal switches", () => {
   for (const [x, y, bx, by] of [[300, 0, 300, -150], [300, 150, 300, 0], [300, 150, 300, -150]]) {
      const expected = [leg(x, y, 1), leg(-x, -y, 2), leg(-bx, -by, 3), leg(bx, by, 4)];
      for (const count of [3, 4]) {
         const legs = expected.slice(0, count);
         const node = { location, selected: { 1: 3 } };
         const sw = new Switch(node, legs);
         for (const tracks of permutations(legs)) {
            const ordered = Switch.resolveTracks(location, tracks);
            assert.ok(ordered);
            sw.bind(ordered);
            assert.deepEqual(sw.tracks, legs);
            assert.equal(sw.from, legs[0]);
            assert.equal(sw.branch, legs[2]);
            assert.equal(sw.defaultPartner(legs[2]), legs[3] ?? legs[0]);
            sw.writeSelected();
            assert.deepEqual(node.selected, count === 3 ? { 1: 3 } : { 1: 3, 4: 2 });
         }
      }
   }
});

test("perpendicular T junctions and widely separated slopes stay unsupported", () => {
   const horizontal = [leg(-300, 0, 1), leg(300, 0, 2)];
   assert.equal(Switch.resolveTracks(location, [...horizontal, leg(0, 300, 3)]), null);
   assert.equal(Switch.resolveTracks(location, [...horizontal, leg(100, 300, 3)]), null);
   assert.equal(Switch.resolveTracks(location, [leg(-300, -300, 1), leg(300, 300, 2), leg(100, 300, 3)]), null);
});

test("adding and removing a fourth leg refreshes the same switch and its rendering", () => {
   const tracks = [leg(0, 300, 1), leg(0, -300, 2), leg(300, -300, 3)];
   const turnout = Switch.resolveTracks(location, tracks);
   assert.ok(turnout);
   const sw = new Switch({ location, selected: {} }, turnout);
   sw.toggle(location);
   const dkw = Switch.resolveTracks(location, [...tracks, leg(-300, 300, 4)]);
   assert.ok(dkw);
   sw.bind(dkw);
   assert.equal(sw.branch, tracks[2]);
   assert.ok(renderer.getSwitchRenderingValues(sw).branches.curvedBranch2);
   sw.bind(turnout);
   assert.equal(sw.directions.length, 3);
   assert.equal(sw.branch, tracks[2]);
   assert.equal(renderer.getSwitchRenderingValues(sw).branches.curvedBranch2, null);
});

test("incomplete or overlapping straight pairs cannot form a switch", () => {
   const pair = [leg(0, 300, 1), leg(0, -300, 2)];
   assert.equal(Switch.resolveTracks(location, pair), null);
   assert.equal(Switch.resolveTracks(location, [...pair, leg(100, 300, 3), leg(-100, 300, 4)]), null);
   assert.equal(Switch.resolveTracks(location, [...pair, leg(0, 150, 3), leg(100, 300, 4)]), null);
});
