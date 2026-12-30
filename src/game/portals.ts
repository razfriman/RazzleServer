// Portals outside any instance that run a script rather than naming their
// destination. Each returns true when it moved the player.
import type { Player } from './player.ts';
import { leaveBreeding } from './breeding.ts';
import { leaveOffice } from '../scripts/carnival.ts';
import { CaveOfLife, clocktowerGate, kerobensWatch } from './bosses.ts';
import { publicRoutes } from './routes.ts';
export { scriptedDestinations } from './routes.ts';

export const portalScripts: Record<string, (p: Player) => boolean> = {
  ...publicRoutes,
  tamepig_out2: leaveBreeding,
  mc_out: leaveOffice,
  Populatus00: clocktowerGate,
  hontale_morph: kerobensWatch,
  hontale_morph2: (p) => (p.warp(CaveOfLife.nest, 'st00'), true),
  hontale_out1: (p) => (p.warp(CaveOfLife.squad, 'sp'), true),
  // Ola Ola's towers: the event host decides, so with no event running they stay shut.
  rand_ola: (p) => (p.notice("The event hasn't started yet."), false),
};
