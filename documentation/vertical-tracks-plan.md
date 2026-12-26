# Vertical tracks: implementation plan

Status: **planning complete, not implemented.** Do not start until this plan is picked up deliberately.
Created: 2026-12-26 (from a full codebase investigation; all line references below were verified against the code at that date).
Companion doc: `documentation/track-network-model.md` (the node–edge model this plan builds on).

## 1. Goal and background

The editor currently forbids building tracks that run vertically. The restriction exists
because a track's internal representation always runs "left to right": `km` is measured from
the canonical `nodeA` to `nodeB`, and the canonical order (`nodeIsBefore`: by `x`, then `y`)
made every track point rightward. Allowing vertical tracks would break that convention unless
everything that leans on it is fixed.

Tracked as a big feature in `main.todo`: «Strecken senkrecht bauen».

Relevant invariant (track-network-model.md §2.1): *"`a` precedes `b` lexicographically
(`x`, then `y`), which renderers implicitly assume."* This plan **extends** that invariant
(it already has the `y` fallback for equal `x`); it does not replace it.

Scope: 100% (axis-aligned) vertical tracks — drawing, switches, signals, trains, loops —
with all existing horizontal layouts remaining behavior- and pixel-identical.

## 2. Locked decisions

| # | Topic | Decision | Consequence |
|---|-------|----------|-------------|
| D1 | Build gate | Remove the vertical ban **and** the `xDirection` rule; keep the 45° angle check as the only direction rule | Enables vertical strokes and diagonal→vertical kinks; removes the incidental loop guard (replaced by D2) |
| D2 | Loops | **Support cycles** (do not prevent them) | `search4Signal` gets a visited-set guard; trains may circulate on loops |
| D3 | 90° corners | **Keep as-is** | Strokes meeting at a shared node may join at any angle; `nextTrack` only passes kinks < 90°, so a 90° corner is drawable but a dead end for trains/signals. Rectangular loops are undrivable; only sub-90° loops (octagons, gentle rings) circulate |
| D4 | Signal `above` flag | Derive from the **perpendicular side** everywhere (not screen-y) | Backward-compatible for horizontal saves; signals on diagonal tracks in old saves may load on the opposite side (accepted) |
| D5 | Train movement | **Full direction-of-travel fix now** (not staged) | Direction-aware crossing + projection drag + signal-scan fix land with this feature |
| D6 | Drag movement | **Projection everywhere** (not hybrid by orientation) | Trains follow the pointer's projection onto the track; diagonal trains move ~half the previous speed per horizontal pixel (accepted); automatic movement is separated from the pixel-drag path |

## 3. Current state — what the investigation found

### 3.1 The restriction itself

`app/code/track.ts`, `Track.isValidTrackNodePoint` (lines 15–36), called for every
grid-snapped candidate point during a track drag (`TrackBuildInteraction.onDrag`):

```ts
static isValidTrackNodePoint(p: Point, nodes: Point[] | null): boolean {
   if (!nodes || nodes.length === 0) return true;
   const lastNode = nodes[nodes.length - 1];
   if (p.equals(lastNode)) return true;
   if (p.x === lastNode.x && p.y != lastNode.y) return false;   // ← line 19: THE vertical ban

   if (nodes.length >= 2) {
      const secondLastNode = nodes[nodes.length - 2];
      const xDirection = Math.sign(lastNode.x - secondLastNode.x);
      const newXDirection = Math.sign(p.x - lastNode.x);
      if (xDirection !== 0 && newXDirection !== xDirection) return false;  // ← lines 21–25

      // ... 45° angle-consistency check (lines 27–33), fully 2-D and direction-agnostic
   }
   return true;
}
```

Three rules, three roles:

1. **Line 19** — rejects any candidate directly above/below the last anchor. This is the
   explicit vertical ban. It fires even for the *first* segment of a stroke
   (`nodes.length === 1`), so a purely vertical stroke is impossible today.
2. **Lines 21–25 (`xDirection`)** — forbids reversing the x-direction. A 1-D vestige of the
   left-to-right model. It is *stricter* than the 45° rule: it also blocks a
   diagonal→vertical transition (a 45° kink the angle rule would allow). It is also what
   makes loops impossible today: x can never decrease, and (with vertical banned) never stay
   constant, so a stroke can never return to its start.
