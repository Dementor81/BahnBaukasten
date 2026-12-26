"use strict";

import type { Container, Graphics } from "pixi.js";
import { Application } from "../application.ts";
import { COLORS } from "../config.ts";
import { EditorCommitter } from "../editorCommitter.ts";
import { Signal } from "../signal.ts";
import { Point } from "../tools.ts";
import { gleisGraphics } from "../pixiPrimitives.ts";
import { createSignalGhost, findChildByLabel } from "../pixiUtils.ts";
import type { Track } from "../track.ts";

/** A track position the dragged signal can snap to. */
type SignalDropTarget = {
   track: Track;
   point: Point;
   km: number;
   above: boolean;
   flipped: boolean;
};

/**
 * A single signal drag operation shared by the move, copy and template flows.
 * During the drag the real signal is never touched: a logic-free ghost clone
 * follows the pointer, and the domain is only updated once, on commit.
 */
export class SignalDrag {
   #hitTrack: SignalDropTarget | null = null;
   #copyMode: boolean | null = null;

   private constructor(
      readonly ghost: Container,
      readonly source: Signal,
      readonly isNew: boolean,
      readonly offset: Point,
      readonly original: Container | null
   ) {}

   /** Existing signal: the original stays put; a ghost clone follows the pointer. */
   static fromExistingSignal(signal: Signal, sourceContainer: Container, offset: Point): SignalDrag {
      const rm = Application.getInstance().renderingManager!;
      const ghost = createSignalGhost(sourceContainer);
      // Bind to the source so alignSignalContainerWithTrack reads the template padding,
      // exactly like the real container. The overlay is never scanned for domain objects.
      rm.bindGameObjToDisplayObj(ghost, signal);
      rm.containers.overlay.addChild(ghost);
      return new SignalDrag(ghost, signal, false, offset, sourceContainer);
   }

   /** Template drag: the container itself is the visual proxy (nothing to leave behind). */
   static fromNewSignal(signal: Signal, container: Container, offset: Point): SignalDrag {
      return new SignalDrag(container, signal, true, offset, null);
   }

   update(local: Point, altKey: boolean, copy = false): void {
      const app = Application.getInstance();
      const hit = app.eventManager!.getHitInfoForSignalPositioning(local);

      if (hit) {
         hit.flipped = altKey;
         this.#hitTrack = hit;
         app.alignSignalContainerWithTrack(this.ghost, hit);
      } else {
         this.#hitTrack = null;
         this.ghost.angle = 0;
         this.ghost.x = local.x - this.offset.x;
         this.ghost.y = local.y - this.offset.y;
      }
      this.#drawPositionLine();
      this.#applyDragVisuals(copy);
   }

   /**
    * While moving, hide the original so the ghost reads as the signal being carried;
    * a copy keeps it visible. This is pure display state (the domain is untouched) and
    * reacts to Ctrl/Cmd being toggled mid-drag. The selection is refreshed so its box
    * does not float around the hidden original.
    */
   #applyDragVisuals(copy: boolean): void {
      if (!this.original || copy === this.#copyMode) return;
      this.#copyMode = copy;
      this.original.visible = copy;
      Application.getInstance().renderingManager!.renderer.updateSelection();
   }

   /** Apply the move or copy once, then clean up. An off-track drop cancels the whole operation. */
   commit(copy: boolean): void {
      if (!this.#hitTrack) {
         this.cancel();
         return;
      }

      const rm = Application.getInstance().renderingManager!;
      this.#clearPositionLine();
      const target = this.#hitTrack;

      if (copy) {
         const duplicate = Signal.duplicate(this.source);
         duplicate.touchRenderOrder();
         target.track.AddSignal(duplicate, target.km, target.above, target.flipped);
      } else {
         this.source._positioning.track?.removeSignal(this.source);
         this.source.touchRenderOrder();
         target.track.AddSignal(this.source, target.km, target.above, target.flipped);
      }

      rm.renderer.renderAllSignals();
      rm.renderer.updateSelection();
      EditorCommitter.commit();
      this.#destroy();
      rm.update();
   }

   /** Abort the drag: discard a template orphan if present, otherwise leave the domain untouched. */
   cancel(): void {
      const rm = Application.getInstance().renderingManager!;
      this.#clearPositionLine();
      if (this.isNew) Signal.removeSignal(this.source);
      if (this.original) {
         this.original.visible = true;
         rm.renderer.updateSelection();
      }
      this.#destroy();
      rm.update();
   }

   #drawPositionLine(): void {
      const overlay = Application.getInstance().renderingManager!.containers.overlay;
      const existing = findChildByLabel(overlay, "SignalPositionLine") as Graphics | null;
      if (existing) overlay.removeChild(existing);

      if (!this.#hitTrack) return;

      const point = this.#hitTrack.point;
      const shape = gleisGraphics("SignalPositionLine");
      shape
         .moveTo(this.ghost.x, this.ghost.y)
         .lineTo(point.x, point.y)
         .stroke({ width: 1, color: COLORS.SIGNAL_POSITION_LINE, cap: "round", join: "round" });
      overlay.addChild(shape);
   }

   #clearPositionLine(): void {
      const overlay = Application.getInstance().renderingManager!.containers.overlay;
      const shape = findChildByLabel(overlay, "SignalPositionLine") as Graphics | null;
      if (shape) overlay.removeChild(shape);
   }

   #destroy(): void {
      // Never destroy the shared atlas textures or text styles the ghost borrowed.
      this.ghost.destroy({ children: true, texture: false, textureSource: false });
   }
}