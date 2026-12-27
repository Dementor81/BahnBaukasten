# Vertical tracks: implementation plan

Status: **planning complete, not implemented.** Do not start until this plan is picked up deliberately.
Created: 2026-12-26.
Companion doc: `documentation/track-network-model.md`.

## 1. Goal and background

The editor currently forbids drawing vertical tracks. An edge's `km` is measured from its
canonical `nodeA` to `nodeB`. The lexicographic endpoint order (x, then y) already gives a
vertical edge a top-to-bottom coordinate. Travel, signal facing, and joint geometry must
each account for which endpoint is shared.

Tracked in `main.todo` as «Strecken senkrecht bauen».

Scope: 100% (axis-aligned) vertical tracks — drawing, switches, signals, trains, loops —
with all existing horizontal layouts remaining behavior- and pixel-identical.

## 2. Locked decisions

| # | Topic | Decision | Consequence |
|---|-------|----------|-------------|
| D1 | Build gate | Remove the vertical ban and the `xDirection` rule. Keep the 45° limit within one stroke, including its closing seam. | Enables vertical strokes, diagonal→vertical kinks, and one-stroke octagons. |
| D2 | Loops | Support cycles. | Trains can circulate. Each signal propagation walks a bounded sequence of directed positions. |
| D3 | 90° corners | Keep the degree-two traversal rule. At unsupported junctions of degree three or four, allow unambiguous straight-through pairs. | A 90° turn remains a dead end for trains and signals. A T or orthogonal crossing can carry straight traffic. Rectangular loops are drawable and undrivable. |
| D4 | Signal `above` flag | Derive from the **perpendicular side** everywhere (not screen-y) | Backward-compatible for horizontal saves; signals on diagonal tracks in old saves may load on the opposite side (accepted) |
| D5 | Train movement | **Full direction-of-travel fix now** (not staged) | Direction-aware crossing + projection drag + signal-scan fix land with this feature |
| D6 | Drag movement | **Projection everywhere** (not hybrid by orientation) | Trains follow the pointer's projection onto the track; diagonal trains move ~half the previous speed per horizontal pixel (accepted); automatic movement is separated from the pixel-drag path |
| D7 | Switch geometry | Use outward legs and a single 45° divergence limit for all orientations. | A turnout or DKW has explicit pairs and sides. Reuse the same geometry for classification, binding, rendering, and controls. |

## 3. Current failure modes

- **Drawing.** `Track.isValidTrackNodePoint` rejects a vertical candidate and any change
  in x direction after a nonvertical segment. Its 45° turn check already works in two
  dimensions. `TrackBuildInteraction.onDrag` truncates to any revisited anchor, including
  the first. Revisiting the first anchor therefore erases the stroke today.
- **Travel.** `Train.#resolvePosition` assumes exit from `nodeB` means entry at the next
  `nodeA`. A train moving down `(0,0) → (0,100)` and continuing toward `(-100,200)` enters
  the diagonal at its `nodeB`. Its overshoot belongs near the common node. The same issue
  already occurs between two diagonals, for example `(0,0) → (100,100)` followed by
  `(100,100) → (50,200)`. Correcting a single crossing leaves two more assumptions:
  automatic movement reapplies the same canonical km sign on the next tick, and the
  planner adds each coupling offset in the positive km direction.
- **Signal propagation.** `search4Signal` uses one km sign for the entire route and has
  no cycle guard. `setSignalAspect` also restarts the search after each transparent
  candidate, so repeated successful searches can loop indefinitely.
- **Advanced track rendering.** `AdvancedTrackCalculations.calculateTrackPoints` owns a
  curve only at `nodeB` and targets the next track's `nodeA`. A B–B joint can draw two
  curves toward the wrong ends. An A–A joint has no curve owner.
- **Switches.** `Switch.isValidSwitch`, `bind`, and the wing-rail formula use world-space
  slopes. Vertical slopes are infinite. The two remaining DKW legs have the same angle,
  so angle sorting cannot assign their roles. Advanced DKW rendering fixes the diagonal
  to one side of the spine. The controls choose a side by screen x.
