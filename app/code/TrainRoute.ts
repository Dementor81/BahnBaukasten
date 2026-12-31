import type { RailNetwork } from "./railNetwork.ts";
import type { Train } from "./train.ts";
import { TrackTraveller, type TrackCursor } from "./TrackTraveller.ts";

export type Movement = number | { dx: number; dy: number };
type Position = Pick<TrackCursor, "track" | "km">;
type Direction = TrackCursor["direction"];
type Coupling = { front: Direction; back: Direction; distance: number };
const tolerance = 0.01; // Track lengths are rounded to three decimal places.

/** Check only the rails between two centres. A switch may have changed since a car crossed it. */
function coupling(network: RailNetwork, a: Position, b: Position, gap: number): Coupling | null {
   if (a.track === b.track) {
      const direction = b.km < a.km ? -1 : 1;
      return { front: direction, back: direction, distance: Math.abs(b.km - a.km) };
   }

   // Short edges can put several joints between neighbours. Require one matching connection.
   const matches: Coupling[] = [];
   let budget = 512;
   function visit(cursor: TrackCursor, front: Direction, remaining: number, depth: number) {
      if (matches.length > 1 || --budget < 0 || depth > 64) return;
      const { track, direction, km } = cursor;
      if (track === b.track) {
         if (Math.abs((b.km - km) * direction - remaining) <= tolerance) {
            matches.push({ front, back: direction, distance: gap });
         }
         return;
      }
      remaining -= direction === 1 ? track.length - km : km;
      if (remaining < -tolerance) return;
      const exit = direction === 1 ? track.nodeB : track.nodeA;
      for (const next of network.continuations(track, exit)) {
         const entry = TrackTraveller.enter(next, exit);
         if (entry) visit(entry, front, remaining, depth + 1);
      }
   }
   visit({ ...a, direction: 1 }, 1, gap, 0);
   visit({ ...a, direction: -1 }, -1, gap, 0);
   return budget >= 0 && matches.length === 1 ? matches[0] : null;
}

export class TrainRoute {
   static endDirection(network: RailNetwork, car: Train, spacing: number) {
      const front = car.trainCoupledFront ?? car;
      const back = front.trainCoupledBack;
      if (!back) return car.trackDirection;
      if (!front.track || !back.track || front.pos == null || back.pos == null) return null;
      const link = coupling(network, { track: front.track, km: front.pos },
         { track: back.track, km: back.pos }, (front.length + back.length) / 2 + spacing);
      return link && (car === front ? link.front : link.back);
   }

   /** Null means invalid starting positions. False blocks just the requested step. */
   static plan(network: RailNetwork, grabbed: Train, spacing: number, movement: Movement) {
      const cars: { car: Train; cursor: TrackCursor; gap: number; correction: number }[] = [];
      let correction = 0;
      for (let car: Train | null = grabbed.getLocomotive(); car; car = car.trainCoupledBack) {
         if (!car.track || network.getTrack(car.track.id) !== car.track || car.pos == null) return null;
         let cursor: TrackCursor = { track: car.track, km: car.pos, direction: car.trackDirection };
         const prev = cars[cars.length - 1];
         let gap = 0;
         if (prev) {
            gap = (prev.car.length + car.length) / 2 + spacing;
            const link = coupling(network, prev.cursor, cursor, gap);
            if (!link || (cars.length > 1 && prev.cursor.direction !== link.front)) return null;
            prev.cursor = { ...prev.cursor, direction: link.front };
            // Newly coupled cars on the same track may need a one-time spacing adjustment.
            correction += gap - link.distance;
            cursor = { ...cursor, direction: link.back };
         }
         cars.push({ car, cursor, gap, correction });
      }

      // Automatic ticks already supply a signed distance along the rails.
      const distance = typeof movement === "number" ? movement
         : TrackTraveller.project(cars.find(item => item.car === grabbed)!.cursor, movement.dx, movement.dy);
      const traveller = new TrackTraveller(network);
      let previous: TrackCursor | undefined;
      for (const item of cars) {
         const next = traveller.advance(item.cursor, distance + item.correction);
         if (!next) return false;
         if (previous) {
            const link = coupling(network, previous, next, item.gap);
            if (!link || link.front !== previous.direction || link.back !== next.direction ||
                Math.abs(link.distance - item.gap) > tolerance) return false;
         }
         item.cursor = next;
         previous = next;
      }
      return cars;
   }
}
