"use strict";

// ES6 Module imports
import { ArrayUtils } from "./utils.ts";
import { STORAGE } from "./storage.ts";
import { ui } from "./ui.ts";
import { Track } from "./track.ts";
import { Point } from "./tools.ts";
import { CUSTOM_MOUSE_ACTION } from "./config.ts";
import { COLORS } from "./config.ts";
import { gleisGraphics, circleHitArea } from "./pixiPrimitives.ts";
import { CouplingPointInteraction } from "./interactions/CouplingPointInteraction.ts";
import { DecouplingPointInteraction } from "./interactions/DecouplingPointInteraction.ts";
import { Application } from "./application.ts";
import { railNetwork } from "./railNetwork.ts";
import { TrainRoute, type Movement } from "./TrainRoute.ts";

export class Train {
   static allTrains: Train[] = [];
   static nextId: number = 0;
   static movingTrains: Set<Train> = new Set(); // To track which trains are currently moving
   static movementTimer: number | null = null; // Timer for automatic movement
   static MOVEMENT_INTERVAL: number = 50; // Milliseconds between movement updates
   static MOVEMENT_SPEED: number = 2; // Units to move per update

   static CAR_TYPES = {
      LOCOMOTIVE: "locomotive",
      PASSENGER: "passenger",
      MULTIPLE_UNIT_CAR: "multiple_unit_car",
      MULTIPLE_UNIT_HEAD_FRONT: "multiple_unit_head_front",
      MULTIPLE_UNIT_HEAD_BACK: "multiple_unit_head_back",
   };

   static getNextId(): number {
      return Train.nextId++;
   }

   // Constants for different car types
   static LOCO_LENGTH: number = 40;
   static PASSENGER_LENGTH: number = 50;
   static MULTIPLE_UNIT_CAR_LENGTH: number = 50;
   static MULTIPLE_UNIT_HEAD_FRONT_LENGTH: number = 50;
   static MULTIPLE_UNIT_HEAD_BACK_LENGTH: number = 50;

   // Car spacing
   static CAR_SPACING: number = 5;

   static addTrain(track: Track, number_of_cars: number, km: number, type: string = Train.CAR_TYPES.PASSENGER, number: string = ""): Train {
      let train: Train;
      const cars: Train[] = [];
      const offsets: number[] = [0];
      const color = ArrayUtils.random(COLORS.TRAIN_COLORS) as string;

      // Create locomotive as the first car
      train = Train.addTrainCar(null, track, km, color, Train.CAR_TYPES.LOCOMOTIVE, number);
      cars.push(train);

      // Add cars
      for (let i = 1; i <= number_of_cars; i++) {
         const car = Train.addTrainCar(train, track, km, color, type, number);
         const previousCar = cars[cars.length - 1];
         offsets.push(offsets[offsets.length - 1] + previousCar.length / 2 + Train.CAR_SPACING + car.length / 2);
         cars.push(car);
      }

      const lastCar = cars[cars.length - 1];
      const minKm = train.length / 2;
      const maxKm = track.length - offsets[offsets.length - 1] - lastCar.length / 2;

      if (minKm > maxKm) {
         cars.forEach((car) => {
            ArrayUtils.remove(Train.allTrains, car);
            car.trainCoupledFront = null;
            car.trainCoupledBack = null;
            car.track = null;
         });
         throw new Error("Zug passt nicht auf das ausgewählte Gleis");
      }

      const startKm = Math.min(Math.max(km, minKm), maxKm);
      cars.forEach((car, index) => {
         car.track = track;
         car.pos = startKm + offsets[index];
      });

      return train;
   }

   static addTrainCar(train: Train | null, track: Track, km: number, color: string, type: string = Train.CAR_TYPES.LOCOMOTIVE, number: string = ""): Train {
      const car = new Train();
      car.track = track;
      car.pos = km;
      car._color = color;
      car._type = type;
      car._number = number;

      Train.allTrains.push(car);

      if (train) {
         const lastCar = Train.getLastCar(train);
         if (lastCar) lastCar.coupleBack(car);
         else throw new Error("can not retrieve last car of a train");
      }

      return car;
   }