- **Placement.** `getHitInfoForSignalPositioning` filters by the track's x range, so a
  nearby pointer misses a vertical track unless x matches exactly. `TrainPlaceInteraction`
  can combine a track found by Pixi with km derived from a different track.

## 4. Work items

### 4.1 Drawing and loop closure

1. Remove the vertical and `xDirection` checks in `Track.isValidTrackNodePoint`. Keep the
   45° check and the early return for a duplicate of the last point. Include exact 45°
   turns in both directions around the angle wrap.
2. In `TrackBuildInteraction.onDrag`, handle a snapped return to the first anchor before
   generic truncation. An eligible closure needs at least three distinct anchors and a
   turn of at most 45° both into the closing segment and from that segment into the first.
   Append the first anchor once and hold the closed preview until pointer-up. Show an
   invalid preview and preserve the existing anchors when an attempted closure fails.
   Treat a return to the first anchor of a two-anchor stroke and a revisit to any other
   previous anchor as ordinary backtracking.
3. Commit the closed stroke through `RailNetwork.addPath` with the repeated first point
   as the final point. The network reuses that node. Separate strokes still meet under
   the existing shared-node and grid-intersection rules. The 45° closure rule applies
   only within a single stroke.
4. Keep collinear collapse local to the stroke. If it is touched, use a zero cross
   product and a positive dot product to identify consecutive segments in the same
   direction. This works for vertical segments in both drawing directions.

### 4.2 Switch geometry, routing, and controls

1. **Classify and bind together.** Derive each leg's outward vector from the junction
   to its far endpoint. A straight pair consists of collinear legs pointing in opposite
   directions. A turnout has one straight pair and one diverging leg. A DKW has two
   distinct straight pairs. Accept a nonzero divergence of at most 45° between the
   branch and its same-side spine leg. Apply that limit in the junction's frame. For
   example, the old slope rule accepts slopes `0` and `0.5` and rejects `1` and `3`.
   Both pairs have a spread of about 26.565°, so one angle limit cannot reproduce the
   old slope boundary.
2. **Assign legs deterministically.** For a turnout, `track1` is the common leg,
   `track2` the straight continuation, and `track3` the branch on `track2`'s side.
   For a DKW, choose the straight pair with the larger canonical angle as the spine.
   With that spine's canonical unit as the positive axis, put the positive and negative
   spine legs in `track1` and `track2`. Put the remaining negative and positive legs
   in `track3` and `track4`. Use the sign of each outward leg's projection for the
   side. Preserve route selection by track ID and derive the visible controls from
   those routes.
3. **Use the shared frame in the renderer.** Derive mirror signs from the longitudinal
   and transverse components of the outward branch in that frame. For a turnout, the
   template puts its branch at positive x and negative y. For a DKW, its positive
   diverging leg (`track4`) determines the transverse mirror. Feed the wing-rail formula
   the magnitude of the branch's transverse component divided by its longitudinal
   component in that frame. The accepted angle range bounds that value between 0 and 1.
   Check the frog, wing rails, sleepers, and track joins in both DKW mirrors.
4. **Toggle the side the user clicked.** Pass the viewport-local point from
   `SwitchInteraction.onUp`. The sign of its projection from the junction onto the DKW
   spine selects the leg group. The negative side toggles `track2`/`track3` and the
   positive side toggles `track1`/`track4`. A click at zero projection has no side.
   Turnout toggling keeps its existing behavior.
5. **Handle non-switch junctions explicitly.** For degree three or four without a valid
   turnout or DKW, let `nextTrack` return the unique opposite collinear leg for the
   incoming track. If there is no unique straight continuation, stop. A perpendicular
   T or crossing has no DKW controls. Render each straight pair up to the shared node
   and keep the side leg of a T a dead end. Degree-two joints retain the existing
   strict < 90° turn rule.

### 4.3 Signal and train placement

1. In `EventManager.getHitInfoForSignalPositioning`, project onto each candidate
   segment, clamp to its endpoints, and choose the nearest point within
   `COMPUTED.GRID_SIZE_2`. Break an exact distance tie by track ID. A bounding-box
   prefilter is optional and must include the same distance margin in both axes.
   Derive km from the clamped projection to keep it in `[0, track.length]` and avoid
   exact point-on-line checks for floating-point projections.
