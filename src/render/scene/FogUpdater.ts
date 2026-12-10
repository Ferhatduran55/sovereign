/** Updates the exploration texture from host-projected visibility or local simulation sensors. */
import type { ClientWorld } from '../../engine/bridge/ClientWorld';
import { armyRecon } from '../../engine/combat/ArmyTemplate';
import type { GeoCore } from '../../engine/map/WorldGenerator';
import type { FogGrid } from './TerrainShader';

export function isEntityCurrentlyVisible(
  fog: FogGrid,
  world: Pick<ClientWorld, 'visibility'>,
  fogEnabled: boolean,
  provinceId: number,
  x: number,
  z: number,
): boolean {
  if (!fogEnabled) return true;
  // A guest's packet visibility is authoritative and may have changed before the interpolated fog
  // texture is refreshed. Check it directly so a badge or pick proxy cannot linger between frames.
  if (world.visibility) return world.visibility.visible.includes(provinceId);
  return fog.isVisible(x, z);
}

export function updateBattleSiegeVisibility(
  fog: FogGrid,
  world: ClientWorld,
  geo: GeoCore | null,
  fogEnabled: boolean,
  battles: ReadonlyMap<number, { group: { visible: boolean }; pick: { visible: boolean } }>,
  sieges: ReadonlyMap<number, { visible: boolean }>,
): void {
  for (const [id, visibility] of battles) {
    const battle = world.battles.get(id);
    const shown = !!battle && isEntityCurrentlyVisible(
      fog, world, fogEnabled, battle.province, battle.x, battle.z,
    );
    visibility.group.visible = shown;
    visibility.pick.visible = shown;
  }
  for (const [id, pick] of sieges) {
    const siege = world.sieges.get(id);
    const province = siege ? geo?.provinces[siege.province] : undefined;
    pick.visible = !!siege && !!province && isEntityCurrentlyVisible(
      fog, world, fogEnabled, siege.province, province.x, province.z,
    );
  }
}

export function updateFogGrid(
  fog: FogGrid,
  geo: GeoCore | null,
  world: ClientWorld,
  fogEnabled: boolean,
  isFriendlyRealm: (realmId: number) => boolean,
): void {
  const sources: { x: number; z: number; r: number }[] = [];
  if (geo && world.ready && !world.visibility) {
    for (const province of geo.provinces) {
      const state = world.provinces[province.id];
      if (!state) continue;
      if (isFriendlyRealm(state.owner) && state.controller >= 0) {
        sources.push({ x: province.x, z: province.z, r: 55 + state.buildings.watchtower * 18 });
      }
    }
    for (const army of world.armies.values()) {
      if (isFriendlyRealm(army.owner)) sources.push({ x: army.x, z: army.z, r: 70 + armyRecon(army) * 55 });
    }
    for (const courier of world.couriers.values()) {
      if (courier.owner === world.playerRealm) sources.push({ x: courier.x, z: courier.z, r: 40 });
    }
  }
  if (geo && world.visibility) {
    fog.updateFromProvinces(geo.raster, world.visibility.visible, world.visibility.explored, !fogEnabled);
  } else {
    fog.update(sources, !fogEnabled);
  }
}
