// Portals outside any instance that run a script rather than naming their
// destination. Each returns true when it moved the player.
import type { Player } from './player.ts';
import { leaveBreeding } from './breeding.ts';
import { leaveOffice } from '../scripts/carnival.ts';

export const portalScripts: Record<string, (p: Player) => boolean> = {
  tamepig_out2: leaveBreeding,
  mc_out: leaveOffice,
};