2. Set `above` when the dot product of pointer-minus-projection with
   `geometry.perpendicular(track.unit)` is negative. At zero, use `above = false`.
   On a horizontal track this is the current screen-y rule. On a downward vertical
   track the right side is `above = true`. Keep `flipped` and the existing alignment
   and persistence behavior.
3. In `TrainPlaceInteraction.onUp`, project the drop point onto the same track returned
   by the Pixi hit test. The segment projection can be shared with signal placement.
   Keep the existing train-fit constraint and reject a segment that is too short
   without leaving partially created cars.

### 4.4 Direction-aware movement for the whole train

1. **Share the endpoint transition with signal traversal.** Given a track and a local
   km sign, choose its exit node, ask `railNetwork.nextTrack` for the continuation,
   and derive the entry end and new sign from the shared node. Entry at `nodeA` gives
   `+1` and entry at `nodeB` gives `-1`. Carry overshoot to `overshoot` or
   `next.length − overshoot` respectively. Repeat for a move spanning several edges.
   An exact endpoint landing is valid. The next positive distance in the current
   direction crosses the joint. Keep the 64-transition bound for a single move.
2. **Track the direction and occupied route of the consist.** Orient the route from the
   first car toward the last, as the current positive km order does on a newly placed
   train. Store the local sign with each edge occurrence in the occupied span. A route
   may use an edge more than once. Following the route through a switch already under
   the train uses the occupied leg sequence. Extend the route at the leading end of
   the move using the switch's current selection. Trim route history as the train
   clears it.
3. **Plan one translation for every car.** Preserve car order and the coupling
   distances (half the two car lengths plus `CAR_SPACING`). Compute all track/km
   positions and the updated route before committing anything. A dead end, invalid
   route, or exhausted step budget leaves all cars and the route where they were.
   `movementPossible` should use the same nonmutating planner.
4. **Use the grabbed car for projection.** In `TrainInteraction.onDrag`, project the
   change in viewport-local pointer position onto that car's oriented track tangent.
   Feed the resulting signed layout distance to the consist planner. Use the previous
   viewport-local point from the same gesture so zoom conversion happens once and
   the path works for mouse and touch.
5. **Drive in layout distance.** Each automatic tick advances or reverses by
   `MOVEMENT_SPEED` along the oriented route. Forward and backward select the sign
   along that route. The choice carries across same-end joints and survives stopping
   and restarting within the session. A same-end crossing changes the next edge's
   local km sign while preserving the train's travel direction.
6. **Initialize and rebuild route state.** On a single placed edge, initialize from
   existing car order and positions, with positive canonical km as the default. On
   load, undo, or a track edit that invalidates a cached route, join consecutive car
   positions in coupling order. For neighbors on different edges, constrain route
   recovery to the gap between the cars and use their positions to identify the
   occupied leg at each intervening junction. If the route is ambiguous or invalid,
   leave the train parked and report that movement cannot continue. Coupling and
   uncoupling update the affected spans, with spacing normalized on the next
   successful move. Keep direction and route state in memory.

### 4.5 Signal traversal and propagation

1. **Keep one cursor per propagation.** Start just after the source signal in the
   requested direction. Compute `facingSign = above !== flipped ? -1 : +1`. Use
   `scanSign = facingSign` for downstream and its inverse for upstream. Keep the
   upstream/downstream request fixed throughout the pass.
2. **Use the current edge's scan sign everywhere.** The sign determines the signal
   index step and the exit node. After an endpoint transition (§4.4), start at the
   first or last signal as appropriate for the new entry end. A candidate qualifies
   if its facing sign equals the local scan sign for downstream, or its inverse for
   upstream. Apply the existing feature and dependency checks and exclude the source
   signal by identity.
3. **Guard the cursor across successful matches.** Track visited
   `(track, scanSign, next index)` positions, including exhausted positions on edges
   with no signals. Stop on a repeated cursor or a dead end. This allows a scan to
   return to the starting edge and inspect the segment skipped by its initial
   mid-edge start. It also distinguishes opposite-direction visits to an edge.
