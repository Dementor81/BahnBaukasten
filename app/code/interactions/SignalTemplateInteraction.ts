"use strict";

import type { FederatedPointerEvent } from "pixi.js";
import { Application } from "../application.ts";
import { Point } from "../tools.ts";
import { Signal } from "../signal.ts";
import { SignalRenderer } from "../rendering/signalRenderer.ts";
import type { PointerInteraction } from "./PointerInteraction.ts";
import { SignalDrag } from "./signalDrag.ts";

/** Drag a new signal from the template palette onto the plan. */
export class SignalTemplateInteraction implements PointerInteraction {
   readonly planLockPolicy = "block" as const;
   readonly #drag: SignalDrag;

   constructor(template: any, start: Point) {
      const rm = Application.getInstance().renderingManager!;
      const signal = new Signal(template);
      const container = SignalRenderer.createSignalContainer(rm, signal, false);
      container.x = start.x;
      container.y = start.y;
      rm.containers.overlay.addChild(container);
      this.#drag = SignalDrag.fromNewSignal(signal, container, new Point(0, 0));
   }

   onMove(local: Point, e: FederatedPointerEvent): void {
      this.#drag.update(local, e.altKey);
   }

   onUp(_local: Point, _e: FederatedPointerEvent): void {
      this.#drag.commit(false);
   }

   /** Two-finger abort: discard the not-yet-placed signal so no orphan is left behind. */
   onCancel(): void {
      this.#drag.cancel();
   }
}
