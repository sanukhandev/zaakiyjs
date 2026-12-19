// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { createOwner, disposeOwner, onCleanup } from "@zaakiyjs/core";
import { createHydrationTransitionCoordinator, deferOwnedBoundaryHydration,
  deferRouteHydration, hydrateRegionRouteWithState, serializeHydrationState } from "../src/client.js";
import type { RegionHydrationPlanV2 } from "../src/client.js";
import type { HydrationEnvelopeV1, TrustedServerBuildManifestV1 } from "../src/protocol.js";

const boundaryId = "a".repeat(32);
const templateDigest = "b".repeat(64);
function boundaryFixture() {
  const container = document.createElement("section");
  const outside = document.createElement("input");
  outside.value = "draft";
  const start = document.createComment("zaakiy-r2:" + boundaryId + ":start");
  const end = document.createComment("zaakiy-r2:" + boundaryId + ":end");
  const button = document.createElement("button");
  button.textContent = "SSR content";
  container.append(outside, start, button, end);
  document.body.append(container);
  return { container, outside, button, boundary: { start, end, boundaryId, templateDigest } };
}

const routeId = "products", buildId = "a".repeat(64), markerId = "b".repeat(32),
  digest = "c".repeat(64), rootId = "d".repeat(32), textId = "e".repeat(32);
const plan: RegionHydrationPlanV2 = {
  schema: "zaakiy.region-hydration/2", routeId, markerId, templateDigest: digest,
  nodes: [{ kind: "element", id: rootId, tag: "button", attrs: [], children: [
    { kind: "data", id: textId, source: "props", path: ["name"] }
  ] }]
};
const manifest: TrustedServerBuildManifestV1 = {
  schema: "zaakiy.render-manifest/1", buildId, irVersion: 1, domAbiVersion: 1,
  routes: { products: { routeId, moduleId: "compiled", sourceDigest: "f".repeat(64) } }
};
const envelope: HydrationEnvelopeV1 = {
  schema: "zaakiy.hydration/1", buildId, routeId, domAbiVersion: 1,
  boundaries: [{ markerId, templateDigest: digest }], payload: null
};
function routeFixture() {
  const root = document.createElement("section");
  root.innerHTML = `<!--zaakiy-h:${markerId}:${digest}--><button><!--zaakiy-d2:${textId}:start-->Amina<!--zaakiy-d2:${textId}:end--></button>`;
  return root;
}

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  vi.useRealTimers();
  document.body.replaceChildren();
});