3. **Lines 27–33** — the real direction constraint: consecutive segments may deviate by at
   most 45°. Already fully 2-D; needs no change.

Note: the 45° cap only constrains kinks *within one stroke*. Separate strokes meeting at a
shared grid node may join at any angle (today: any angle except vertical; after D1: any
angle). Traversal (`nextTrack`) only passes a node when the kink is < 90°
(`railNetwork.ts:233`: `angle && angle > 90 ? other : null`), so ≥ 90° joins are dead ends
for trains and signal search — this is D3's "keep as-is" behavior.

### 3.2 The network core is already vertical-ready

The node–edge layer generalizes to vertical without changes:

- `nodeIsBefore` (`node.ts:50–52`): `a.x < b.x || (a.x === b.x && a.y < b.y)` — vertical
  tracks are canonically ordered top→bottom (y grows downward in Pixi).
- `addPath` (`railNetwork.ts:124–139`): reverses a stroke into canonical order; the `y`
  fallback is already present (lines 127–132).
- `#ensureOrder` (`railNetwork.ts:439–449`): swaps `nodeA`/`nodeB` and remaps
  `km → length − km` (signals, trains, crossings) when geometry violates the order — works
  for vertical.
- `splitEdge`, `#joinThrough`/`joinCollinearEdges` (cross-product collinearity),
  `nextTrack`/`Switch.getAngleBetweenTracks` (vector-based), storage (id/km-based) — all
  direction-agnostic.

### 3.3 Root cause for trains/signals: direction of travel vs canonical km

`km` is measured from canonical `nodeA` → `nodeB`. For all-horizontal layouts the canonical
direction coincides with the direction trains actually move, which is why the current model
works. Vertical tracks make the two diverge.

**The broken assumption.** `Train.#resolvePosition` (`train.ts:279–293`) carries a moving
position across a node:

```ts
const forward = km > current.length;
const next = railNetwork.nextTrack(current, forward ? current.nodeB : current.nodeA);
if (!next) return null;
km = forward ? km - current.length : next.length + km;
current = next;
```

This silently assumes the next track is always entered from the endpoint *opposite* the exit
endpoint — i.e. that `+km` is always "forward". It breaks whenever the next track's shared
endpoint is not the one assumed.

**Concrete teleport case (buildable after D1).** Vertical track `(0,0)→(0,100)` (km grows
downward) bending 45° into a down-left diagonal `(−100,200)→(0,100)`. The bend is 45°
(< 90°), so `nextTrack` passes it. But the diagonal's canonical `nodeA` is `(−100,200)` and
its `nodeB` is the shared `(0,100)`. A train moving down the vertical track reaches the node
and `#resolvePosition` drops it at `km ≈ 0` on the diagonal — near `(−100,200)`, ~141 units
away. **The train teleports and its direction effectively reverses.**

**This bug exists today, latently, for diagonals.** Example: track1 `(0,0)→(100,100)`,
track2 `(50,200)→(100,100)` — a ~71.6° bend, both `nodeB` at `(100,100)`, traversable, same
teleport. It has gone unnoticed because most layouts are horizontal. For horizontal tracks
the bug is provably impossible: any traversable continuation of a rightward-moving train
always has its far end with positive x, hence its `nodeA` at the shared node.

**Why `nextTrack` itself is fine.** At a degree-2 node it returns the only other incident
track (the only continuation). At a turnout the route is keyed by the incoming track
(`node.selected[track.id]`, plus the reverse-entry loop at `railNetwork.ts:240–242`), so
approaching from either side resolves correctly. Only the km-entry mapping is wrong.

