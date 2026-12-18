import type { Plugin } from "vite";
import type { StyleConfig } from "@zaakiyjs/styles";
import { zaakiyBundleReport, type ZaakiyBundleReportOptions } from "./bundle-report.js";

/** Implemented build-time features only; no runtime dependencies or hidden transforms. */
export interface ZaakiyProductionOptimization {
  /** Opt in explicitly; absent or false leaves default builds untouched. */
  readonly enabled?: boolean;
  /** Report settings; disabling the report also disables its configured budgets. */
  readonly report?: ZaakiyBundleReportOptions | false;
}

/** Source-compatible with the existing StyleConfig used by zaakiyPlugin({configFile}). */
export interface ZaakiyConfig extends StyleConfig {
  readonly optimization?: ZaakiyProductionOptimization;
}

/**
 * Register with Vite alongside zaakiyPlugin, spreading the returned plugin array.
 * No-op by default; the report plugin applies only to client builds.
 */
export function zaakiyProductionOptimization(config?: ZaakiyProductionOptimization): Plugin[] {
  if (config === undefined) return [];
  if (!config || typeof config !== "object" || Array.isArray(config) ||
      Object.keys(config).some(key => !["enabled", "report"].includes(key)) ||
      (config.enabled !== undefined && typeof config.enabled !== "boolean") ||
      (config.report !== undefined && config.report !== false &&
        (!config.report || typeof config.report !== "object" || Array.isArray(config.report)))) {
    throw new Error("ZV5001: Invalid production optimization configuration.");
  }
  // Validate even disabled configuration so a typo cannot silently remove a budget.
  const report = config.report === false ? undefined : zaakiyBundleReport(config.report);
  return config.enabled === true && report ? [report] : [];
}