describe("explicit deferred hydration", () => {
  it("does not inspect or attach a manual boundary until activated; retains identity and focus", () => {
    const { container, button, outside, boundary } = boundaryFixture();
    outside.focus();
    const html = container.innerHTML;
    const matches = vi.fn(() => true), cleanup = vi.fn(), click = vi.fn();
    const attach = vi.fn(() => {
      button.addEventListener("click", click);
      onCleanup(() => { button.removeEventListener("click", click); cleanup(); });
    });
    const deferred = deferOwnedBoundaryHydration({ boundary, matches, attach }, { trigger: { kind: "manual" } });
    expect(deferred.state).toBe("pending");
    expect(matches).not.toHaveBeenCalled();
    button.click();
    expect(click).not.toHaveBeenCalled();
    const handle = deferred.hydrateNow();
    expect(deferred.hydrateNow()).toBe(handle);
    expect(attach).toHaveBeenCalledTimes(1);
    expect(matches).toHaveBeenCalledTimes(1);
    expect(deferred.state).toBe("hydrated");
    expect(container.innerHTML).toBe(html);
    expect(button.parentNode).toBe(container);
    expect(document.activeElement).toBe(outside);
    expect(outside.value).toBe("draft");
    button.click();
    expect(click).toHaveBeenCalledTimes(1);
    deferred.dispose();
    deferred.dispose();
    button.click();
    expect(click).toHaveBeenCalledTimes(1);
    expect(cleanup).toHaveBeenCalledTimes(1);
    expect(deferred.state).toBe("disposed");
  });

  it("activates only once on viewport entry and disconnects observation", () => {
    const { container, button, boundary } = boundaryFixture();
    let notify!: IntersectionObserverCallback;
    const disconnect = vi.fn(), observe = vi.fn();
    const observer = { disconnect, observe } as unknown as IntersectionObserver;
    vi.stubGlobal("IntersectionObserver", vi.fn(function (callback: IntersectionObserverCallback) {
      notify = callback;
      return observer;
    }));
    const attach = vi.fn(), onError = vi.fn();
    const deferred = deferOwnedBoundaryHydration({ boundary, matches: () => true, attach },
      { trigger: { kind: "visible", target: container, rootMargin: "100px" }, onError });
    expect(observe).toHaveBeenCalledWith(container);
    expect(attach).not.toHaveBeenCalled();
    notify([{ target: button, isIntersecting: true } as IntersectionObserverEntry,
      { target: container, isIntersecting: false } as IntersectionObserverEntry], observer);
    expect(deferred.state).toBe("pending");
    notify([{ target: container, isIntersecting: true } as IntersectionObserverEntry], observer);
    notify([{ target: container, isIntersecting: true } as IntersectionObserverEntry], observer);
    expect(deferred.state).toBe("hydrated");
    expect(attach).toHaveBeenCalledTimes(1);
    expect(disconnect).toHaveBeenCalledTimes(1);
    expect(onError).not.toHaveBeenCalled();
    deferred.dispose();
  });

  it("uses requestIdleCallback and cancels it when a navigation supersedes the route", () => {
    const manager = createHydrationTransitionCoordinator();
    const transaction = manager.start(routeId);
    let callback!: IdleRequestCallback;
    const requestIdle = vi.fn((fn: IdleRequestCallback) => { callback = fn; return 42; });
    const cancelIdle = vi.fn();
    vi.stubGlobal("requestIdleCallback", requestIdle);
    vi.stubGlobal("cancelIdleCallback", cancelIdle);
    const attach = vi.fn(() => ({ dispose: vi.fn() }));
    const deferred = deferRouteHydration({
      container: routeFixture(), routeId, transaction, attach,
      trigger: { kind: "idle", timeoutMs: 500 }, onError: vi.fn()
    });
    expect(requestIdle).toHaveBeenCalledWith(expect.any(Function), { timeout: 500 });
    manager.start("next");
    expect(cancelIdle).toHaveBeenCalledWith(42);
    callback({ didTimeout: true, timeRemaining: () => 0 });
    expect(attach).not.toHaveBeenCalled();
    expect(deferred.state).toBe("disposed");
    expect(() => deferred.hydrateNow()).toThrow(/disposed/);
    manager.dispose();
  });

  it("falls back to a cancellable timer on browsers without idle callbacks", () => {
    vi.useFakeTimers();
    vi.stubGlobal("requestIdleCallback", undefined);
    vi.stubGlobal("cancelIdleCallback", undefined);
    const { boundary } = boundaryFixture();
    const attach = vi.fn(), onError = vi.fn();
    const deferred = deferOwnedBoundaryHydration({ boundary, matches: () => true, attach },
      { trigger: { kind: "idle", timeoutMs: 100 }, onError });
    vi.advanceTimersByTime(99);
    expect(attach).not.toHaveBeenCalled();
    vi.advanceTimersByTime(1);
    expect(attach).toHaveBeenCalledTimes(1);
    expect(deferred.state).toBe("hydrated");
    deferred.dispose();
    expect(vi.getTimerCount()).toBe(0);
  });

  it("prewarms on real interaction events without cancellation, replay or duplicate work", () => {
    const { container, button, boundary } = boundaryFixture();
    const click = vi.fn();
    const attach = vi.fn(() => {
      button.addEventListener("click", click);
      onCleanup(() => button.removeEventListener("click", click));
    });
    const deferred = deferOwnedBoundaryHydration({ boundary, matches: () => true, attach },
      { trigger: { kind: "interaction", target: container }, onError: vi.fn() });
    const event = new Event("focusin", { bubbles: true, cancelable: true });
    expect(button.dispatchEvent(event)).toBe(true);
    expect(event.defaultPrevented).toBe(false);
    expect(attach).toHaveBeenCalledTimes(1);
    expect(click).not.toHaveBeenCalled();
    button.click();
    expect(click).toHaveBeenCalledTimes(1);
    button.dispatchEvent(new Event("pointerover", { bubbles: true }));
    expect(attach).toHaveBeenCalledTimes(1);
    deferred.dispose();
    button.click();
    expect(click).toHaveBeenCalledTimes(1);
  });

  it("revalidates current route identity and public state at activation and disposes restored state", () => {
    const root = routeFixture(), button = root.querySelector("button")!;
    const manager = createHydrationTransitionCoordinator();
    const transaction = manager.start(routeId), cleaned = vi.fn(), initialized = vi.fn(() => ({
      read: () => "Amina", disposeState: cleaned
    }));
    const serialized = serializeHydrationState(buildId, routeId, { name: "Amina" });
    const html = root.innerHTML;
    const options = {
      container: root, transaction, routeId,
      attach: () => hydrateRegionRouteWithState(root, plan, envelope, manifest, transaction, serialized, initialized),
      trigger: { kind: "manual" } as const
    };
    expect(() => deferRouteHydration({ ...options, routeId: "wrong" })).toThrow(/route mismatch/);
    const deferred = deferRouteHydration(options);
    expect(initialized).not.toHaveBeenCalled();
    expect(deferred.hydrateNow().root).toBe(button);
    expect(initialized).toHaveBeenCalledTimes(1);
    expect(root.innerHTML).toBe(html);
    manager.start("next");
    expect(cleaned).toHaveBeenCalledTimes(1);
    deferred.dispose();
    expect(cleaned).toHaveBeenCalledTimes(1);
    expect(() => deferRouteHydration(options)).toThrow(/stale/i);
    manager.dispose();
  });

  it("reports automatic mismatches without mutating markup or retrying", () => {
    const { container, button, boundary } = boundaryFixture();
    const onError = vi.fn(), attach = vi.fn();
    const deferred = deferOwnedBoundaryHydration({ boundary, matches: () => false, attach },
      { trigger: { kind: "interaction", target: container }, onError });
    const html = container.innerHTML;
    button.dispatchEvent(new Event("focusin", { bubbles: true }));
    button.dispatchEvent(new Event("pointerover", { bubbles: true }));
    expect(attach).not.toHaveBeenCalled();
    expect(onError).toHaveBeenCalledTimes(1);
    expect(deferred.state).toBe("failed");
    expect(deferred.error).toBeInstanceOf(TypeError);
    expect(container.innerHTML).toBe(html);
    expect(() => deferred.hydrateNow()).toThrow(/mismatch/);
    deferred.dispose();
  });

  it("cancels pending boundary work when its lexical parent disposes", () => {
    const { container, button, boundary } = boundaryFixture();
    const parent = createOwner(), attach = vi.fn();
    const deferred = deferOwnedBoundaryHydration({ boundary, parentOwner: parent, matches: () => true, attach },
      { trigger: { kind: "interaction", target: container }, onError: vi.fn() });
    disposeOwner(parent);
    button.dispatchEvent(new Event("focusin", { bubbles: true }));
    expect(attach).not.toHaveBeenCalled();
    expect(deferred.state).toBe("disposed");
  });

  it("releases an activated boundary owner and reservation on parent disposal", () => {
    const { boundary } = boundaryFixture();
    const parentOwner = createOwner(), cleanup = vi.fn();
    const deferred = deferOwnedBoundaryHydration({ boundary, parentOwner, matches: () => true,
      attach: () => onCleanup(cleanup) }, { trigger: { kind: "manual" } });
    deferred.hydrateNow();
    disposeOwner(parentOwner);
    expect(cleanup).toHaveBeenCalledTimes(1);
    expect(deferred.state).toBe("disposed");
    const next = deferOwnedBoundaryHydration({ boundary, matches: () => true, attach: vi.fn() },
      { trigger: { kind: "manual" } });
    expect(() => next.hydrateNow()).not.toThrow();
    next.dispose();
  });

  it("rejects invalid trigger targets and bounds before scheduling resources", () => {
    const { boundary } = boundaryFixture();
    const attach = vi.fn(), options = { boundary, matches: () => true, attach };
    expect(() => deferOwnedBoundaryHydration(options,
      { trigger: { kind: "idle", timeoutMs: 60001 }, onError: vi.fn() })).toThrow(/timeout/);
    const other = document.implementation.createHTMLDocument().createElement("div");
    expect(() => deferOwnedBoundaryHydration(options,
      { trigger: { kind: "visible", target: other }, onError: vi.fn() })).toThrow(/same document/);
    expect(attach).not.toHaveBeenCalled();
  });

  it("falls back asynchronously when visibility observation is unavailable", () => {
    vi.useFakeTimers();
    vi.stubGlobal("IntersectionObserver", undefined);
    const { container, boundary } = boundaryFixture();
    const attach = vi.fn();
    const deferred = deferOwnedBoundaryHydration({ boundary, matches: () => true, attach },
      { trigger: { kind: "visible", target: container }, onError: vi.fn() });
    expect(attach).not.toHaveBeenCalled();
    vi.runAllTimers();
    expect(deferred.state).toBe("hydrated");
    expect(attach).toHaveBeenCalledTimes(1);
    deferred.dispose();
  });

  it("detects marker tampering after scheduling and before touching the DOM", () => {
    const { container, boundary } = boundaryFixture();
    const attach = vi.fn(), matches = vi.fn(() => true);
    const deferred = deferOwnedBoundaryHydration({ boundary, matches, attach }, { trigger: { kind: "manual" } });
    boundary.start.data = "tampered";
    const html = container.innerHTML;
    expect(() => deferred.hydrateNow()).toThrow(/Invalid trusted/);
    expect(matches).not.toHaveBeenCalled();
    expect(attach).not.toHaveBeenCalled();
    expect(container.innerHTML).toBe(html);
    expect(deferred.state).toBe("failed");
    deferred.dispose();
  });

  it("cancels an idle fallback timer before attachment with an already scheduled signal", () => {
    vi.useFakeTimers();
    vi.stubGlobal("requestIdleCallback", undefined);
    vi.stubGlobal("cancelIdleCallback", undefined);
    const { boundary } = boundaryFixture();
    const controller = new AbortController(), attach = vi.fn();
    const deferred = deferOwnedBoundaryHydration({ boundary, matches: () => true,
      signal: controller.signal, attach }, { trigger: { kind: "idle", timeoutMs: 500 }, onError: vi.fn() });
    controller.abort();
    expect(vi.getTimerCount()).toBe(0);
    vi.advanceTimersByTime(1000);
    expect(attach).not.toHaveBeenCalled();
    expect(deferred.state).toBe("disposed");
  });

  it("disposes a returned handle if attach synchronously supersedes its own transaction", () => {
    const manager = createHydrationTransitionCoordinator(), transaction = manager.start(routeId);
    const dispose = vi.fn();
    const deferred = deferRouteHydration({
      container: routeFixture(), routeId, transaction,
      attach: () => { manager.start("other"); return { dispose }; },
      trigger: { kind: "manual" }
    });
    expect(() => deferred.hydrateNow()).toThrow(/cancel/i);
    expect(dispose).toHaveBeenCalledTimes(1);
    expect(deferred.state).toBe("disposed");
    deferred.dispose();
    expect(dispose).toHaveBeenCalledTimes(1);
    manager.dispose();
  });
});