**Automatic movement.** `Train.updateMovingTrains` (`train.ts:780–803`) computes
`movementDirection × MOVEMENT_SPEED` (±2) and funnels it through the same pixel-drag path
(`movementX / scale / cos`). For a vertical track `cos ≈ 0`, so `#computeMovePlan`
(`train.ts:316–319`) hits the `|cos| < 1e-9` bail and the train stops with the toast
«Zug kann nicht weiter fahren». Latent quirk: because the km-ish amount is divided by `cos`,
automatic speed on diagonal tracks is implicitly scaled by `1/cos` (only correct at
`cos = 1`). Note `unit.x ≥ 0` always under canonical order (`nodeA.x ≤ nodeB.x`), so `cos`
is never negative.

**The same assumption in signal search.** `Signal.search4Signal` (`signal.ts:185–214`)
steps signals by index in a fixed `dir` and, on crossing a node, sets
`index = dir == DIRECTION.LEFT_2_RIGHT ? 0 : track.signals.length - 1` (line 210). That
assumes the next track is scanned from its `nodeA` when going "forward". The same
antiparallel case makes it start from the wrong end *and* with the wrong sense, so a
main/advance-signal dependency chain can latch onto the wrong signal or miss one entirely on
vertical/diagonal geometry. Additionally, the outer `while (track)` loop has no visited set —
on a cycle with no matching signal it **never terminates (app hang)**. This is the only
unbounded traversal in the codebase.

### 3.4 The switch system's slope assumptions

`Track.slope` (`track.ts:136–138`) is `vector.y / vector.x` → ±Infinity for vertical.

- **`Switch.isValidSwitch`** (`switch.ts:49–61`): counts duplicate slopes
  (`equal_slopes`) and rejects when `|slopes[i-1] − slopes[i]| > 1`. Vertical (Inf) vs a
  diverging track (finite) always fails → **every vertical junction is rejected, so no
  switch is ever created there** (`refreshNode`, `railNetwork.ts:246–259`). A degree-3+ node
  without a switch view is also a traversal dead end (`nextTrack` returns null when
  `node.switchView` is missing) — so work items 4.1 and 4.2 must land together.
- **`Switch.bind`** (`switch.ts:120–141`): sorts `left_tracks`/`right_tracks` by
  `b.slope - a.slope` (NaN comparator when two tracks are vertical) and sorts the DKW
  remainder by `a.start.x - b.start.x` (degenerate when x is equal). The left/right
  (arrival/departure) split via `end/start.equals(location)` happens to align with the
  top/bottom split for a vertical spine (the track above the switch has `nodeB = location`,
  the one below has `nodeA = location` — a consequence of canonical order), and the
  straight-pair match by identical `rad` is direction-agnostic (both vertical spine tracks
  have `rad = +90°`). These should be made explicit rather than left to coincidence.
- **`Switch.calculateParameters`** (`switch.ts:161–179`): `this.slope = track3.slope −
  track2.slope` (line 174) → Inf/NaN for vertical.
- **Wing-rail formula** (`AdvancedSwitchCalculations.ts:231, 235`): consumes
  `Math.abs(sw.slope)` in
  `SWITCH_WING_RAIL_THICKNESS * (1 + SWITCH_WING_RAIL_SLOPE_FACTOR − |sw.slope| * SWITCH_WING_RAIL_SLOPE_FACTOR)`
  → NaN/Inf drawing coordinates → switch rails render wrong or not at all.
- **`Switch.switch_A_Switch`** (`switch.ts:63–72`): DKW side selection uses
  `mouseX < sw.location.x` — the wrong axis for a vertical DKW (the user clicks above/below).
  Called from `SwitchInteraction.onUp` (`SwitchInteraction.ts:18–22`), which passes
  `local.x`; only the heuristic in `switch.ts` needs to change.
- **`SWITCH_TYPE` mirror mapping** (`getSwitchLocalFrame`,
  `AdvancedSwitchCalculations.ts:17–47`): the math is spine-relative — `findAngle` subtracts
  `track1.rad` and the local frame rotates by the spine angle. Under canonical order the
  spine unit is always `(1,0)` (horizontal) or `(0,1)` (vertical), so the normalization flip
  (`spine.x < 0 || (spine.x === 0 && spine.y < 0)`) never fires and rotation is 0° or 90°.
  Hand-verified cases for a downward spine: branch world-right → `findAngle = 0° − 90° =
  270°` → type 3 (FROM_LEFT) → mirrorX → maps back to world `(1,0)` ✓; branch world-left →
  `180° − 90° = 90°` → type 1 (TO_RIGHT) → mirrorY → `(-1,0)` ✓; branch upper-right →
  `315° − 90° = 225°` → type 3 → mirrorX ✓. **Likely rotation-invariant, but all four
  types must be confirmed with a vertical spine via the debug renderer.** The enum names
  (TO_RIGHT etc.) are misleading; the math is what matters.

