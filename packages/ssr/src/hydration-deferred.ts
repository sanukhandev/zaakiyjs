/**
 * Explicit progressive activation of already trusted hydration work.
 * Scheduling does not claim DOM, execute server code, or replay events.
 */
import { createOwner, disposeOwner, onCleanup, runWithOwner } from "@zaakiyjs/core";
import type { OwnerScope } from "@zaakiyjs/core";
import { hydrateOwnedBoundary } from "./hydration-boundary.js";
import type { OwnedBoundaryHydrationHandle, OwnedBoundaryHydrationOptions } from "./hydration-boundary.js";
import type { HydrationTransition } from "./hydration-transitions.js";

export type HydrationTrigger =
  | { readonly kind: "manual" }
  | { readonly kind: "idle"; readonly timeoutMs?: number }
  | { readonly kind: "visible"; readonly target: Element; readonly rootMargin?: string }
  | { readonly kind: "interaction"; readonly target: Element };

export type DeferredHydrationOptions =
  | { readonly trigger: Extract<HydrationTrigger, { kind: "manual" }>; readonly onError?: (error: unknown) => void }
  | { readonly trigger: Exclude<HydrationTrigger, { kind: "manual" }>; readonly onError: (error: unknown) => void };

export type DeferredHydrationState = "pending" | "hydrating" | "hydrated" | "failed" | "disposed";
interface DisposableHydration { dispose(): void }
export interface DeferredHydrationHandle<T extends DisposableHydration> {
  readonly state: DeferredHydrationState;
  /** The public error is retained when activation fails. */
  readonly error: unknown;
  /** Synchronous, current-only activation. A successful repeat returns the same handle. */
  hydrateNow(): T;
  /** Cancels the trigger, or disposes the adopted native bindings. */
  dispose(): void;
}

export type DeferredRouteHydrationOptions<T extends DisposableHydration> =
  DeferredHydrationOptions & {
    readonly container: Element;
    readonly routeId: string;
    readonly transaction: HydrationTransition;
    /**
     * Call a trusted compiled hydration entry or the existing region/data-route
     * adapter here, passing the route-owned signal. Trust/plan/manifest
     * verification remains mandatory at attachment, not when scheduling.
     */
    readonly attach: (signal: AbortSignal) => T;
    readonly parentOwner?: OwnerScope;
  };

type Cancel = () => void;
const PREWARM_EVENTS = ["pointerover", "pointerdown", "focusin", "keydown"] as const;

function validateTrigger(doc: Document, options: DeferredHydrationOptions): void {
  const trigger = options?.trigger;
  if (!trigger || (options.onError !== undefined && typeof options.onError !== "function"))
    throw new TypeError("Invalid deferred hydration options");
  if (trigger.kind === "manual") return;
  if (typeof options.onError !== "function" || !doc.defaultView)
    throw new TypeError("Automatic hydration requires a browser window and an error callback");
  if (trigger.kind === "idle") {
    if (trigger.timeoutMs !== undefined && (!Number.isInteger(trigger.timeoutMs) ||
        trigger.timeoutMs < 1 || trigger.timeoutMs > 60_000))
      throw new RangeError("Idle hydration timeout must be within 1–60000 milliseconds");
    return;
  }
  if (trigger.kind !== "visible" && trigger.kind !== "interaction")
    throw new TypeError("Unknown hydration trigger");
  if (trigger.target?.nodeType !== 1 || trigger.target.ownerDocument !== doc)
    throw new TypeError("Hydration trigger target must be an element in the same document");
  if (trigger.kind === "visible" && trigger.rootMargin !== undefined && typeof trigger.rootMargin !== "string")
    throw new TypeError("Invalid visibility root margin");
}

function installTrigger(doc: Document, trigger: HydrationTrigger, activate: () => void,
  register: (cancel: Cancel) => void): void {
  if (trigger.kind === "manual") return;
  const view = doc.defaultView!;
  if (trigger.kind === "idle") {
    const timeout = trigger.timeoutMs ?? 2000;
    if (typeof view.requestIdleCallback === "function" && typeof view.cancelIdleCallback === "function") {
      const id = view.requestIdleCallback(activate, { timeout });
      register(() => view.cancelIdleCallback(id));
    } else {
      // A conservative timer fallback, not an assertion of browser idleness.
      const id = view.setTimeout(activate, timeout);
      register(() => view.clearTimeout(id));
    }
  } else if (trigger.kind === "visible") {
    if (typeof view.IntersectionObserver === "function") {
      const observer = new view.IntersectionObserver(entries => {
        if (entries.some(entry => entry.target === trigger.target && entry.isIntersecting)) activate();
      }, { rootMargin: trigger.rootMargin ?? "0px" });
      register(() => observer.disconnect());
      observer.observe(trigger.target);
    } else {
      // Do not leave a visible region permanently inert on older browsers.
      const id = view.setTimeout(activate, 0);
      register(() => view.clearTimeout(id));
    }
  } else {
    const { target } = trigger;
    register(() => {
      for (const type of PREWARM_EVENTS) target.removeEventListener(type, activate, true);
    });
    for (const type of PREWARM_EVENTS) target.addEventListener(type, activate, true);
  }
}