   static initEditTrainMenu(train: Train): void {
      const app = Application.getInstance();
      $("#colorInputTrain")
         .off()
         .val(train.color)
         .on("change", function () {
            train.color = $(this).val() as string;
            app.renderingManager!.renderer.renderAllTrains();
            app.renderingManager!.update();
            STORAGE.save();
         });

      $("#inputZugnummer")
         .off()
         .val(train.number)
         .on("change", function () {
            train.number = $(this).val() as string;
            app.renderingManager!.renderer.renderAllTrains();
            app.renderingManager!.update();
            STORAGE.save();
         });

      $("#selectTrainType")
         .off()
         .val(train.type)
         .on("change", function () {
            train.type = $(this).val() as string;
            app.renderingManager!.renderer.renderAllTrains();
            app.renderingManager!.update();
            STORAGE.save();
         });

      $("#btnRemoveTrain")
         .off()
         .onclick(() => Train.deleteTrain(train));

      $("#btnCoupleTrain")
         .off()
         .onclick(() => {
            // Set global state for coupling mode
            if (app.customMouseMode === CUSTOM_MOUSE_ACTION.NONE) {
               // First check if there are any coupling points available
               if (Train.showCouplingPoints(train)) {
                  // Add active class to button
                  $("#btnCoupleTrain").addClass("active");

                  app.customMouseMode = CUSTOM_MOUSE_ACTION.TRAIN_COUPLE;

                  // Show coupling message
                  $("#couplingMessage")
                     .text("Klicke auf einen Kupplungspunkt um Züge zu kuppeln oder überall anders um abzubrechen")
                     .show();
               } else {
                  // Points are already cleared and message shown by showCouplingPoints
               }
            } else {
               Train.exitCouplingMode();
            }
         });

      $("#btnUncoupleTrain")
         .off()
         .onclick(() => {
            // Set global state for decoupling mode
            if (app.customMouseMode === CUSTOM_MOUSE_ACTION.NONE) {
               // First check if there are any decoupling points available
               if (Train.showDecouplingPoints(train)) {
                  // Add active class to button
                  $("#btnUncoupleTrain").addClass("active");

                  app.customMouseMode = CUSTOM_MOUSE_ACTION.TRAIN_DECOUPLE;

                  // Show decoupling message
                  $("#couplingMessage")
                     .text("Klicke zwischen Wagen um Züge zu entkuppeln oder überall anders um abzubrechen")
                     .show();
               } else {
                  // Points are already cleared and message shown by showDecouplingPoints
               }
            } else {
               Train.exitDecouplingMode();
            }
         });

      // Only show movement controls for locomotives (first car of a train)
      const isLocomotive = train.type === Train.CAR_TYPES.LOCOMOTIVE;
      $("#trainMovementControls").toggle(isLocomotive);

      if (isLocomotive) {
         // Update button states based on current direction
         $("#btnDirectionForward").toggleClass("active", train.movementDirection > 0);
         $("#btnDirectionBackward").toggleClass("active", train.movementDirection < 0);

         // Update start/stop button based on movement state
         const isMoving = Train.movingTrains.has(train);
         $("#btnStartStopTrain")
            .toggleClass("btn-success", !isMoving)
            .toggleClass("btn-danger", isMoving)
            .html(isMoving ? '<i class="bi bi-stop-fill"></i> Stop' : '<i class="bi bi-play-fill"></i> Start');

         // Set up direction button handlers
         $("#btnDirectionForward")
            .off()
            .onclick(() => {
               train.movementDirection = 1;
               $("#btnDirectionForward").addClass("active");
               $("#btnDirectionBackward").removeClass("active");
            });

         $("#btnDirectionBackward")
            .off()
            .onclick(() => {
               train.movementDirection = -1;
               $("#btnDirectionBackward").addClass("active");
               $("#btnDirectionForward").removeClass("active");
            });

         // Set up start/stop button handler
         $("#btnStartStopTrain")
            .off()
            .onclick(() => {
               if (Train.movingTrains.has(train)) {
                  // Stop the train
                  Train.stopTrain(train);
               } else {
                  // Start the train
                  Train.startTrain(train);
               }
            });
      }
   }