### 3.5 Loops

- **Cycles become drawable** once D1 lands: with `xDirection` gone (or skipped after a
  vertical segment), a stroke can go right → down → left → up and close; the 45° kink limit
  is satisfied by an octagonal loop. Across strokes, four single-segment strokes can form a
  rectangle (90° corners).
- **Traversability:** per D3, only loops whose every joint is < 90° (octagons, gentle rings)
  are drivable; rectangular loops stall at every corner.
- **Train behavior on cycles:** `#resolvePosition`'s 64-step guard (`train.ts:285`) returns
  null safely; a circulating train overshoots at most a track or two per movement step, well
  under the guard, so circulation works once the crossing logic is direction-aware (4.4).
- **Signal behavior on cycles:** `search4Signal` hangs without a visited set (4.5).
- **Direction consistency around a ring:** canonical km orientations around a loop generally
  will NOT agree with the circulation direction (e.g. the bottom edge runs leftward in
  circulation but its km grows left→right). The direction-aware crossing (4.4/4.5) handles
  this by entering each next track at its shared endpoint.

## 4. Work items

### 4.1 Build gate — `app/code/track.ts` *(small)*

In `isValidTrackNodePoint`:

- **Remove line 19** (the `p.x === lastNode.x && p.y != lastNode.y → false` ban).
- **Remove the `xDirection` rule (lines 21–25).** The 2-D 45° angle check (lines 27–33)
  becomes the sole direction rule; it already handles reversals (180° > 45°), vertical
  strokes, and diagonal→vertical kinks.
- Keep everything else (the `p.equals(lastNode)` early-out and the truncation logic in
  `TrackBuildInteraction.onDrag` are unaffected).

*Conservative alternative (not chosen):* removing only line 19 is the bare minimum for pure
vertical strokes (the first segment of a stroke skips the `nodes.length >= 2` checks). Keeping
`xDirection` would still block diagonal→vertical kinks within a stroke and retain the
incidental loop guard — but D2 replaces that guard with an explicit one anyway.

*Must land together with 4.2:* until `isValidSwitch` is fixed, vertical junctions are drawn
but never become switches — and a degree-3+ node without a switch view is a traversal dead
end.

### 4.2 Switch system — `app/code/switch.ts` + `app/code/rendering/advanced/AdvancedSwitchCalculations.ts` *(medium — highest-risk area)*

1. **`isValidSwitch` (`switch.ts:49–61`)** — replace slope comparisons with
   direction-vector/angle comparisons:
   - "equal slope" (the `equal_slopes` count) → "parallel" (unit vectors collinear). Under
     canonical order `rad ∈ [−90°, +90°]`, so equal slope ⟺ equal rad; comparing rads with a
     tolerance is the exact generalization.
   - The `|Δslope| > 1` steepness heuristic → an angle-difference criterion. **The exact
     tolerance mapping must preserve the current acceptance boundary for all
     horizontal/diagonal layouts** — verify against the two prebuilds and hand-built junctions
     at the boundary (open item O1).
2. **`bind` (`switch.ts:120–141`)** — replace `sort((a, b) => b.slope - a.slope)` with a
   descending-`rad` sort. This is order-preserving for every existing layout: `slope = tan(rad)`
   is monotonic on `rad ∈ (−90°, 90°)`, and vertical (`rad = +90°`) sorts last exactly where
   `+Inf` sorted first-to-last before. Replace the DKW `rest.sort((a, b) => a.start.x -
   b.start.x)` with the same rad sort. Keep the left/right classification via
   `end/start.equals(location)` and document *why* it is orientation-safe (canonical order
   makes it a top/bottom split for vertical spines); the straight-pair match by identical
   `rad` stays.
