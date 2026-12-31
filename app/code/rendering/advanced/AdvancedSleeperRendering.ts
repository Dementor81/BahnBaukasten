"use strict";

import { geometry, Point } from "../../tools.ts";
import { Graphics, GraphicsContext, Rectangle, Sprite } from "pixi.js";
import { imageSize, textureRegion } from "../../pixiPrimitives.ts";
import { createLayerContainer } from "../../pixiUtils.ts";
import { RailwayCrossing } from "../../railway_crossing.ts";
import { SCHWELLEN_VARIANTEN, TRACK_SCALE } from "./constants.ts";
import type { AdvancedRendering } from "./AdvancedRendering.ts";

export class AdvancedSleeperRendering {
   #simplifiedSleeperShapes = new Map<number, GraphicsContext>();

   constructor(readonly renderer: AdvancedRendering) {}

   drawTrackSleepers(centerLine: any, container: any) {
      if (centerLine.startCurve) {
         this.drawSleepersAlongCurve(
            centerLine.startCurve.start,
            centerLine.startCurve.end,
            centerLine.startCurve.controlPoint,
            container
         );
      }
      this.drawSleepersAlongStraight(centerLine, container);

      if (centerLine.endCurve) {
         this.drawSleepersAlongCurve(
            centerLine.endCurve.start,
            centerLine.endCurve.end,
            centerLine.endCurve.controlPoint,
            container
         );
      }
   }

   drawSleepersAlongCurve(
      startPoint: any,
      endPoint: any,
      controlPoint: any,
      container: any,
      skipFirst = false,
      skipLast = false
   ) {
      const r = this.renderer;
      const curveSamples = 64;
      const samples = [{ t: 0, point: startPoint, distance: 0 }];
      let totalLength = 0;
      let previousPoint = startPoint;
      for (let sample = 1; sample <= curveSamples; sample++) {
         const t = sample / curveSamples;
         const point = geometry.getPointOnCurve(t, startPoint, controlPoint, endPoint);
         totalLength += geometry.distance(previousPoint, point);
         samples.push({ t, point, distance: totalLength });
         previousPoint = point;
      }

      const steps = Math.floor(totalLength / r.sleeperIntervall);
      if (steps <= 0) return;
      const adjustedInterval = totalLength / steps;

      for (let i = 0; i < steps; i++) {
         if ((skipFirst && i === 0) || (skipLast && i === steps - 1)) {
            continue;
         }

         const targetDistance = (i + 0.5) * adjustedInterval;
         let sampleIndex = 1;
         while (sampleIndex < samples.length - 1 && samples[sampleIndex].distance < targetDistance) {
            sampleIndex++;
         }
         const before = samples[sampleIndex - 1];
         const after = samples[sampleIndex];
         const segmentLength = after.distance - before.distance;
         const segmentProgress = segmentLength === 0 ? 0 : (targetDistance - before.distance) / segmentLength;
         const t = before.t + (after.t - before.t) * segmentProgress;
         const point = geometry.getPointOnCurve(t, startPoint, controlPoint, endPoint);
         const angle = geometry.getDegreeOfTangentOnCurve(t, startPoint, controlPoint, endPoint);

         this.drawSleeper(i, point.x, point.y, angle, container);
      }
   }

   drawSleepersAlongStraight(centerLine: any, container: any) {
      const { track, start: startPoint, straightEnd, sleeperStartInset, sleeperEndInset } = centerLine;
      const r = this.renderer;
      const l = geometry.distance(startPoint, straightEnd) - sleeperStartInset - sleeperEndInset;
      const amount = Math.floor(l / r.sleeperIntervall);
      if (amount <= 0) return;

      const adjustedInterval = l / amount;
      const crossingRanges = RailwayCrossing.rangesForTrack(track);

      const step_x = track.cos * adjustedInterval;
      const step_y = track.sin * adjustedInterval;

      const startOffset = sleeperStartInset + (sleeperStartInset || sleeperEndInset ? adjustedInterval : r.sleeperIntervall) / 2;
      let x = startPoint.x + track.cos * startOffset;
      let y = startPoint.y + track.sin * startOffset;

      for (let i = 0; i < amount; i++) {
         const km = track.unit.dot({ x: x - track.start.x, y: y - track.start.y });
         if (!crossingRanges.some((range) => km >= range.startKm && km <= range.endKm)) {
            this.drawSleeper(i, x, y, track.deg, container);
         }
         y += step_y;
         x += step_x;
      }
   }

