import { Container, Sprite, Text } from "pixi.js";

/** Layer container: Pixi `label`, pointer-ready (domain via RenderingManager.bindDomain). */
export function createLayerContainer(label?: string): Container {
   const c = new Container({ label: label ?? "" });
   c.eventMode = "static";
   c.interactiveChildren = true;
   return c;
}

export function findChildByLabel(parent: Container, label: string): Container | null {
   const hit = parent.children.find((child: any) => child.label === label);
   return (hit as Container) ?? null;
}

/**
 * Logic-free visual clone of a signal container, used as the drag ghost.
 * Sprites share their textures and Text shares its style (both cheap and safe:
 * signal visuals are immutable during a drag), so nothing is re-rendered or
 * re-bound to the domain. The clone is never interactive.
 */
export function createSignalGhost(source: Container): Container {
   const ghost = cloneDisplayObject(source);
   ghost.eventMode = "none";
   ghost.interactiveChildren = false;
   ghost.label = "SignalDragGhost";
   return ghost;
}

function cloneDisplayObject(src: Container): Container {
   let copy: Container;
   if (src instanceof Sprite) {
      const sprite = new Sprite(src.texture);
      sprite.anchor.set(src.anchor.x, src.anchor.y);
      copy = sprite;
   } else if (src instanceof Text) {
      copy = new Text({ text: src.text, style: src.style });
   } else {
      copy = new Container();
   }

   copy.x = src.x;
   copy.y = src.y;
   copy.pivot.set(src.pivot.x, src.pivot.y);
   copy.rotation = src.rotation;
   copy.scale.set(src.scale.x, src.scale.y);
   copy.skew.set(src.skew.x, src.skew.y);
   copy.alpha = src.alpha;
   copy.visible = src.visible;
   copy.tint = src.tint;
   copy.blendMode = src.blendMode;
   copy.label = src.label;

   for (const child of src.children) copy.addChild(cloneDisplayObject(child));
   return copy;
}