3. **`calculateParameters` (`switch.ts:174`)** — `sw.slope` must become finite for vertical.
   Two options (open item O2):
   - **(a, recommended — lowest risk):** keep the slope-space value but compute it safely:
     `sw.slope = tan(track3.rad) − tan(track2.rad)` with `tan` clamped to ±T (the clamp value
     is a visual tuning parameter for vertical switches). For every non-vertical track this is
     numerically identical to today (`slope = dy/dx = tan(rad)` exactly), so horizontal and
     diagonal switch rendering cannot regress; only vertical switches get a new (tuned) look.
   - **(b, cleaner):** replace the slope difference with the angle deviation
     `angleBetweenRad(track3.unit, track2.unit)` and recalibrate
     `SWITCH_WING_RAIL_SLOPE_FACTOR` so horizontal switches render identically. More work,
     more verification (including the diagonal turnout in prebuild `2gleisig`).
4. **Wing-rail formula (`AdvancedSwitchCalculations.ts:231, 235`)** — consumes
   `Math.abs(sw.slope)`; follows from option 3 above. Verify with
   `DEBUG_VISUALIZE_SWITCH_PARAMS` (`rendering/advanced/constants.ts`) and the prebuilds.
5. **`switch_A_Switch` (`switch.ts:63–72`)** — replace the DKW `mouseX < sw.location.x`
   heuristic with a projection of the click point onto the switch spine (or its local frame),
   so "which side was clicked" is relative to the spine direction for any orientation. The
   non-DKW branch (swap `track2`/`track3`) is orientation-independent and stays. Open item
   O3: work out the exact side mapping with the debug renderer.
6. **Mirror-mapping verification** — no expected code change; confirm all four `SWITCH_TYPE`
   values render correctly with a downward vertical spine (§3.4 hand analysis says they
   should).

### 4.3 Signal placement — `app/code/managers/EventManager.ts` *(small)*

In `getHitInfoForSignalPositioning` (lines 394–414):

1. **Line 396 prefilter** — `NumberUtils.between(testPoint.x, track.start.x, track.end.x)`
   collapses to a single value for a vertical track: the pointer must sit *exactly* on the
   track's x, so dragging a signal near a vertical track almost never registers. Replace with
   a 2-D bounding-box prefilter (min/max of both endpoints on each axis, plus a small
   margin) or drop the prefilter entirely — `pointToSegmentDistance` (line 397) is the real
   test and is direction-agnostic.
2. **Line 409 `above`** — `above: testPoint.y < point.y` is a screen-y concept; for a
   vertical track the natural side is horizontal, so the flag becomes meaningless — yet
   `alignSignalContainerWithTrack` (`application.ts:166–184`) and `search4Signal`'s parity
   logic (`signal.ts:186, 191–197`) both consume it. Replace with the perpendicular-side
   rule (D4):

   ```ts
   const perp = geometry.perpendicular(track.unit);
   above: geometry.dotProduct(
      { x: testPoint.x - point.x, y: testPoint.y - point.y },
      perp
   ) < 0
   ```

   Consistency check: for a horizontal track (`unit = (1,0)`, `perp = (0,1)` pointing down)
   the dot product is `testPoint.y − point.y`, so the rule is **exactly** the current y-rule —
   old horizontal saves are unaffected. For a downward vertical track (`unit = (0,1)`,
   `perp = (−1,0)`) a pointer to the right gives `above = true`, and placement
   (`sign = above ? −1 : 1`, offset `perp · sign · dist`) puts the signal on the side the user
   clicked — which is the intuitive behavior.
3. **No change** to `alignSignalContainerWithTrack`, `SignalRenderer`, `signalDrag.ts`, or
   the save format (`above`/`flipped` stay persisted as-is; only the derivation of new values
   changes). Accepted consequence: old saves with signals on diagonal tracks may load with
   the signal on the opposite side (D4).

### 4.4 Direction-aware train movement — `app/code/train.ts` + `app/code/interactions/TrainInteraction.ts` *(medium)*

1. **`TrainInteraction.onDrag` (lines 27–31)** — pass `e.movementY` alongside
   `e.movementX` into `Train.moveTrain`.