4. **Resume the same scan after transparent candidates.** Update both dependency loops
   in `setSignalAspect` to consume that cursor until a handler stops propagation or
   the scan ends. Keep the original source or recipient for dependency evaluation.
   A main/master pass and an advance/slave pass each get their own cursor.

### 4.6 Advanced track joints

1. Compute the meeting endpoint and tangent at each end of a degree-two joint from the
   shared node. Measure the turn using the incoming and outgoing tangents. Use each
   track's actual connected end when calculating its curve trim, and keep enough
   straight length between trims on short edges.
2. Give each curve a single owner. Keep the `nodeB` track as owner for a B–A joint.
   For A–A and B–B joints, choose by track ID. Support curves at both ends of a track,
   including a track that owns a curve at both ends. Align both rails and the sleeper
   outline with the actual tangents at the trim points.
3. Consume the same curve geometry for rails, sleepers, the hit polygon, and label
   placement. A straight-through pair at an unsupported junction meets at the node
   with zero curve trim. A dead end has no joint curve.

## 5. Existing mechanisms to reuse

- Keep `nodeIsBefore` and the canonical km convention. `addPath` creates edges in canonical
  order individually. Its overall stroke reversal can stay. Closed paths have matching
  first and last points.
- Use the existing node, edge, and km model for splitting, joining, endpoint edits,
  persistence, and undo. Exercise those operations with the new route and rendering
  logic. When an edit reverses an edge, remap km references and restore the signal
  array's ascending km order before a dependency scan.
- Keep the existing selection, track labels, bumpers, and road-crossing primitives.
  Verify both renderers, including the actual advanced hit outline and its selection
  behavior.
- Keep `alignSignalContainerWithTrack` and the signal renderers. They already use the
  track's perpendicular and rotation. Train car bodies can continue to render using
  the track's angle.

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
5. **Vertical tracks become drawable as separate strokes meeting horizontal ones at 90°.**
   A degree-two corner is a dead end. At a T or crossing, a perpendicular turn is
   blocked and the straight-through pairs remain usable under D3.

## 7. Verification plan

Run `npm run type-check` and `npm run build`. The repo's `npm test` is a stub. Use the
scenarios below as reproducible checks. Capture the bundled layout baselines at the
same viewport and zoom in both renderers before implementation. Use
`DEBUG_VISUALIZE_SWITCH_PARAMS` and `DEBUG_VISUALIZE_TRACK_PARAMS` for geometry checks.

