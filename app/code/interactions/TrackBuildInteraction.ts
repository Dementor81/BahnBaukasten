"use strict";

import type { FederatedPointerEvent, Graphics } from "pixi.js";
import { Application } from "../application.ts";
import { COLORS, CONFIG, CUSTOM_MOUSE_ACTION } from "../config.ts";
import { EditorCommitter } from "../editorCommitter.ts";
import { geometry, Point } from "../tools.ts";
import { Track } from "../track.ts";
import { railNetwork } from "../railNetwork.ts";
import { gleisGraphics } from "../pixiPrimitives.ts";
import { BasicRendering } from "../rendering/BasicRendering.ts";
import { PointerInteractionAttachment } from "./attachPointerInteraction.ts";
import { ElementInteraction } from "./ElementInteraction.ts";
import { RailwayCrossingPlaceInteraction } from "./RailwayCrossingPlaceInteraction.ts";
/** Tap to select/deselect; drag to preview one segment and release to build it. */
export class TrackBuildInteraction extends ElementInteraction {
   readonly #origin: Point;
   #lineShape: Graphics | null = null;

   constructor(start: Point, private track: Track | null) {
      super(start);
      this.#origin = Track.snapToGrid(start);
   }

   protected onTap(_local: Point, e: FederatedPointerEvent): void {
      const app = Application.getInstance();
      if (this.track) app.selectObject(this.track, e);
      else app.selectObject();
   }

   protected override onDragStart(): void {
      const rm = Application.getInstance().renderingManager!;
      this.#lineShape = gleisGraphics();
      rm.containers.overlay.addChild(this.#lineShape);
   }

   #endpoint(local: Point, event: FederatedPointerEvent): Point | null {
      const tolerance = event.pointerType === "touch" ? CONFIG.TOUCH_SNAP_TO_GRID : CONFIG.SNAP_TO_GRID;
      const snapped = Track.snapToGrid(local);
      if (snapped.equals(this.#origin) || geometry.distance(local, snapped) > tolerance) return null;
      return snapped;
   }

   protected override onDrag(local: Point, event: FederatedPointerEvent): void {
      const endpoint = this.#endpoint(local, event);
      const target = endpoint ?? local;
      this.#lineShape?.clear()
         .moveTo(this.#origin.x, this.#origin.y)
         .lineTo(target.x, target.y)
         .stroke({
            width: BasicRendering.STROKE,
            color: endpoint ? COLORS.DRAWING_ACTIVE : COLORS.DRAWING_INVALID,
            cap: "round",
            join: "round",
         });
   }

   protected override onDragEnd(local: Point, event: FederatedPointerEvent): void {
      const rm = Application.getInstance().renderingManager!;
      const endpoint = this.#endpoint(local, event);
      if (endpoint) {
         railNetwork.addPath([this.#origin, endpoint]);
         rm.renderer.reDrawEverything(true);
         EditorCommitter.commit();
      }
      if (this.#lineShape) rm.containers.overlay.removeChild(this.#lineShape);
      rm.update();
   }

   static attach(container: any, track: Track): void {
      PointerInteractionAttachment.attach(container, ({ start }) => new TrackBuildInteraction(start, track));
      PointerInteractionAttachment.attach(
         container,
         () => new RailwayCrossingPlaceInteraction(track),
         { mode: CUSTOM_MOUSE_ACTION.RAILWAY_CROSSING }
      );
   }
}
