"use strict";

import { Matrix, type Container, type FederatedPointerEvent } from "pixi.js";
import type { Signal } from "../signal.ts";
import { Application } from "../application.ts";
import { Point } from "../tools.ts";
import { PointerInteractionAttachment } from "./attachPointerInteraction.ts";
import { ElementInteraction } from "./ElementInteraction.ts";
import { SignalDrag } from "./signalDrag.ts";

/** Select on tap, drag-and-drop reposition on track on drag. */
export class SignalInteraction extends ElementInteraction {
   #drag: SignalDrag | null = null;

   constructor(private signal: Signal, private container: Container, start: Point) {
      super(start);
   }

   protected onTap(_local: Point, e: FederatedPointerEvent): void {
      Application.getInstance().selectObject(this.signal, e);
   }

   protected override onDragStart(): void {
      Application.getInstance().renderingManager!.canvas.style.cursor = "move";
      // The free-drag preview is upright, so undo the track rotation on the grab offset.
      const offset = this.start.sub(this.container);
      new Matrix().rotate(-this.container.rotation).apply(offset, offset);
      this.#drag = SignalDrag.fromExistingSignal(this.signal, this.container, offset);
   }

   protected override onDrag(local: Point, e: FederatedPointerEvent): void {
      this.#drag!.update(local, e.altKey, e.ctrlKey || e.metaKey);
   }

   protected override onDragEnd(_local: Point, e: FederatedPointerEvent): void {
      this.#drag!.commit(e.ctrlKey || e.metaKey);
   }

   /** Two-finger abort: the original was never touched, so just drop the ghost. */
   onCancel(): void {
      this.#drag?.cancel();
   }

   static attach(container: Container, signal: Signal): void {
      PointerInteractionAttachment.attach(container, ({ start }) => new SignalInteraction(signal, container, start));
   }
}
