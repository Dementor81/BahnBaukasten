import type { RailNetwork } from "./railNetwork.ts";
import type { Node } from "./node.ts";
import type { Track } from "./track.ts";

/** Positive route distance follows direction, regardless of the last move's sign. */
export interface TrackCursor {
   readonly track: Track;
   readonly km: number;
   readonly direction: 1 | -1;
}

export class TrackTraveller {
   private readonly network: Pick<RailNetwork, "nextTrack">;

   constructor(network: Pick<RailNetwork, "nextTrack">) {
      this.network = network;
   }

   static reverse(cursor: TrackCursor): TrackCursor {
      return { ...cursor, direction: cursor.direction === 1 ? -1 : 1 };
   }

   static tangent({ track, direction }: TrackCursor) {
      return { x: track.unit.x * direction, y: track.unit.y * direction };
   }

   static project(cursor: TrackCursor, dx: number, dy: number): number {
      const tangent = TrackTraveller.tangent(cursor);
      return dx * tangent.x + dy * tangent.y;
   }

   /** Enter the selected continuation at the endpoint shared with this track. */
   next({ track, direction }: TrackCursor): TrackCursor | null {
      const exit = direction === 1 ? track.nodeB : track.nodeA;
      const next = this.network.nextTrack(track, exit);
      return next ? TrackTraveller.enter(next, exit) : null;
   }

   static enter(next: Track, exit: Node): TrackCursor | null {
      if (next.nodeA === exit) return { track: next, km: 0, direction: 1 };
      if (next.nodeB === exit) return { track: next, km: next.length, direction: -1 };
      return null;
   }

   /** Preserve route orientation even when walking backwards. Exact landings stay on the edge. */
   advance(start: TrackCursor, distance: number): TrackCursor | null {
      if (!Number.isFinite(distance) || !Number.isFinite(start.km) ||
          start.km < 0 || start.km > start.track.length) return null;

      const backwards = distance < 0;
      let cursor = backwards ? TrackTraveller.reverse(start) : start;
      let remaining = Math.abs(distance);
      for (let crossings = 0; ; crossings++) {
         const available = cursor.direction === 1 ? cursor.track.length - cursor.km : cursor.km;
         if (remaining <= available) {
            const km = cursor.km + remaining * cursor.direction;
            const result = { ...cursor, km };
            return backwards ? TrackTraveller.reverse(result) : result;
         }
         if (crossings >= 64) return null;
         const next = this.next(cursor);
         if (!next) return null;
         remaining -= available;
         cursor = next;
      }
   }
}
