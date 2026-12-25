declare module '*.mjs' {
  const mod: any;
  export default mod;
  export const dims: string[];
  export const labels: Record<string, string>;
  export function makeEngine(players: any[]): any;
  export function makeMixedEngine(players: any[]): any;
  export function runRefereeReview(params: any): any;
  export function normalizeCoachDecision(raw: any, availableSet: Set<number>, playerMap: Map<number, any>): any;
  export function createCoachRegistry(context?: any): any;
  export function buildPlayerProfile(p: any, options?: { isMixed?: boolean }): any;
  export function slotMismatchDetail(p: any, slotIdx: number): { dist: number; cost: number; severe: boolean; primaryMatch: boolean; secondaryMatch: boolean };
}
