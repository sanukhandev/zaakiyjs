/** Native, owner-scoped ZaakiyJS routing. No browser globals at import. */
export { defineRoute, definePageAdapter, RouteConfigurationError, RouteNotFoundError, RouteModuleLoadError, RouteLoaderError, NavigationDeniedError,
  NavigationCancelledError, RedirectLoopError, UnsafeNavigationError } from "./types.js";
export type {
  RouteParams, RouteContext, RouteGuard, GuardDecision, RouteLoader, PageView,
  PageAdapterContext, PageAdapter, RouteModule, RouteDefinition, DefinedRoute,
  RouteTarget, RouteMatch, NavigationStatus, CancellationReason, NavigationResult,
  NavigationOptions, RoutePrefetchOptions, RouterSignals, HistoryAdapter, RouterOptions,
  NavigationServices, ReadonlySearchParams
} from "./types.js";
export { compileRoutes, matchRoutes, buildRoutePath } from "./match.js";
export type { RouteTable } from "./match.js";
export { createMemoryHistory, createBrowserHistory } from "./history.js";
export { createBrowserRestoration } from "./restoration.js";
export type { BrowserRestorationOptions, RestorationContext } from "./restoration.js";
export { Router, createRouter } from "./router.js";
export { bindRoutePrefetch } from "./prefetch.js";
export type { LinkPrefetchOptions } from "./prefetch.js";