2. **`Train.#computeMovePlan` (lines 301–338)** — replace
   `movementX / scale / cos` (and delete the `|cos| < 1e-9` bail) with the projection
   (D6):

   ```ts
   const unit = cars[0].track!.unit;
   const kmDelta =
      (movementX * unit.x + movementY * unit.y) /
      app.renderingManager!.viewport.scale.x;
   ```

   - Horizontal: `unit = (1,0)` → `kmDelta = movementX / scale` — identical to today
     (`cos = 1`).
   - Vertical: `unit = (0,1)` → `kmDelta = movementY / scale` — works.
   - Diagonal: the train follows the pointer's projection onto the track. **Accepted change
     (D6):** on a 45° track the old formula moved `movementX / 0.707 ≈ 1.41 ×` per horizontal
     pixel ("horizontal position tracking"); the projection moves `movementX × 0.707 ≈ 0.71 ×`
     — roughly half the speed per horizontal pixel, and geometrically correct (the train stays
     under the pointer's projection).
   - Update `movementPossible` (line 351) to the new signature.
3. **`Train.#resolvePosition` (lines 279–293)** — enter the next track at whichever endpoint
   is actually shared (the core direction fix):

   ```ts
   while (km < 0 || km > current.length) {
      if (++guard > 64) return null;
      const forward = km > current.length;
      const exitNode = forward ? current.nodeB : current.nodeA;
      const next = railNetwork.nextTrack(current, exitNode);
      if (!next) return null;
      const overshoot = forward ? km - current.length : -km;   // always ≥ 0
      km = next.nodeA === exitNode ? overshoot : next.length - overshoot;
      current = next;
   }
   ```

   Overshoot past a whole track still loops correctly (`km < 0` after a nodeB entry, or
   `km > length` after a nodeA entry → next iteration exits the other end). No persistent
   heading state is needed: the sense on each track falls out of the shared endpoint, and the
   projection in (2) handles the sign of subsequent moves naturally.
4. **Separate automatic movement from the pixel path** — `updateMovingTrains`
   (lines 780–803) must move the train by a clean signed km delta
   (`movementDirection × MOVEMENT_SPEED`) instead of funneling it through
   `#computeMovePlan`'s pixel projection. This also fixes the latent quirk where automatic
   speed on diagonal tracks was implicitly scaled by `1/cos`. Keep the
   plan-then-commit structure (`moveTrain` → `#computeMovePlan` → commit) so a train is never
   left half-moved; the automatic path can reuse the same plan/commit machinery with an
   explicit km delta.
5. **Loops:** with (3) and (4), a train circulates correctly on any drivable loop
   (sub-90° joints, per D3); the 64-step guard remains the cycle safety valve.

### 4.5 Direction-aware signal traversal — `app/code/signal.ts` *(medium)*

In `search4Signal` (lines 185–214):

1. **Cycle guard (D2):** add a `visited: Set<Track>` to the outer `while (track)` loop;
   return `null` when a track is revisited (the whole cycle was searched without a match).
   This is the only unbounded traversal in the codebase and would otherwise hang the app on a
   loop with no matching signal.
2. **Shared-endpoint scan start:** on crossing to `next`, start the scan at the index of the
   endpoint that is actually shared:

   ```ts
   const node = dir == 1 ? track.nodeB : track.nodeA;   // exit node (existing)
   track = railNetwork.nextTrack(track, node);
   if (track) {
      // direction of travel relative to the next track's km:
      const scanDir = track.nodeA === node ? +1 : -1;   // entering from nodeA → +km
      index = scanDir === 1 ? 0 : track.signals.length - 1;
      // ...and continue scanning in `scanDir`, not the global `dir`
   }
   ```

3. **Decouple search direction from scan direction:** today `dir` is used both for choosing
   the exit node and for the index scan, assuming they always coincide. After a crossing onto
   an antiparallel track they do not — the scan sense must flip while the search direction
   (which signals are "upstream"/"downstream" for the dependency logic) is preserved. Keep the
   existing side-based pre-flip at line 186 (`above != flipped → dir *= -1`) and the parity
   check in `check()` (lines 191–197) — both stay valid as long as `above` is a consistent
   side indicator (guaranteed by 4.3).
4. The `DIRECTION` enum (`config.ts:60–63`) is just a ±1 index step; its
   LEFT_2_RIGHT/RIGHT_2_LEFT names become orientation-dependent naming, but no rename is
   required.

### 4.6 Optional robustness — `app/code/railNetwork.ts` *(tiny)*

`collapseCollinear` (lines 523–536) compares `geometry.slope`, which is ±Infinity for
vertical segments. It happens to work for same-direction vertical segments
(`-Inf === -Inf` → collapsed correctly) and reversals within a stroke are impossible (45°
rule), so this is latent, not active. For robustness, replace the slope comparison with a
direction-vector cross-product test (collinear ⟺ cross ≈ 0 and same direction). Low priority.

## 5. Verified: areas that do NOT need changes

- Node ordering: `nodeIsBefore`, `#ensureOrder`, `addPath` reversal (canonical order already
  has the `y` fallback).
- `nextTrack` / `Switch.getAngleBetweenTracks` (vector-based; route selection keyed by the
  incoming track).
- `splitEdge`, `#joinThrough`/`joinCollinearEdges` (cross-product), `#rehomeKm`, `#mapKm`.
- Advanced track rendering (`AdvancedTrackCalculations`: joint curves, offsets, bounds — pure
  vector/perpendicular math), `AdvancedTrackRendering`.
- Sleeper/bumper rendering (`AdvancedSleeperRendering`: steps by `cos`/`sin`, rotates by
  `track.deg`), `TrainRenderer` (`s.angle = car.track.deg`), `RailwayCrossing`
  (`track.rad` + perpendicular street), `BasicRendering` (perpendicular-based),
  `TrackRenderingBase` (label placement via perpendicular).
- `alignSignalContainerWithTrack` (`application.ts:166–184`) — already direction-agnostic.
- Storage/undo: nodes/edges JSON, id/km-based references; undo snapshots the JSON string.
- `pixiPrimitives.ts` `editorBounds` can go negative for vertical tracks
  (`BasicRendering.renderTrack` line 234), but it is written and never read anywhere —
  harmless; optionally clean up while in the area.

## 6. Accepted behavior changes and caveats

1. **Rectangular loops are undrivable** (90° corners are dead ends per D3); only sub-90°
   loops (octagons, gentle rings) circulate. This is consistent with the existing
   "sharp = no through route" rule.
2. **Old saves with signals on diagonal tracks may load with the signal on the opposite
   side** (D4). Horizontal saves are unaffected (the perpendicular rule is exactly the y-rule
   there). No save-format migration is performed.
3. **Diagonal trains drag at ~half the previous speed per horizontal pixel** (D6); the train
   now follows the pointer's projection instead of its horizontal component.
4. **Automatic movement speed on diagonal tracks changes** (no more implicit `1/cos` scaling)
   — a fix, not a regression, but visible.
5. **Vertical tracks become drawable as separate strokes meeting horizontal ones at 90°** —
   such junctions render but are dead ends for trains/signals (D3).

## 7. Verification plan

The repo has **no automated tests** (`npm test` is a stub); verification is build + type-check
+ manual scenario testing.

1. `npm run type-check` and `npm run build` must pass.
2. **Regression fixtures:** load both bundled prebuild layouts (`1gleisig`, `2gleisig` from
   `app/prebuilds.xml`). Horizontal rendering must be pixel-identical — especially switch
   wing rails (4.2) and signal sides (4.3). `2gleisig` contains a diagonal turnout
   (track `(300,500)→(450,350)`), the key case for the switch refactor.
3. **Vertical drawing:** draw purely vertical strokes; diagonal→vertical 45° kinks; confirm
   the blueprint preview turns red for > 45° kinks and reversals.
4. **Vertical switches:** build vertical 3-way and DKW junctions; inspect with
   `DEBUG_VISUALIZE_SWITCH_PARAMS` / `DEBUG_VISUALIZE_TRACK_PARAMS`
   (`rendering/advanced/constants.ts`); confirm all four `SWITCH_TYPE` mirror cases; toggle
   DKW sides by clicking above/below.
5. **Signals:** place signals on both sides of a vertical track (and on the right/left of a
   downward track); confirm placement on the clicked side and that main/advance dependency
   chaining (`search4Signal`) follows the route correctly, including across a turnout
   approached from the diverging side.
6. **Trains:** drag a train on a vertical, a diagonal, and a horizontal track (projection
   feel); start automatic movement on each; confirm a train crossing the
   vertical→down-left-diagonal joint from §3.3 continues smoothly instead of teleporting.
7. **Loops:** build an octagonal loop (45° corners) and confirm (a) a train circulates
   continuously, (b) `search4Signal` terminates when no matching signal exists on the loop,
   (c) a rectangular loop is drawable and stalls at corners (expected per D3).
8. **Old-save compatibility:** load a pre-feature save containing a signal on a diagonal
   track; confirm it loads without error and note the (accepted) side behavior.
9. After implementation, mark «Strecken senkrecht bauen» done in `main.todo`.

## 8. Suggested implementation order

1. **4.1 + 4.2 together** (vertical junctions must become switches in the same change).
2. **4.3** (signal placement) — independent of 4.4/4.5.
3. **4.4 + 4.5 together** (the direction-of-travel model touches train and signal traversal
   with the same underlying fix).
4. **4.6** (optional).
5. Full verification pass (§7) after each step; prebuild regression check before every commit.

## 9. Open items to resolve during implementation

- **O1:** exact angle tolerance for `isValidSwitch` that preserves the current acceptance
  boundary for horizontal/diagonal layouts (test at the boundary with hand-built junctions
  and the prebuilds).
- **O2:** wing-rail input: slope-clamp option (a) vs angle-deviation option (b); if (a), the
  clamp value is a visual tuning parameter for vertical switches.
- **O3:** exact side mapping for the DKW `switch_A_Switch` click projection (verify with the
  debug renderer for horizontal and vertical spines).

## 10. Reference: key files and locations

| Area | File | Locations |
|------|------|-----------|
| Build gate | `app/code/track.ts` | `isValidTrackNodePoint` 15–36 (ban 19, xDirection 21–25, angle 27–33); `slope` 136–138 |
| Canonical order | `app/code/node.ts` | `nodeIsBefore` 50–52 |
| Network | `app/code/railNetwork.ts` | `addPath` 124–139; `nextTrack` 228–244; `refreshNode` 246–259; `#ensureOrder` 439–449; `collapseCollinear` 523–536 |
| Switches | `app/code/switch.ts` | `SWITCH_TYPE` 11–18; `getAngleBetweenTracks` 29–41; `isValidSwitch` 49–61; `switch_A_Switch` 63–72; `bind` 120–141; `calculateParameters` 161–179 |
| Switch rendering | `app/code/rendering/advanced/AdvancedSwitchCalculations.ts` | `getSwitchLocalFrame` 17–47; wing rails 231, 235 |
| Signal placement | `app/code/managers/EventManager.ts` | `getHitInfoForSignalPositioning` 394–414 (prefilter 396, `above` 409) |
| Signal alignment | `app/code/application.ts` | `alignSignalContainerWithTrack` 166–184 |
| Signal traversal | `app/code/signal.ts` | `search4Signal` 185–214; dependency propagation 133–158 |
| Train movement | `app/code/train.ts` | `#resolvePosition` 279–293; `#computeMovePlan` 301–338; `moveTrain`/`movementPossible` 340–353; `updateMovingTrains` 780–803 |
| Train drag | `app/code/interactions/TrainInteraction.ts` | `onDrag` 27–31 |
| Drag blueprint | `app/code/interactions/TrackBuildInteraction.ts` | `onDrag` 39–55 |
| Config | `app/code/config.ts` | `DIRECTION` 60–63; `GRID_SIZE` 21 |
| Docs | `documentation/track-network-model.md` | ordering invariant §2.1; prebuilds §5 |
| Todo | `main.todo` | «Strecken senkrecht bauen» (Big Features) |