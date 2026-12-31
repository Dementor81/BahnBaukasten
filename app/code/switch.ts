"use strict";

import type { Track } from "./track.ts";
import { type V2, type Point, geometry, swap } from "./tools.ts";
import type { Node } from "./node.ts";

type Leg = { track: Track; vector: Point };

// Common leg, straight continuation, branch, and (for a DKW) its opposite leg.
type SwitchTracks = readonly [Track, Track, Track] | readonly [Track, Track, Track, Track];

export class Switch {
   static allSwitches: Switch[] = [];

   static resolveTracks(location: Point, tracks: Track[]): SwitchTracks | null {
      if (tracks.length !== 3 && tracks.length !== 4) return null;
      const legs: Leg[] = tracks.map(track => {
         const far = track.start.equals(location) ? track.end : track.start;
         return { track, vector: far.sub(location) };
      });

      const pairs: [Leg, Leg][] = [];
      for (let i = 0; i < legs.length; i++) {
         for (let j = i + 1; j < legs.length; j++) {
            const a = legs[i].vector, b = legs[j].vector;
            if (geometry.crossProduct(a, b) === 0 && geometry.dotProduct(a, b) < 0) {
               pairs.push([legs[i], legs[j]]);
            }
         }
      }
      if (pairs.length !== (tracks.length === 3 ? 1 : 2)) return null;

      // The larger canonical angle determines the DKW spine regardless of insertion order.
      const [spine, crossing] = pairs.sort(([a], [b]) => b.track.rad - a.track.rad);
      const [a, b] = spine;
      const branch = legs.find(leg => !spine.includes(leg));
      if (!branch || !Switch.supportsDivergence(a.track, branch.track)) return null;

      if (!crossing) {
         const sameSide = geometry.dotProduct(a.vector, branch.vector) > 0;
         return sameSide ? [b.track, a.track, branch.track] : [a.track, b.track, branch.track];
      }

      if (crossing.some(leg => spine.includes(leg))) return null;
      const [positive, negative] = a.track.start.equals(location) ? [a, b] : [b, a];
      const [c, d] = crossing;
      const aligned = geometry.dotProduct(positive.vector, c.vector) > 0;
      return [positive.track, negative.track, aligned ? d.track : c.track, aligned ? c.track : d.track];
   }

   private static supportsDivergence(a: Track, b: Track): boolean {
      // Preserve the slope limit used by existing layouts. Vertical lines have no finite slope.
      const spread = Math.abs(a.slope - b.slope);
      if (Number.isFinite(spread)) return spread > 0 && spread <= 1;
      const angle = Math.abs(a.rad - b.rad);
      const divergence = Math.min(angle, Math.PI - angle);
      return divergence > 1e-9 && divergence <= Math.PI / 4 + 1e-9;
   }

   readonly node: Node;
   tracks!: SwitchTracks;
   directions!: readonly V2[];
   branch!: Track;
   from!: Track;

   constructor(node: Node, tracks: SwitchTracks) {
      this.node = node;
      this.bind(tracks);
   }

   get id(): number { return this.node.id; }
   get location(): Point { return this.node.location; }
   get track1(): Track { return this.tracks[0]; }
   get track2(): Track { return this.tracks[1]; }
   get track3(): Track { return this.tracks[2]; }
   get track4(): Track | undefined { return this.tracks[3]; }

   bind(tracks: SwitchTracks): void {
      this.tracks = tracks;
      this.directions = tracks.map(track => track.start.equals(this.location) ? track.unit : track.unit.invert());

      const selected = this.node.selected;
      this.from = this.track4 && selected[this.track1.id] == null && selected[this.track4.id] != null
         ? this.track4 : this.track1;
      this.branch = selected[this.from.id] === this.track3.id ? this.track3 : this.track2;
   }

   toggle(clickPoint: Point): void {
      if (this.track4 && this.track1.unit.dot(clickPoint.sub(this.location)) >= 0) {
         this.from = swap(this.from, this.track1, this.track4);
      } else {
         this.branch = swap(this.branch, this.track2, this.track3);
      }
      this.writeSelected();
   }

   writeSelected(): void {
      const selected = { [this.from.id]: this.branch.id };
      if (this.track4) {
         const otherFrom = swap(this.from, this.track1, this.track4);
         const otherBranch = swap(this.branch, this.track2, this.track3);
         selected[otherFrom.id] = otherBranch.id;
      }
      this.node.selected = selected;
   }

   defaultPartner(track: Track): Track | null {
      if (track === this.track1) return this.track2;
      if (track === this.track2) return this.track1;
      if (track === this.track3) return this.track4 ?? this.track1;
      if (track === this.track4) return this.track3;
      return null;
   }
}
