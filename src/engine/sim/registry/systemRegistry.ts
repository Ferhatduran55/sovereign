/** Fixed, inspectable order for deterministic simulation systems. */
import { tickArmies, dailyArmies, monthlyArmies } from '../../combat/ArmyManager';
import { tickCombat } from '../../combat/CombatResolver';
import { dailyDiplomacy, monthlyDiplomacy, checkRealmDeath } from '../DiplomacySystem';
import { tickCouriers } from '../CourierSystem';
import { monthlyDynasty, seasonTransition, updateWeather } from '../DynastySystem';
import { dailyEconomy, monthlyEconomy, governorInvestments, recalcRealms } from '../EconomySystem';
import { monthlyTax } from '../TaxSystem';
import { dailySupply, monthlySupply } from '../SupplySystem';
import { dailyGovernance, monthlyGovernance, monthlyDivan } from '../VassalGovernance';
import { tickAI } from '../AISystem';
import { checkVictory } from '../WorldState';
import type { SimContext } from '../WorldState';

export interface SystemDef {
  readonly id: string;
  readonly run: (ctx: SimContext) => void;
}

/** Systems that run on every simulation tick, in the order used by the original worker loop. */
export const TICK_SYSTEMS = [
  { id: 'armies', run: tickArmies },
  { id: 'combat', run: tickCombat },
  { id: 'couriers', run: tickCouriers },
] as const satisfies readonly SystemDef[];

/** Daily order is a balance contract; do not reorder without an ADR and benchmark. */
export const DAILY_SYSTEMS = [
  { id: 'weather', run: updateWeather },
  { id: 'season', run: seasonTransition },
  { id: 'economy', run: dailyEconomy },
  { id: 'supply', run: dailySupply },
  { id: 'governance', run: dailyGovernance },
  { id: 'diplomacy', run: dailyDiplomacy },
  { id: 'armies', run: dailyArmies },
  { id: 'ai', run: tickAI },
  { id: 'victory', run: checkVictory },
] as const satisfies readonly SystemDef[];

/** Monthly order is a balance contract; tax assessment follows ordinary income. */
export const MONTHLY_SYSTEMS = [
  { id: 'economy', run: monthlyEconomy },
  { id: 'tax', run: monthlyTax },
  { id: 'governor-investments', run: governorInvestments },
  { id: 'supply', run: monthlySupply },
  { id: 'governance', run: monthlyGovernance },
  { id: 'divan', run: monthlyDivan },
  { id: 'dynasty', run: monthlyDynasty },
  { id: 'diplomacy', run: monthlyDiplomacy },
  { id: 'armies', run: monthlyArmies },
  { id: 'recalculate-realms', run: recalcRealms },
  { id: 'realm-death', run: checkRealmDeath },
] as const satisfies readonly SystemDef[];

/** Execute the ordered list without introducing a second scheduling policy. */
export function runSystems(ctx: SimContext, systems: readonly SystemDef[]): void {
  for (const system of systems) system.run(ctx);
}
