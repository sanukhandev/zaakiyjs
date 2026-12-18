// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { createOwner, disposeOwner } from "@zaakiyjs/core";
import {
  bindRoutePrefetch, createMemoryHistory, createRouter, defineRoute,
  NavigationCancelledError, RouteModuleLoadError, RouteNotFoundError, UnsafeNavigationError
} from "../src/index.js";
import type { RouteDefinition, RouteModule } from "../src/index.js";

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (error: unknown) => void;
  const promise = new Promise<T>((yes, no) => { resolve = yes; reject = no; });
  return { promise, resolve, reject };
}
function fixture(routes: readonly RouteDefinition[], base = "/") {
  const owner = createOwner();
  const history = createMemoryHistory(base === "/" ? "/home" : base + "/home");
  const router = createRouter({ routes: [{ id: "home", path: "/home" }, ...routes], history, owner, base });
  return { router, owner, history, dispose: () => disposeOwner(owner) };
}
afterEach(() => { vi.useRealTimers(); });

describe("explicit lazy route prefetch", () => {
  it("warms nested imports in parent-child order without guards, loaders, page setup or state changes", async () => {
    const order: string[] = [];
    const parentImport = vi.fn(async () => { order.push("parent"); return {}; });
    const loader = vi.fn(() => 42);
    const guard = vi.fn(() => true as const);
    const setup = vi.fn();
    const childImport = vi.fn(async () => {
      order.push("child");
      return { loader, adapter: { setup, render: () => ({ node: document.createElement("p") }) } };
    });
    const product = defineRoute({
      id: "item", path: "items/:id", guard, lazy: childImport,
    });
    const f = fixture([{ id: "shop", path: "/shop", lazy: parentImport, children: [product] }], "/app");
    const host = document.createElement("main");
    f.router.attachOutlet(host);
    try {
      await f.router.start();
      const target = { route: product, params: { id: "one" } };
      await f.router.prefetch(target);
      expect(order).toEqual(["parent", "child"]);
      expect(f.router.signals.url.value).toBe("/app/home");
      expect(f.router.signals.status.value).toBe("idle");
      expect(f.router.signals.pending.value).toBeNull();
      expect(f.router.signals.matches.value.map(m => m.route.id)).toEqual(["home"]);
      expect(f.history.entries()).toEqual(["/app/home"]);
      expect(guard).not.toHaveBeenCalled();
      expect(loader).not.toHaveBeenCalled();
      expect(setup).not.toHaveBeenCalled();
      expect(host.children).toHaveLength(0);

      await f.router.navigate(target);
      expect(parentImport).toHaveBeenCalledTimes(1);
      expect(childImport).toHaveBeenCalledTimes(1);
      expect(guard).toHaveBeenCalledTimes(1);
      expect(loader).toHaveBeenCalledTimes(1);
      expect(setup).toHaveBeenCalledTimes(1);
      expect(host.querySelector("p")).not.toBeNull();
    } finally { f.dispose(); }
  });

  it("shares in-flight imports with navigation, independently cancels waiters, and ignores failed speculative imports", async () => {
    const module = deferred<RouteModule>();
    const lazy = vi.fn(() => module.promise);
    const f = fixture([{ id: "slow", path: "/slow", lazy }]);
    try {
      await f.router.start();
      const controller = new AbortController();
      const pending = f.router.prefetch("/slow", { signal: controller.signal });
      const result = expect(pending).rejects.toBeInstanceOf(NavigationCancelledError);
      await vi.waitFor(() => expect(lazy).toHaveBeenCalledTimes(1));
      const navigate = f.router.navigate("/slow");
      controller.abort();
      await result;
      module.resolve({ loader: () => "data" });
      expect((await navigate).status).toBe("committed");
      expect(lazy).toHaveBeenCalledTimes(1);
      expect(f.router.signals.matches.value.at(-1)?.data).toBe("data");
    } finally { f.dispose(); }
  });

  it("retries a failed speculative import, without publishing errors to route status", async () => {
    const lazy = vi.fn<() => Promise<RouteModule>>()
      .mockRejectedValueOnce(new Error("failed download")).mockResolvedValue({ loader: () => 1 });
    const f = fixture([{ id: "retry", path: "/retry", lazy }]);
    try {
      await f.router.start();
      await expect(f.router.prefetch("/retry")).rejects.toBeInstanceOf(RouteModuleLoadError);
      expect(f.router.signals.status.value).toBe("idle");
      expect(f.router.signals.error.value).toBeNull();
      await f.router.navigate("/retry");
      expect(lazy).toHaveBeenCalledTimes(2);
    } finally { f.dispose(); }
  });

  it("rejects unsafe/unmatched targets and pre-aborted requests, and settles when the router disposes", async () => {
    const lazy = vi.fn(() => new Promise<RouteModule>(() => {}));
    const f = fixture([{ id: "slow", path: "/slow", lazy }], "/app");
    await f.router.start();
    try {
      await expect(f.router.prefetch("https://external.example")).rejects.toBeInstanceOf(UnsafeNavigationError);
      await expect(f.router.prefetch("/other")).rejects.toBeInstanceOf(UnsafeNavigationError);
      await expect(f.router.prefetch("/app/missing")).rejects.toBeInstanceOf(RouteNotFoundError);
      const controller = new AbortController();
      controller.abort();
      await expect(f.router.prefetch("/app/slow", { signal: controller.signal })).rejects.toBeInstanceOf(NavigationCancelledError);
      expect(lazy).not.toHaveBeenCalled();
      const pending = f.router.prefetch("/app/slow");
      const rejected = expect(pending).rejects.toMatchObject({ reason: "router-disposed" });
      await vi.waitFor(() => expect(lazy).toHaveBeenCalledTimes(1));
      f.router.dispose();
      await rejected;
    } finally { f.dispose(); }
  });
});