   /** One geometry per sleeper length, shared by every simplified sleeper Graphics of that length. */
   #simplifiedSleeperShape(length: number): GraphicsContext {
      let shape = this.#simplifiedSleeperShapes.get(length);
      if (!shape) {
         shape = new GraphicsContext()
            .rect(0, Math.min(0, length), this.renderer.schwellenBreite, Math.abs(length))
            .fill("#99735b")
            .stroke({ width: 0.2, color: "black", cap: "round", join: "round" });
         this.#simplifiedSleeperShapes.set(length, shape);
      }
      return shape;
   }

   drawSleeper(i: number, x: number, y: number, angle: number, container: any, length = this.renderer.schwellenHöhe) {
      const r = this.renderer;
      if (r.app.renderingManager!.viewport.scale.x < r.LOD) {
         const sleeper = new Graphics(this.#simplifiedSleeperShape(length));
         sleeper.x = x;
         sleeper.y = y;
         sleeper.angle = angle;
         sleeper.pivot.set(r.schwellenBreite / 2, length / 2);

         container.addChild(sleeper);
      } else {
         i = i % SCHWELLEN_VARIANTEN;
         const scaleY = length / r.schwellenHöhe;
         const ry = r.schwellenImg.height / 2;

         if (!r._bitmapCache[i]) {
            const sourceRect = new Rectangle(
               (i * r.schwellenImg.width) / SCHWELLEN_VARIANTEN,
               0,
               r.sleepersImgWidth,
               r.schwellenImg.height
            );

            const bitmap = new Sprite(textureRegion(r.schwellenImg, sourceRect));
            bitmap.eventMode = "static";
            r._bitmapCache[i] = bitmap;
         }

         const sleeperBitmap = new Sprite(r._bitmapCache[i].texture);

         sleeperBitmap.x = x;
         sleeperBitmap.y = y;
         sleeperBitmap.pivot.set(r.sleepersImgWidth / 2, ry);
         sleeperBitmap.scale.set(TRACK_SCALE, TRACK_SCALE * scaleY);
         sleeperBitmap.angle = angle;

         container.addChild(sleeperBitmap);
      }
   }

   drawBumper(track: any, track_container: any) {
      const r = this.renderer;
      if (track.connectionAt(track.nodeB) == null) {
         const bumperEnd = new Sprite(r.bumperImg);
         bumperEnd.eventMode = "static";
         bumperEnd.x = track.end.x;
         bumperEnd.y = track.end.y;
         bumperEnd.scale.set(-TRACK_SCALE, TRACK_SCALE);
         bumperEnd.angle = track.deg;
         bumperEnd.pivot.set(imageSize(r.bumperImg).width, imageSize(r.bumperImg).height / 2);
         track_container.addChild(bumperEnd);
      }

      if (track.connectionAt(track.nodeA) == null) {
         const bumperStart = new Sprite(r.bumperImg);
         bumperStart.eventMode = "static";
         bumperStart.x = track.start.x;
         bumperStart.y = track.start.y;
         bumperStart.scale.set(TRACK_SCALE);
         bumperStart.angle = track.deg;
         bumperStart.pivot.set(imageSize(r.bumperImg).width, imageSize(r.bumperImg).height / 2);
         track_container.addChild(bumperStart);
      }
   }

   drawSleepersOnSwitch(sw: any, switchRenderingValues: any, container?: any) {
      const r = this.renderer;
      if (container == null) {
         container = createLayerContainer("switch_sleepers");
         r.app.renderingManager!.bindGameObjToDisplayObj(container, sw);
         container.interactiveChildren = false;
         r._rendering.sleepers_container.addChild(container);
      } else {
         container.removeChildren();
      }

      const deg = sw.track1.deg;
      const sleepers = r.switchCalculations.getSleepersRenderingValues(switchRenderingValues);
      const worldSleepers = r.switchCalculations.transformSwitchParameterToWorld(
         sleepers,
         switchRenderingValues.localFrame
      );

      worldSleepers.forEach((sleeper: { position: Point, length: number }, index: number) => {
         this.drawSleeper(index, sleeper.position.x, sleeper.position.y, deg, container, sleeper.length);
      });
   }
}
