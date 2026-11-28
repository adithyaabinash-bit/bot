import minecraftData from 'minecraft-data';
import { getVersionFeatures } from './featureSupport.ts';

export interface InventorySlotLayout {
  helmet: number;
  chestplate: number;
  leggings: number;
  boots: number;
  offhand: number | null;
  inventoryStart: number;
  inventoryEnd: number;
  hotbarStart: number;
  hotbarEnd: number;
}

export class ProtocolAdapter {
  public readonly version: string;
  public readonly protocolVersion: number;
  public readonly slotLayout: InventorySlotLayout;
  public readonly hasOffhand: boolean;
  public readonly hasSwimPhysics: boolean;

  constructor(version: string) {
    this.version = version;
    const data = minecraftData(version);
    this.protocolVersion = data?.version?.version ?? 0;
    const { features } = getVersionFeatures(version);
    this.hasOffhand = features.offhandSlot;
    this.hasSwimPhysics = features.swimmingPhysics;

    // Standard Minecraft Player Window slot layout across 1.8 - 1.21+
    this.slotLayout = {
      helmet: 5,
      chestplate: 6,
      leggings: 7,
      boots: 8,
      offhand: features.offhandSlot ? 45 : null,
      inventoryStart: 9,
      inventoryEnd: 44,
      hotbarStart: 36,
      hotbarEnd: 44,
    };
  }

  getPhysicsProfile(): {
    supportsSwimSprint: boolean;
    supportsElytra: boolean;
    knockbackSprintReset: boolean;
    attackCooldownMs: number;
  } {
    return {
      supportsSwimSprint: this.hasSwimPhysics,
      supportsElytra: this.hasOffhand,
      knockbackSprintReset: true,
      attackCooldownMs: this.hasOffhand ? 625 : 250, // 1.9+ combat cooldown vs 1.8 fast swing
    };
  }
}
