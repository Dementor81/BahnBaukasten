import { Toast } from "bootstrap";
import { CONFIG } from "../config.ts";
import { STORAGE } from "../storage.ts";
import changelog from "../changelog.json";

interface ChangelogEntry {
   version: string;
   notes: string[];
}

function compareVersions(a: string, b: string): number {
   const as = a.split(".");
   const bs = b.split(".");
   const len = Math.max(as.length, bs.length);
   for (let i = 0; i < len; i++) {
      const av = as[i] ?? "0";
      const bv = bs[i] ?? "0";
      const an = Number(av);
      const bn = Number(bv);
      const aNumeric = av !== "" && Number.isFinite(an) && String(an) === av;
      const bNumeric = bv !== "" && Number.isFinite(bn) && String(bn) === bv;
      if (aNumeric && bNumeric) {
         if (an !== bn) return an - bn;
      } else if (av !== bv) {
         return av < bv ? -1 : 1;
      }
   }
   return 0;
}

function notesSince(lastSeen: string): ChangelogEntry[] {
   return (changelog as ChangelogEntry[])
      .filter(
         (entry) =>
            entry.notes.length > 0 &&
            compareVersions(entry.version, lastSeen) > 0 &&
            compareVersions(entry.version, CONFIG.VERSION) <= 0,
      )
      .sort((a, b) => compareVersions(b.version, a.version));
}

function mountToast(entries: ChangelogEntry[]): void {
   const container = document.createElement("div");
   container.className = "toast-container position-fixed bottom-0 start-0 p-3";

   const toastEl = document.createElement("div");
   toastEl.className = "toast";
   toastEl.setAttribute("role", "status");
   toastEl.setAttribute("aria-live", "polite");
   toastEl.setAttribute("aria-atomic", "true");

   const header = document.createElement("div");
   header.className = "toast-header";
   const title = document.createElement("strong");
   title.className = "me-auto";
   title.textContent = "Neu seit deinem letzten Besuch";
   const closeBtn = document.createElement("button");
   closeBtn.type = "button";
   closeBtn.className = "btn-close";
   closeBtn.setAttribute("data-bs-dismiss", "toast");
   closeBtn.setAttribute("aria-label", "Schließen");
   header.append(title, closeBtn);

   const body = document.createElement("div");
   body.className = "toast-body";
   body.style.maxHeight = "40vh";
   body.style.overflow = "auto";

   entries.forEach((entry, index) => {
      const block = document.createElement("div");
      if (index < entries.length - 1) block.className = "mb-2";
      const heading = document.createElement("div");
      heading.className = "fw-semibold";
      heading.textContent = `Version ${entry.version}`;
      const list = document.createElement("ul");
      list.className = "mb-0 ps-3";
      for (const note of entry.notes) {
         const item = document.createElement("li");
         item.textContent = note;
         list.append(item);
      }
      block.append(heading, list);
      body.append(block);
   });

   toastEl.append(header, body);
   container.append(toastEl);
   document.body.append(container);

   const toast = new Toast(toastEl, { autohide: false });
   const onPointerDown = (event: PointerEvent) => {
      if (event.target instanceof Node && toastEl.contains(event.target)) return;
      toast.hide();
   };
   document.addEventListener("pointerdown", onPointerDown, true);
   toastEl.addEventListener("hidden.bs.toast", () => {
      document.removeEventListener("pointerdown", onPointerDown, true);
      container.remove();
   });
   toast.show();
}

export function showWhatsNew(): void {
   const lastSeen = STORAGE.getLastSeenVersion();
   const entries = notesSince(lastSeen?lastSeen:"0.0.0");
   if (entries.length > 0) mountToast(entries);
   STORAGE.setLastSeenVersion(CONFIG.VERSION);
}
