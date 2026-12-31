"use strict";

// ES6 Module imports
import { ArrayUtils } from './utils.ts';
import { findFieldNameForObject } from './tools.ts';
import { DIRECTION } from './config.ts';
import { Application } from './application.ts';
import { SignalRenderer } from './rendering/signalRenderer.ts';
import type { SignalTemplate } from './signalTemplate.ts';
import { SignalConditionEvaluator } from './signalConditionEvaluator.ts';
import type { AspectAnimationKind, SequenceState } from './signalDefinition.ts';
import { railNetwork } from './railNetwork.ts';
import { TrackTraveller, type TrackCursor } from './TrackTraveller.ts';


/**
 * Represents any signal. It mainly manages the signal aspect and the signal positioning.
 * @class Signal
 * @param template {any} - The template of the signal
 */
export class Signal {
   static allSignals = new Set<any>();

   static removeSignal(s: any) {
      s._positioning.track?.removeSignal(s);
      Signal.allSignals.delete(s);
   }

   static signalsForRendering(): Signal[] {
      return [...Signal.allSignals].sort((a, b) => a._renderOrder - b._renderOrder);
   }

   /** Assign compact 0..n-1 indices preserving current relative order (load migration). */
   static migrateRenderOrder(): void {
      const ordered = Signal.signalsForRendering();
      ordered.forEach((s, i) => {
         s._renderOrder = i;
      });
   }

   _template: SignalTemplate | null = null;
   _signalStellung: any = {};
   _positioning: any = {
      track: null,
      km: 0,
      above: false,
      flipped: false,
   };
   _renderOrder: number = 0;
   _changed: boolean = false;
   _dontCache: boolean = false;
   _aspectAnimations = new Set<AspectAnimationKind>();
   _sequenceState?: SequenceState;

   

   constructor(template: SignalTemplate) {
      this._template = template;
      this._positioning = {
         track: null,
         km: 0,
         above: false,
         flipped: false
      };
      Signal.allSignals.add(this);
      if (template.initialSignalStellung) template.initialSignalStellung.forEach((i: any) => this.setSignalAspect(i, true, false));
   }

   static duplicate(source: Signal): Signal {
      const copy = new Signal(source._template!);
      copy._signalStellung = structuredClone(source._signalStellung);
      // Constructor applied the template's initial aspects and queued their animations.
      copy._aspectAnimations.clear();
      return copy;
   }

   get title() {
      let title = "";
      if (this.check("HPsig"))
         switch (this.get("verw")) {
            case "zsig":
               title += "Zsig";
               break;
               case "esig":
               title += "Esig";
               break;
            case "asig":
               title += "Asig";
               break;
            case "bksig":
               title += "Bk";
               break;
            case "sbk":
               title += "Sbk";
               break;

            default:
               break;
         }

      const bez = this.get("bez");
      if (bez) title += (" " + bez).replace("-", " ");

      return title;
   }

   /**
    * Sets the signal aspect. Supports two ways of seeting the aspect, you could either set the aspect by a 
    * command like "hp=1" or you could set the aspect by a command "currentSpeed" and the override Value 20.
    * @param command {any} - The command to set the signal aspect
    * @param overideValue {any} - The value to override the signal aspect
    * @param chain {boolean} - Whether to chain the signal aspect
    */
   setSignalAspect(command: any, overideValue: any = true, chain: boolean = true) {
      let setting: string, value: unknown;
      const assignment = SignalConditionEvaluator.parseAssignment(command);
      if (assignment) {
         [setting, value] = assignment;
         if (overideValue === false) value = null;
      } else {
         setting = command;
         value = overideValue === false ? null : overideValue;
      }

      if (this.get(setting) != value) {
         if (value == null) this._signalStellung[setting] = null;
         else this._signalStellung[setting] = value;

         this._changed = true;
         for (const kind of this._template!.getAnimationKindsForAspect(setting)) this._aspectAnimations.add(kind);
         
      }

      if (this._positioning.track && this._changed && chain) {
         // A combined signal can both inform upstream signals and query downstream ones.
         if (this.check("HPsig||master")) {
            for (const previous of this.#connectedSignals("upstream")) {
               const template = previous._template!;
               if (template.hasDependencyHandler() && template.checkSignalDependency(previous, this)) break;
            }
         }

         if (this.check("VRsig||slave") && this._template!.hasDependencyHandler()) {
            for (const next of this.#connectedSignals("downstream")) {
               if (this._template!.checkSignalDependency(this, next)) break;
            }
         }
      }

      if (this._changed)
         this._template!.rules.forEach(
            function (this: any, rule: any) {
               let trigger = rule[0];
               let signal_aspect = rule[1];
               if (!this.check(signal_aspect) && this.check(trigger)) this.setSignalAspect(signal_aspect);
            }.bind(this)
         );
         Application.getInstance().eventManager?.emit("signalAspectChanged", { signal: this });
   }

   get(stellung: any) {
      let value = this._signalStellung[stellung];
      if (value != undefined) return value;
      else return null;
   }

