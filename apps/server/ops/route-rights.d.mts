export interface RightsRecord {
  terms: string;
  read: string;
  scope: string;
  attribution: string;
  rateLimit: string;
  recordingPermission: string;
  userAgentContact?: true;
  status: RightsStatus;
}
export interface RightsStatus {
  use: "confirmed" | "unconfirmed";
  recording: "confirmed" | "unconfirmed" | "live-only";
}
export interface RouteRights {
  route: string;
  kind: "source" | "ai";
  provider?: string;
  issue: number;
  rights: RightsRecord | null;
}
export const routeRights: readonly RouteRights[];
export const aiEnvironment: readonly string[];
export function completeRights(rights: unknown): boolean;
export function sourceSetting(route: string): string;
export function enabledRoutes(
  environment: Record<string, string | undefined>,
): string[];
export function routesWithoutRights(routes: readonly string[]): string[];
export const freeLaunchRouteNames: Readonly<Record<string, string>>;
export const freeLaunchRoutes: readonly string[];
export function paidPlansRefused(
  routes: readonly string[],
  paidPlansActive: boolean | undefined,
): string[];
export function paidPlansDeploymentRefused(
  routes: readonly string[],
  paidPlansActive: boolean | undefined,
  environment: Record<string, string | undefined>,
): string[];
export function paidPlansFromEnvironment(
  environment: Record<string, string | undefined>,
): boolean;
export function routesWithoutRecordingPermission(
  routes: readonly string[],
): string[];
export function openLibraryUseUnconfirmed(routes: readonly string[]): boolean;
export const contactPlaceholder: string;
export function contactValid(contact: unknown): boolean;
export function routesNeedingContact(routes: readonly string[]): string[];
export function contactRefused(
  routes: readonly string[],
  environment: Record<string, string | undefined>,
): boolean;
