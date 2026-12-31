"use strict";

import type { FederatedPointerEvent } from "pixi.js";
import { Application } from "../application.ts";
import { EditorCommitter } from "../editorCommitter.ts";
import { Point } from "../tools.ts";
import { ui } from "../ui.ts";
import { Train } from "../train.ts";
import { PointerInteractionAttachment } from "./attachPointerInteraction.ts";
import { ElementInteraction } from "./ElementInteraction.ts";

/** Select on tap, drag to move along track on drag. */
export class TrainInteraction extends ElementInteraction {
   override readonly planLockPolicy = "allow" as const;

   constructor(private train: Train, start: Point) {
      super(start);
   }

   #reportedInvalidRoute = false;
   #lastPointer: Point | null = null;

   protected onTap(_local: Point, e: FederatedPointerEvent): void {
      Application.getInstance().selectObject(this.train, e);
   }

   protected override onDragStart(): void {
      Application.getInstance().renderingManager!.canvas.style.cursor = "move";
      this.#lastPointer = Point.fromPoint(this.start);
   }

   protected override onDrag(local: Point, _e: FederatedPointerEvent): void {
      const rm = Application.getInstance().renderingManager!;
      if (this.#lastPointer && this.train.track) {
         const delta = { x: local.x - this.#lastPointer.x, y: local.y - this.#lastPointer.y };
         Train.moveTrain(this.train, delta.x, delta.y, () => {
            if (this.#reportedInvalidRoute) return;
            this.#reportedInvalidRoute = true;
            ui.showInfoToast("Zug kann nicht bewegt werden. Der Gleisverlauf zwischen den Wagen ist unklar.");
         });
      }
      this.#lastPointer = Point.fromPoint(local);
      rm.renderer.renderAllTrains();
   }

   protected override onDragEnd(): void {
      EditorCommitter.commit();
   }

   static attach(container: any, train: Train): void {
      PointerInteractionAttachment.attach(container, ({ start }) => new TrainInteraction(train, start));
   }
}