function defer<T extends DisposableHydration>(
  doc: Document, options: DeferredHydrationOptions, signal: AbortSignal | undefined,
  parentOwner: OwnerScope | undefined, attach: () => T
): DeferredHydrationHandle<T> {
  validateTrigger(doc, options);
  if (signal?.aborted || parentOwner?.disposed) throw new Error("Deferred hydration already canceled");
  // A lightweight lifecycle owner, not a claimed DOM owner. Parent teardown
  // cancels observers, idle work and pending callbacks even before activation.
  const watcher = parentOwner ? createOwner(parentOwner) : undefined;
  let state: DeferredHydrationState = "pending";
  let error: unknown;
  let result: T | undefined;
  let cancelTrigger: Cancel | undefined;
  const currentState = () => state;

  const clearTrigger = () => {
    const cancel = cancelTrigger;
    cancelTrigger = undefined;
    cancel?.();
  };
  const release = () => {
    try { clearTrigger(); }
    finally {
      signal?.removeEventListener("abort", dispose);
      if (watcher && !watcher.disposed) disposeOwner(watcher);
    }
  };
  function dispose(): void {
    if (state === "disposed") return;
    state = "disposed";
    const previous = result;
    result = undefined;
    try { release(); }
    finally { previous?.dispose(); }
  }
  function fail(cause: unknown): never {
    if (currentState() !== "disposed") state = "failed";
    error = cause;
    try { release(); }
    catch (cleanupError) {
      error = new AggregateError([cause, cleanupError], "Deferred hydration and cleanup failed");
    }
    throw error;
  }

  function hydrateNow(): T {
    if (state === "hydrated" && result) return result;
    if (state === "failed") throw error;
    if (state !== "pending") throw new Error("Deferred hydration is " + state);
    state = "hydrating";
    try {
      clearTrigger();
      if (signal?.aborted || watcher?.disposed) {
        dispose();
        throw new Error("Deferred hydration canceled");
      }
      const attached = attach();
      if (!attached || typeof attached.dispose !== "function")
        throw new TypeError("Hydration attachment must return a disposable handle");
      // The trusted attachment may itself synchronously navigate or dispose its
      // parent; do not retain a result that could have raced with cancellation.
      if (currentState() !== "hydrating" || signal?.aborted || watcher?.disposed) {
        const reason = new Error("Deferred hydration canceled during attachment");
        try { attached.dispose(); }
        catch (cleanupError) { throw new AggregateError([reason, cleanupError], "Canceled hydration cleanup failed"); }
        dispose();
        throw reason;
      }
      result = attached;
      state = "hydrated";
      return attached;
    } catch (cause) { return fail(cause); }
  }
  const activate = () => {
    if (state !== "pending") return;
    try { hydrateNow(); }
    catch (cause) { options.onError?.(cause); }
  };

  try {
    if (watcher) runWithOwner(watcher, () => onCleanup(() => {
      if (state !== "failed") dispose();
    }));
    signal?.addEventListener("abort", dispose, { once: true });
    if (signal?.aborted) {
      dispose();
      return { get state() { return state; }, get error() { return error; }, hydrateNow, dispose };
    }
    installTrigger(doc, options.trigger, activate, cancel => {
      if (state === "pending") cancelTrigger = cancel;
      else cancel();
    });
  } catch (cause) { return fail(cause); }

  return { get state() { return state; }, get error() { return error; }, hydrateNow, dispose };
}

/**
 * Defer a deployment-controlled route's synchronous hydration entry. This
 * creates no extra DOM binder and works with compiler-selected flat or generic
 * entries; stale transitions cannot execute the attachment callback.
 */
export function deferRouteHydration<T extends DisposableHydration>(
  options: DeferredRouteHydrationOptions<T>
): DeferredHydrationHandle<T> {
  const { container, routeId, transaction, attach } = options;
  if (container?.nodeType !== 1 || !transaction || typeof transaction.commit !== "function" ||
      !transaction.signal || routeId !== transaction.routeId || typeof attach !== "function")
    throw new TypeError("Deferred hydration transaction route mismatch");
  if (!transaction.current || transaction.signal.aborted)
    throw new Error("Stale or aborted hydration transaction");
  return defer(container.ownerDocument, options, transaction.signal, options.parentOwner,
    () => transaction.commit(() => attach(transaction.signal)));
}

/**
 * Defer adoption of one app/manifest-verified bounded island. The existing
 * strict marker, match, recovery and owner checks run at activation time.
 */
export function deferOwnedBoundaryHydration(
  options: OwnedBoundaryHydrationOptions, scheduling: DeferredHydrationOptions
): DeferredHydrationHandle<OwnedBoundaryHydrationHandle> {
  const doc = options?.boundary?.start?.ownerDocument;
  if (!doc || typeof options.matches !== "function" || typeof options.attach !== "function")
    throw new TypeError("Invalid deferred boundary callbacks");
  return defer(doc, scheduling, options.signal, options.parentOwner, () => hydrateOwnedBoundary(options));
}
