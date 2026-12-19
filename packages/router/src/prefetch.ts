import { createOwner, disposeOwner, getOwner, onCleanup, runWithOwner } from "@zaakiyjs/core";
import type { OwnerScope } from "@zaakiyjs/core";
import type { Router } from "./router.js";
import { NavigationCancelledError } from "./types.js";

export interface LinkPrefetchOptions {
  /** Defaults to the lexical owner; required outside an owner scope. */
  readonly owner?: OwnerScope;
  /** Intent listens to pointer hover and keyboard focus; off binds nothing. */
  readonly trigger?: "off" | "hover" | "focus" | "intent";
  /** Delay to avoid speculative downloads on incidental hover. Default 80 ms. */
  readonly delayMs?: number;
  /** Optional diagnostics; prefetch failures never mutate navigation state. */
  readonly onError?: (error: unknown) => void;
}

/**
 * Opt-in native-anchor prefetch. This never intercepts click or changes history.
 * The current safe same-origin href is resolved at the trigger, so reactive
 * attributes remain valid. Listeners and scheduled work are owner/router scoped.
 */
export function bindRoutePrefetch(
  router: Router, link: HTMLAnchorElement, options: LinkPrefetchOptions = {}
): () => void {
  const trigger = options.trigger ?? "intent";
  if (trigger === "off") return () => {};
  if (trigger !== "hover" && trigger !== "focus" && trigger !== "intent") {
    throw new TypeError("Unsupported link prefetch trigger");
  }
  const delayMs = options.delayMs ?? 80;
  if (!Number.isFinite(delayMs) || delayMs < 0 || delayMs > 10_000) {
    throw new RangeError("Link prefetch delay must be between 0 and 10000 ms");
  }
  const owner = options.owner ?? getOwner();
  if (!owner || owner.disposed) throw new Error("Link prefetch requires a live owner");
  const window = link.ownerDocument.defaultView;
  if (!window) throw new Error("Link prefetch requires an anchor in a browser document");
  const lifetime = router.lifetimeSignal;
  if (lifetime.aborted) throw new Error("Router disposed");

  // A child scope lets manual unbinding release all listener closures instead
  // of retaining them in a long-lived application's owner cleanup list.
  const scope = createOwner(owner);
  const controller = new AbortController();
  let timer: number | undefined;
  let hovering = false;
  let focused = false;

  function cancelTimer(): void {
    if (timer !== undefined) { window!.clearTimeout(timer); timer = undefined; }
  }
  function activate(): void {
    if (timer !== undefined || scope.disposed) return;
    timer = window!.setTimeout(() => {
      timer = undefined;
      if (scope.disposed || (!hovering && !focused)) return;
      const href = link.getAttribute("href");
      const target = link.target.toLowerCase();
      if (!href || href.startsWith("#") || link.hasAttribute("download") || (target && target !== "_self")) return;
      let resolved: URL;
      try { resolved = new URL(href, link.baseURI); } catch { return; }
      if ((resolved.protocol !== "http:" && resolved.protocol !== "https:") ||
          resolved.origin !== window!.location.origin || resolved.username || resolved.password) return;
      void router.prefetch(resolved.pathname + resolved.search + resolved.hash, { signal: controller.signal })
        .catch((error: unknown) => {
          if (scope.disposed || error instanceof NavigationCancelledError) return;
          // A failed speculative request must not become an unhandled rejection,
          // including when caller-supplied diagnostics throw.
          try { options.onError?.(error); } catch { /* best-effort diagnostic */ }
        });
    }, delayMs);
  }
  function deactivate(): void { if (!hovering && !focused) cancelTimer(); }
  const enter = (): void => { hovering = true; activate(); };
  const leave = (): void => { hovering = false; deactivate(); };
  const focus = (): void => { focused = true; activate(); };
  const blur = (): void => { focused = false; deactivate(); };
  const unbind = (): void => { disposeOwner(scope); };

  runWithOwner(scope, () => onCleanup(() => {
    cancelTimer();
    controller.abort("owner-disposed");
    link.removeEventListener("pointerenter", enter);
    link.removeEventListener("pointerleave", leave);
    link.removeEventListener("focus", focus);
    link.removeEventListener("blur", blur);
    lifetime.removeEventListener("abort", unbind);
  }));
  if (trigger !== "focus") {
    link.addEventListener("pointerenter", enter);
    link.addEventListener("pointerleave", leave);
  }
  if (trigger !== "hover") {
    link.addEventListener("focus", focus);
    link.addEventListener("blur", blur);
  }
  lifetime.addEventListener("abort", unbind, { once: true });
  return unbind;
}