| Area | Setup and expected result |
|------|---------------------------|
| Bundled layouts | Load `1gleisig` and `2gleisig` from `app/prebuilds.xml`. Compare horizontal rendering to the baselines. Check the existing DKW in `1gleisig` and the turnout with `(300,500) → (450,350)` in `2gleisig`. Toggle routes and verify track IDs, arrows, wing rails, signal placement, and train movement. |
| Vertical strokes | Draw vertical lines in both directions. Check canonical top-to-bottom order, collinear joining, selection, endpoint editing, and deletion. Draw diagonal→vertical and vertical→diagonal 45° turns in both directions. A sharper turn shows the invalid preview. Revisiting an interior anchor backtracks. |
| Closed strokes | In one stroke, draw `(0,0) → (300,0) → (500,200) → (500,500) → (300,700) → (0,700) → (-200,500) → (-200,200) → (0,0)`. The preview closes and commits as eight edges and eight degree-two nodes on an empty layout. Try a return whose closing seam exceeds 45° and verify the anchors remain. Assemble the same octagon with separate strokes. A four-stroke rectangle draws successfully and travel stops at its corners. |
| Same-end joints | For B–B, join vertical `(0,0) → (0,300)` to `(-300,600) → (0,300)`. For A–A, join the same vertical to `(0,0) → (300,-300)`. Check a single smooth join in the advanced renderer, continuous sleeper alignment, and a usable hit outline in both directions. Also check a B–A joint and a short edge with a joint at each end. |
| Switches | Use junction `(0,0)` and spine ends `(0,-300)` and `(0,300)`. Add each of `(±300,±300)` as a single turnout branch, then use opposite diagonal ends for each DKW mirror. Build each DKW again in reverse leg order. Confirm identical leg roles, finite and correctly mirrored render geometry, and the expected toggle above and below. Verify each selected track pair in both directions. Start from a fresh spine and add a perpendicular horizontal leg, then its opposite, to form a T and crossing. Straight routes pass, perpendicular turns stop, and neither offers DKW controls. |
| Placement | Add, move, copy, and flip signals on both sides of a vertical and a diagonal. Test near an endpoint and between two eligible tracks, including an exact tie. Confirm the preview and committed edge, km, side, and facing agree. Drop a train near a junction where multiple tracks are eligible, and verify km belongs to the selected edge. A short-edge drop leaves no partial train. |
| Train direction | On each same-end joint, test drag and automatic movement in both directions. Compare positions on the crossing tick and subsequent ticks, including a tick that lands exactly on the node. Pause, resume, and reverse after crossing. Drag a wagon while it and the locomotive sit on different edges. Check mouse and touch at two zoom levels. |
| Consist routing | Move a multi-car train through a selected turnout and approach it from a diverging leg. Toggle the turnout while cars span it, then advance and reverse. The occupied route stays intact until clear, and car order and spacing are preserved. At a dead end, a rejected step moves no car. Run at least two complete laps of the octagon in each direction without a direction reversal or spacing change. |
| Signal routing | Put matching and oppositely facing signals across both same-end joints. For both upstream and downstream, verify the expected recipient, including from the diverging side of a turnout. On the octagon, test a source with no matching recipient, several transparent recipients, and a matching recipient on the portion of the starting edge skipped initially. A pass terminates, visits eligible recipients in order, and never invokes the source as its own partner. |
| Persistence and edits | Save and reload a vertical layout with a switched DKW, signals, a crossing, and a consist spanning a joint. Check positions, controls, and subsequent train/signal behavior. Split, rejoin, and shift a shared endpoint, then undo and check track IDs, km references, signal order, render geometry, and route recovery. Load a pre-feature save containing a signal on a diagonal track, confirm it loads without error, and note the accepted side behavior. |

After the checks pass, mark «Strecken senkrecht bauen» done in `main.todo`.

## 8. Implementation order

1. Capture the bundled-layout baselines. Establish endpoint-aware route transitions and
   junction classification while preserving the current drawing gate.
2. Update signal propagation and consist planning against those transitions. Verify
   termination and direction changes on prepared loop and joint fixtures.
3. Update switch controls, switch and joint rendering, and signal/train placement.
   Verify the new geometry using prepared fixtures and the existing endpoint-move path.
4. Enable vertical strokes and loop closure together once movement, signal traversal,
   and both renderers pass the focused checks.
5. Run the full verification matrix and update `main.todo`.

## 9. Reference files

| Area | Files |
|------|-------|
| Drawing and endpoints | `app/code/track.ts`, `app/code/interactions/TrackBuildInteraction.ts`, `app/code/interactions/TrackEndpointInteraction.ts` |
| Graph and routing | `app/code/node.ts`, `app/code/railNetwork.ts`, `app/code/switch.ts` |
| Placement and controls | `app/code/managers/EventManager.ts`, `app/code/interactions/TrainPlaceInteraction.ts`, `app/code/interactions/SwitchInteraction.ts` |
| Signal placement and propagation | `app/code/application.ts`, `app/code/signal.ts`, `app/code/signalDependency.ts` |
| Train movement and persistence | `app/code/train.ts`, `app/code/interactions/TrainInteraction.ts`, `app/code/storage.ts` |
| Advanced geometry and rendering | `app/code/rendering/advanced/AdvancedTrackCalculations.ts`, `app/code/rendering/advanced/AdvancedTrackRendering.ts`, `app/code/rendering/advanced/AdvancedSleeperRendering.ts`, `app/code/rendering/advanced/AdvancedSwitchCalculations.ts`, `app/code/rendering/advanced/AdvancedSwitchRendering.ts` |
| Verification fixtures | `app/prebuilds.xml`, `documentation/track-network-model.md` |
