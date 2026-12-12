export interface RightsRecord {
  terms: string;
  read: string;
  scope: string;
  attribution: string;
  rateLimit: string;
  recordingPermission: string;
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
export function routesWithoutRights(
  routes: readonly string[],
  records?: readonly RouteRights[],
): string[];
export function googleBooksRefused(
  routes: readonly string[],
  paidPlansActive: boolean | undefined,
): boolean;
export function googleBooksDeploymentRefused(
  routes: readonly string[],
  paidPlansActive: boolean | undefined,
  environment: Record<string, string | undefined>,
): boolean;
export function paidPlansFromEnvironment(
  environment: Record<string, string | undefined>,
): boolean;
export const openLibraryPlaceholder: string;
export function openLibraryContactValid(contact: unknown): boolean;
export function catalogRecordingUnconfirmed(
  routes: readonly string[],
): string[];
export function openLibraryUseUnconfirmed(routes: readonly string[]): boolean;