   static deleteTrain(train: Train): void {
      // Stop the train if it's moving
      if (Train.movingTrains.has(train)) {
         Train.stopTrain(train);
      }

      // Get the last car in the train that will be deleted
      let currentCar: Train | null = train;
      while (currentCar!.trainCoupledBack) {
         currentCar = currentCar!.trainCoupledBack;
      }

      // Remove all cars in this train from allTrains
      while (currentCar) {
         ArrayUtils.remove(this.allTrains, currentCar);
         //save the next car before removing all references to other objects
         const nextCar:Train|null = currentCar.trainCoupledFront;
         currentCar.trainCoupledFront = null;
         currentCar.trainCoupledBack = null;
         currentCar.track = null;
         currentCar = nextCar;
      }

      const app = Application.getInstance();
      app.renderingManager!.renderer.renderAllTrains();
      app.renderingManager!.update();
      STORAGE.save();
   }

   static moveTrain(train: Train, dx: number, dy = 0, onInvalidRoute?: () => void): boolean {
      return Train.#move(train, { dx, dy }, onInvalidRoute);
   }

   static #move(train: Train, movement: Movement, onInvalidRoute?: () => void): boolean {
      // Plan first, then commit — the train is never left half-moved.
      const plan = TrainRoute.plan(railNetwork, train, Train.CAR_SPACING, movement);
      if (plan === null) onInvalidRoute?.();
      if (!plan) return false;
      for (const { car, cursor } of plan) {
         car.track = cursor.track;
         car.pos = cursor.km;
         car.trackDirection = cursor.direction;
      }
      return true;
   }

   static movementPossible(train: Train, dx: number, dy = 0): boolean {
      return Boolean(TrainRoute.plan(railNetwork, train, Train.CAR_SPACING, { dx, dy }));
   }

   static FromObject(o: any): Train {
      const train = new Train();
      train._id = o._id;
      Train.nextId = Math.max(Train.nextId, o._id + 1);
      train._color = o.color;
      if (o.coordinates) train._coordinates = Point.fromPoint(o.coordinates);
      train._type = o.type || Train.CAR_TYPES.LOCOMOTIVE;
      train._number = o.number || "";
      (train as any).trainCoupledBackId = o.trainCoupledBackId;
      (train as any).trainCoupledFrontId = o.trainCoupledFrontId;
      (train as any).savedEdge = o.edge;
      (train as any).savedKm = o.km;
      return train;
   }

   _id: number = Train.getNextId();
   _track: Track | null = null;
   _pos: number | null = null;
   trackDirection: 1 | -1 = 1;
   movementDirection: 1 | -1 = 1;
   _coordinates: Point | null = null;
   _color: string = "#000000";
   _number: string = "";
   _type: string = Train.CAR_TYPES.LOCOMOTIVE;
   trainCoupledBack: Train | null = null;
   trainCoupledFront: Train | null = null;

   get track(): Track | null {
      return this._track;
   }

   set track(t: Track | null) {
      this._track = t;
   }

   get pos(): number | null {
      return this._pos;
   }

   set pos(km: number | null) {
      this._pos = km;
      if (this._track && km !== null) this._coordinates = this._track.getPointFromKm(km);
   }

   get color(): string {
      return this._color;
   }

   set color(c: string) {
      this._color = c;
   }

   get number(): string {
      return this._number;
   }

   set number(n: string) {
      this._number = n;
   }

   get type(): string {
      return this._type;
   }

   set type(t: string) {
      this._type = t;
   }

   get length(): number {
      switch (this._type) {
         case Train.CAR_TYPES.LOCOMOTIVE:
            return Train.LOCO_LENGTH;
         case Train.CAR_TYPES.PASSENGER:
            return Train.PASSENGER_LENGTH;
         case Train.CAR_TYPES.MULTIPLE_UNIT_CAR:
            return Train.MULTIPLE_UNIT_CAR_LENGTH;
         case Train.CAR_TYPES.MULTIPLE_UNIT_HEAD_FRONT:
            return Train.MULTIPLE_UNIT_HEAD_FRONT_LENGTH;
         case Train.CAR_TYPES.MULTIPLE_UNIT_HEAD_BACK:
            return Train.MULTIPLE_UNIT_HEAD_BACK_LENGTH;
         default:
            return Train.PASSENGER_LENGTH; // Default to passenger length if type is unknown
      }
   }

   coupleBack(train: Train): void {
      if (train.getLocomotive() === this.getLocomotive()) return;
      this.uncouple();
      train.trainCoupledFront?.uncouple();

      this.trainCoupledBack = train;
      train.trainCoupledFront = this;
   }

   uncouple(): void {
      if (this.trainCoupledBack) {
         this.trainCoupledBack.trainCoupledFront = null;
         this.trainCoupledBack = null;
      }
   }

   // Find the locomotive (head) of this train
   getLocomotive(): Train {
      let loco: Train = this;
      while (loco.trainCoupledFront) {
         loco = loco.trainCoupledFront;
      }
      return loco;
   }


   restore(): void {
      const savedEdge = (this as any).savedEdge;
      const savedKm = (this as any).savedKm;
      if (savedEdge != null && savedKm != null) {
         const t = railNetwork.getTrack(savedEdge);
         if (t) {
            this.track = t;
            // Clamp to the track in case the layout was edited after the train was saved.
            this.pos = Math.min(Math.max(savedKm, 0), t.length);
         }
      } else if (this._coordinates) {
         const t = Track.findTrackByPoint(this._coordinates);
         if (t) {
            this.track = t;
            this.pos = t.getKmfromPoint(this._coordinates);
         }
      }

      if ((this as any).trainCoupledFrontId != null) {
         const frontCar = Train.allTrains.find((t) => t._id === (this as any).trainCoupledFrontId);
         if (frontCar) {
            this.trainCoupledFront = frontCar;
         } else {
            console.error("Front car not found");
         }
      }

      if ((this as any).trainCoupledBackId != null) {
         const backCar = Train.allTrains.find((t) => t._id === (this as any).trainCoupledBackId);
         if (backCar) {
            this.trainCoupledBack = backCar;
         } else {
            console.error("Back car not found");
         }
      }
   }

   stringify(): any {
      return {
         _id: this._id,
         edge: this._track?.id,
         km: this._pos,
         color: this._color,
         number: this._number,
         type: this._type,
         trainCoupledBackId: this.trainCoupledBack ? this.trainCoupledBack._id : null,
         trainCoupledFrontId: this.trainCoupledFront ? this.trainCoupledFront._id : null,
      };
   }

   static showDecouplingPoints(train: Train): boolean {
      const app = Application.getInstance();
      // Clear any existing overlay
      app.renderingManager!.containers.overlay.removeChildren();
      const overlay = app.renderingManager!.containers.overlay;

      // Find the first car in the train
      let firstCar:Train|null = train;
      while (firstCar.trainCoupledFront) {
         firstCar = firstCar.trainCoupledFront;
      }

      // Start with the first car
      let currentCar: Train | null = firstCar;
      let decouplingPointsFound = 0;

      // Add decoupling points between each car
      while (currentCar && currentCar.trainCoupledBack) {
         const nextCar:Train|null = currentCar.trainCoupledBack;

         // Get positions of the two cars
         const currentPos = currentCar.track!.getPointFromKm(currentCar.pos!);
         const nextPos = nextCar.track!.getPointFromKm(nextCar.pos!);

         // Calculate midpoint between cars for decoupling point
         const midX = (currentPos.x + nextPos.x) / 2;
         const midY = (currentPos.y + nextPos.y) / 2;

         // Create a decoupling point (circle)
         const decouplingPoint = gleisGraphics("decouplingPoint");
         decouplingPoint.circle(0, 0, 6).fill("#ff0000");
         decouplingPoint.hitArea = circleHitArea(0, 0, 6);
         decouplingPoint.x = midX;
         decouplingPoint.y = midY;
         app.renderingManager!.bindGameObjToDisplayObj(decouplingPoint, {
            carToDeCoupleFrom: currentCar,
            carToDeCouple: nextCar,
         });
         DecouplingPointInteraction.attach(decouplingPoint);

         // Add to overlay container
         overlay.addChild(decouplingPoint);
         decouplingPointsFound++;

         // Move to the next car
         currentCar = nextCar;
      }

      // If no decoupling points found, show a message
      if (decouplingPointsFound === 0) {
         // Show a message
         ui.showInfoToast("Keine Wagen in der Nähe zum entkuppeln gefunden, dieser Zug hat nur einen Wagen");
         return false;
      } else {
         app.renderingManager!.update();
         return true;
      }
   }

   static handleDecouplingClick(data: any): void {
      const app = Application.getInstance();
      if (!data) throw new Error("No train provided");
      // Decouple at this point
      data.carToDeCoupleFrom.uncouple();

      // Exit decoupling mode
      Train.exitDecouplingMode();

      // Update display
      app.renderingManager!.renderer.renderAllTrains();
      app.renderingManager!.update();
      STORAGE.save();
   }

   static exitDecouplingMode(): void {
      const app = Application.getInstance();
      // Remove decoupling points
      app.renderingManager!.containers.overlay.removeChildren();

      // Reset custom action mode
      app.customMouseMode = CUSTOM_MOUSE_ACTION.NONE;

      // Hide message with a small delay to ensure it's fully shown first
      setTimeout(() => {
         $("#couplingMessage").hide();
      }, 50);

      // Deactivate any active buttons
      $("#btnUncoupleTrain").removeClass("active");

      app.renderingManager!.update();
   }

   static showCouplingPoints(train: Train): boolean {
      const app = Application.getInstance();
      // Clear any existing overlay
      app.renderingManager!.containers.overlay.removeChildren();

      const firstCar = train.getLocomotive();
      const lastCar = Train.getLastCar(train);
      let couplingPointsFound = 0;

      // Compare coordinates only on the two actual coupling tracks. A reversed
      // edge puts the back of the train at the smaller km.
      function canJoin(front: Train, back: Train): boolean {
         if (!front.track || front.track !== back.track || front.pos == null || back.pos == null) return false;
         const delta = back.pos - front.pos;
         if (Math.abs(delta) > 80) return false;
         const direction = delta < 0 ? -1 : 1;
         if (front.trainCoupledFront && TrainRoute.endDirection(railNetwork, front, Train.CAR_SPACING) !== direction) return false;
         if (back.trainCoupledBack && TrainRoute.endDirection(railNetwork, back, Train.CAR_SPACING) !== direction) return false;
         return Boolean(front.trainCoupledFront || back.trainCoupledBack) || delta >= 0;
      }

      for (const other of Train.allTrains) {
         if (other === firstCar || other === lastCar) continue;
         if (!other.trainCoupledBack && canJoin(other, firstCar)) {
            addCouplingPoint(other, firstCar);
            couplingPointsFound++;
         } else if (!other.trainCoupledFront && canJoin(lastCar, other)) {
            addCouplingPoint(lastCar, other);
            couplingPointsFound++;
         }
      }

      // If no coupling points found, show a message
      if (couplingPointsFound === 0) {
         // Show a message
         ui.showInfoToast("Keine Wagen in der Nähe zum kuppeln gefunden");
         return false;
      } else {
         app.renderingManager!.update();
         return true;
      }

      // Helper function to add a coupling point
      function addCouplingPoint(car1: Train, car2: Train) {
         // Calculate midpoint between cars for coupling point
         const car1Pos = car1.track!.getPointFromKm(car1.pos!);
         const car2Pos = car2.track!.getPointFromKm(car2.pos!);
         const midX = (car1Pos.x + car2Pos.x) / 2;
         const midY = (car1Pos.y + car2Pos.y) / 2;

         // Create a coupling point (circle)
         const couplingPoint = gleisGraphics("couplingPoint");
         couplingPoint.circle(0, 0, 6).fill("#00ff00");
         couplingPoint.hitArea = circleHitArea(0, 0, 6);
         couplingPoint.x = midX;
         couplingPoint.y = midY;

         app.renderingManager!.bindGameObjToDisplayObj(couplingPoint, {
            car1: car1,
            car2: car2,
         });
         CouplingPointInteraction.attach(couplingPoint);

         // Add to overlay container
         app.renderingManager!.containers.overlay.addChild(couplingPoint);
      }
   }

   static handleCouplingClick(data: any): void {
      const app = Application.getInstance();
      if (!data) throw new Error("No train data provided");

      // Determine which cars to couple
      data.car1.coupleBack(data.car2);

      // Exit coupling mode
      Train.exitCouplingMode();

      // Update display
      app.renderingManager!.renderer.renderAllTrains();
      app.renderingManager!.update();
      STORAGE.save();
   }

   static exitCouplingMode(): void {
      const app = Application.getInstance();
      // Remove coupling points
      app.renderingManager!.containers.overlay.removeChildren();

      // Reset custom action mode
      app.customMouseMode = CUSTOM_MOUSE_ACTION.NONE;

      $("#couplingMessage").hide();

      // Deactivate any active buttons
      $("#btnCoupleTrain").removeClass("active");

      app.renderingManager!.update();
   }

   // Add new methods for automatic train movement

   static startTrain(train: Train): void {
      // Add train to the set of moving trains
      Train.movingTrains.add(train);

      // Update button state
      $("#btnStartStopTrain").removeClass("btn-success").addClass("btn-danger").html('<i class="bi bi-stop-fill"></i> Stop');

      // Start movement timer if not already running
      if (!Train.movementTimer) {
         Train.movementTimer = setInterval(Train.updateMovingTrains, Train.MOVEMENT_INTERVAL) as any;
      }
   }

   static stopTrain(train: Train): void {
      // Remove train from the set of moving trains
      Train.movingTrains.delete(train);

      // Update button state
      $("#btnStartStopTrain").removeClass("btn-danger").addClass("btn-success").html('<i class="bi bi-play-fill"></i> Start');

      // If no trains are moving, stop the timer
      if (Train.movingTrains.size === 0 && Train.movementTimer) {
         clearInterval(Train.movementTimer);
         Train.movementTimer = null;
      }
   }

   static stopAllTrains(): void {
      // Stop all moving trains
      for (const train of Train.movingTrains) {
         Train.stopTrain(train);
      }

      // Clear the set of moving trains
      Train.movingTrains.clear();

      // Stop the timer
      if (Train.movementTimer) {
         clearInterval(Train.movementTimer);
         Train.movementTimer = null;
      }
   }

   static updateMovingTrains(): void {
      let needsUpdate = false;

      // Move each train in the set of moving trains
      for (const train of Train.movingTrains) {
         if (Train.#move(train, train.movementDirection * Train.MOVEMENT_SPEED)) {
            needsUpdate = true;
         } else {
            Train.stopTrain(train);
            ui.showInfoToast("Zug kann nicht weiter fahren");
         }
      }

      // Update the display if any trains moved
      if (needsUpdate) {
         const app = Application.getInstance();
         app.renderingManager!.renderer.renderAllTrains();
         app.renderingManager!.update();
      }
   }

   static getLastCar(train: Train): Train {
      let lastCar = train;
      while (lastCar.trainCoupledBack) {
         lastCar = lastCar.trainCoupledBack;
      }
      return lastCar;
   }
}

