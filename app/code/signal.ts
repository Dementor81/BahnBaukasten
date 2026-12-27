"use strict";

// ES6 Module imports
import { ArrayUtils } from './utils.ts';
import { clone, findFieldNameForObject } from './tools.ts';
import { DIRECTION } from './config.ts';
import { Application } from './application.ts';
import { SignalRenderer } from './rendering/signalRenderer.ts';
import { SignalTemplate } from './signalTemplate.ts';
import { SignalConditionEvaluator } from './signalConditionEvaluator.ts';
import type { AspectAnimationKind, SequenceState } from './signalDefinition.ts';
import { railNetwork } from './railNetwork.ts';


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
      copy._signalStellung = clone(source._signalStellung);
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
         // 1st we check the dependency of the main signal or a master signal and will inform the advance signals
         // Attention:we must check both both cases since some signals are main and advance at the same time
         // master is used for signals like lf6 and lf7, which are independent of the main signal
         if (this.check("HPsig||master")) {
            let stop = false; // stop propagation when the receiving signal handled the dependency.
            let prevSignal: Signal | null = this;
            const visited = new Set<Signal>([this]);
            do {
               prevSignal = this.search4Signal(prevSignal, DIRECTION.RIGHT_2_LEFT);
               if (prevSignal && visited.has(prevSignal)) break;
               if (prevSignal) visited.add(prevSignal);
               //if we found a signal and it has a checkSignalDependency function
               if (prevSignal && prevSignal._template!.hasDependencyHandler())
                  stop = prevSignal._template!.checkSignalDependency(prevSignal, this);
            } while (!stop && prevSignal);
         }

         //then we check the dependency of our advance signal and will get the information from the main signal
         if (this.check("VRsig||slave") && this._template!.hasDependencyHandler()) {
            let stop = false;
            let nextSignal: Signal | null = this;
            const visited = new Set<Signal>([this]);
            do {
               nextSignal = this.search4Signal(nextSignal, DIRECTION.LEFT_2_RIGHT);
               if (nextSignal && visited.has(nextSignal)) break;
               if (nextSignal) visited.add(nextSignal);
               if (nextSignal)
                  stop = this._template!.checkSignalDependency(this, nextSignal);
            } while (!stop && nextSignal);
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

   search4Signal(signal: any, dir: number, feature?: any): Signal | null {
      let track = signal._positioning.track;
      const downstream = dir === DIRECTION.LEFT_2_RIGHT;
      let scanDir = signal._positioning.above != signal._positioning.flipped ? -dir : dir;
      let index = track.signals.indexOf(signal) + scanDir;
      const visited = new Set<string>();

      const check = function (pos: any) {
         return (
            (Number(signal._positioning.above) + Number(signal._positioning.flipped) + Number(pos.flipped) + Number(pos.above)) %
               2 ==
            0
         );
      };

      while (track) {
         const cursor = `${track.id}:${scanDir}:${index}`;
         if (visited.has(cursor)) return null;
         visited.add(cursor);
         while (index >= 0 && index < track.signals.length) {
            const nextSignal = track.signals[index];
            const facing = nextSignal._positioning.above != nextSignal._positioning.flipped ? -1 : 1;
            if (nextSignal !== signal && nextSignal.check(feature) && check(nextSignal._positioning) &&
               facing === (downstream ? scanDir : -scanDir)) {
               return nextSignal;
            }
            index += scanDir;
         }

         const node = scanDir === 1 ? track.nodeB : track.nodeA;
         const next = railNetwork.nextTrack(track, node);
         if (!next) return null;
         scanDir = next.nodeA === node ? 1 : -1;
         track = next;
         index = scanDir === 1 ? 0 : track.signals.length - 1;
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