describe("native link intent adapter", () => {
  it("waits for intent, does not intercept navigation, and resolves changed same-origin href", async () => {
    vi.useFakeTimers();
    const first = vi.fn(async () => ({}));
    const next = vi.fn(async () => ({}));
    const f = fixture([{ id: "first", path: "/first", lazy: first }, { id: "next", path: "/next", lazy: next }]);
    const link = document.createElement("a");
    link.href = "/first";
    document.body.appendChild(link);
    try {
      await f.router.start();
      const unbind = bindRoutePrefetch(f.router, link, { owner: f.owner, delayMs: 50 });
      link.dispatchEvent(new Event("pointerenter"));
      await vi.advanceTimersByTimeAsync(20);
      link.dispatchEvent(new Event("pointerleave"));
      await vi.advanceTimersByTimeAsync(100);
      expect(first).not.toHaveBeenCalled();

      link.dispatchEvent(new Event("focus"));
      link.href = "/next";
      await vi.advanceTimersByTimeAsync(50);
      expect(next).toHaveBeenCalledTimes(1);
      expect(first).not.toHaveBeenCalled();
      expect(f.router.signals.url.value).toBe("/home");
      expect(f.history.entries()).toEqual(["/home"]);
      const event = new MouseEvent("click", { cancelable: true });
      // Hash href avoids jsdom external navigation; helper has no click listener.
      link.href = "#clicked";
      link.remove();
      expect(link.dispatchEvent(event)).toBe(true);
      expect(event.defaultPrevented).toBe(false);
      unbind();
      link.href = "/first";
      link.dispatchEvent(new Event("focus"));
      await vi.advanceTimersByTimeAsync(100);
      expect(first).not.toHaveBeenCalled();
    } finally { link.remove(); f.dispose(); }
  });

  it("ignores cross-origin, download and external-target anchors; removes pending work on owner/router disposal", async () => {
    vi.useFakeTimers();
    const lazy = vi.fn(async () => ({}));
    const f = fixture([{ id: "lazy", path: "/lazy", lazy }]);
    const link = document.createElement("a");
    const linkOwner = createOwner(f.owner);
    try {
      await f.router.start();
      bindRoutePrefetch(f.router, link, { owner: linkOwner, trigger: "focus", delayMs: 10 });
      for (const href of ["https://outside.example/lazy", "javascript:void(0)", "#internal"]) {
        link.href = href;
        link.dispatchEvent(new Event("focus"));
        await vi.advanceTimersByTimeAsync(10);
        link.dispatchEvent(new Event("blur"));
      }
      link.href = "/lazy";
      link.target = "_blank";
      link.dispatchEvent(new Event("focus"));
      await vi.advanceTimersByTimeAsync(10);
      link.dispatchEvent(new Event("blur"));
      link.target = "_self";
      link.download = "asset";
      link.dispatchEvent(new Event("focus"));
      await vi.advanceTimersByTimeAsync(10);
      link.dispatchEvent(new Event("blur"));
      link.removeAttribute("download");
      link.dispatchEvent(new Event("pointerenter"));
      await vi.advanceTimersByTimeAsync(10);
      expect(lazy).not.toHaveBeenCalled();
      link.dispatchEvent(new Event("focus"));
      disposeOwner(linkOwner);
      await vi.advanceTimersByTimeAsync(10);
      expect(lazy).not.toHaveBeenCalled();

      const second = document.createElement("a");
      second.href = "/lazy";
      bindRoutePrefetch(f.router, second, { owner: f.owner, delayMs: 10 });
      second.dispatchEvent(new Event("focus"));
      f.router.dispose();
      await vi.advanceTimersByTimeAsync(10);
      expect(lazy).not.toHaveBeenCalled();
      expect(vi.getTimerCount()).toBe(0);
    } finally { f.dispose(); }
  });
});