   check(stellung: any) {
      return SignalConditionEvaluator.evaluate(this, stellung);
   }

   draw(c: any, force: boolean = false) {
      SignalRenderer.draw(this, c, force);
   }

   get #facing(): 1 | -1 {
      return this._positioning.above !== this._positioning.flipped ? -1 : 1;
   }

   /** Resume after each candidate, even when a dependency handler passes it through. */
   *#connectedSignals(scan: "upstream" | "downstream"): Generator<Signal> {
      const { track, km } = this._positioning;
      if (!track) return;
      const traveller = new TrackTraveller(railNetwork);
      let cursor: TrackCursor | null = { track, km, direction: this.#facing };
      if (scan === "upstream") cursor = TrackTraveller.reverse(cursor);
      let index = track.signals.indexOf(this) + cursor.direction;
      const visited = new Set<string>();

      while (cursor) {
         // Include the index so a loop can inspect the other half of the starting track.
         const key = `${cursor.track.id}:${cursor.direction}:${index}`;
         if (visited.has(key)) return;
         visited.add(key);

         const candidate = cursor.track.signals[index];
         if (candidate) {
            index += cursor.direction;
            if (candidate !== this && candidate.#facing === (scan === "downstream" ? cursor.direction : -cursor.direction))
               yield candidate;
         } else {
            cursor = traveller.next(cursor);
            if (cursor) index = cursor.direction === 1 ? 0 : cursor.track.signals.length - 1;
         }
      }
   }

   search4Signal(signal: Signal, dir: number, feature?: string): Signal | null {
      const scan = dir === DIRECTION.LEFT_2_RIGHT ? "downstream" : "upstream";
      for (const candidate of signal.#connectedSignals(scan)) {
         if (candidate.check(feature)) return candidate;
      }
      return null;
   }

   touchRenderOrder(): void {
      const ordered = Signal.signalsForRendering().filter((s) => s !== this);
      ordered.push(this);
      ordered.forEach((s, i) => {
         s._renderOrder = i;
      });
   }

   setTrack(track: any,km: number) {
      if (this._positioning.track) {
         ArrayUtils.remove(this._positioning.track.signals, this);
      }
      this._positioning.track = track;
      this._positioning.km = km;
      if (track) {
         track.signals.push(this);
      }
   }

   stringify() {
      return {
         _template: findFieldNameForObject(Application.getInstance().signalTemplates, this._template),
         _signalStellung: this._signalStellung,
         edge: this._positioning.track?.id,
         km: this._positioning.km,
         above: this._positioning.above,
         flipped: this._positioning.flipped,
         _renderOrder: this._renderOrder,
      };
   }

   static FromObject(o: any) {
      const templateKey = o._template ?? o.template;
      const s = new Signal(Application.getInstance().signalTemplates[templateKey]);
      s._signalStellung = Signal.migrateSignalStellung(templateKey, o._signalStellung ?? o.stellung);
      s._positioning = {
         track: null,
         km: o.km ?? o._positioning?.km ?? 0,
         above: o.above ?? o._positioning?.above ?? false,
         flipped: o.flipped ?? o._positioning?.flipped ?? false,
      };
      if (o._renderOrder != null || o.renderOrder != null) s._renderOrder = o._renderOrder ?? o.renderOrder;
      const edgeId = o.edge ?? o._positioning?.track;
      const track = typeof edgeId === "number" ? railNetwork.getTrack(edgeId) : null;
      if (track) track.AddSignal(s, s._positioning.km, s._positioning.above, s._positioning.flipped);
      else Signal.allSignals.delete(s);
      return s;
   }

   static migrateSignalStellung(templateKey: string, stellung: Record<string, unknown>) {
      if (!stellung) return stellung;

      const migrated = { ...stellung };
      const busCurrent = new Set(["hv_hp", "hv_vr", "form_hp", "form_vr", "ks", "ks_vr", "lf7"]);
      const busAdvance = new Set(["hv_hp", "hv_vr", "form_hp", "form_vr", "ks", "ks_vr", "lf6"]);
      const localTemplates = new Set(["zs3", "zusatzSignal", "zusatz"]);

      if (migrated.zs3 !== undefined) {
         if (localTemplates.has(templateKey)) migrated.localSpeed = migrated.zs3;
         else if (busCurrent.has(templateKey)) migrated.currentSpeed = migrated.zs3;
         delete migrated.zs3;
      }
      if (migrated.zs3v !== undefined) {
         if (busAdvance.has(templateKey)) migrated.advanceSpeed = migrated.zs3v;
         delete migrated.zs3v;
      }
      if (migrated.geschw !== undefined) {
         if (localTemplates.has(templateKey)) migrated.localSpeed = migrated.geschw;
         else if (templateKey === "lf7") migrated.currentSpeed = migrated.geschw;
         else if (templateKey === "lf6") migrated.advanceSpeed = migrated.geschw;
         delete migrated.geschw;
      }
      return migrated;
   }
}


