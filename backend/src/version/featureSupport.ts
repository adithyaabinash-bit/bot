import type { VersionFeatureFlags } from '../../../shared/types/index.ts';

export interface ParsedVersion {
  raw: string;
  major: number;
  minor: number;
  patch: number;
}

export function parseMinecraftVersion(version: string): ParsedVersion {
  const clean = version.trim().replace(/^[^\d]*/, '');
  const parts = clean.split('.').map((p) => {
    const num = parseInt(p, 10);
    return Number.isFinite(num) ? num : 0;
  });
  return {
    raw: version,
    major: parts[0] ?? 1,
    minor: parts[1] ?? 20,
    patch: parts[2] ?? 0,
  };
}

export function compareVersions(a: string, b: string): number {
  const pa = parseMinecraftVersion(a);
  const pb = parseMinecraftVersion(b);
  if (pa.major !== pb.major) return pa.major - pb.major;
  if (pa.minor !== pb.minor) return pa.minor - pb.minor;
  return pa.patch - pb.patch;
}

export function getVersionFeatures(version: string): {
  features: VersionFeatureFlags;
  minY: number;
  maxY: number;
  warnings: string[];
  unsupportedFeatures: string[];
} {
  const v = parseMinecraftVersion(version);
  const isModernMajor = v.major >= 26 || (v.major === 1 && v.minor >= 13);
  const gte = (minor: number, patch = 0) =>
    v.major > 1 || (v.major === 1 && (v.minor > minor || (v.minor === minor && v.patch >= patch)));

  const features: VersionFeatureFlags = {
    offhandSlot: gte(9),
    newBlockStates: isModernMajor,
    worldHeightExtended: gte(18),
    copperAndDeepslate: gte(17),
    netheriteAndBastions: gte(16),
    signedChat: gte(19),
    modernEntityMetadata: gte(14),
    modernInventoryProtocol: gte(17),
    swimmingPhysics: gte(13),
  };

  const minY = features.worldHeightExtended ? -64 : 0;
  const maxY = features.worldHeightExtended ? 319 : 255;

  const warnings: string[] = [];
  const unsupportedFeatures: string[] = [];

  if (!features.offhandSlot) {
    unsupportedFeatures.push('Offhand slot (requires 1.9+)');
    warnings.push('1.8.x uses legacy combat cooldowns and lacks shield/offhand slot 45.');
  }
  if (!features.newBlockStates) {
    warnings.push('Pre-1.13 flattening: legacy block metadata & IDs active via BlockMapping adapter.');
    unsupportedFeatures.push('1.13+ waterlogging & swim sprint physics');
  }
  if (!features.copperAndDeepslate) {
    unsupportedFeatures.push('Copper ore & deepslate ore variants (requires 1.17+)');
  }
  if (!features.netheriteAndBastions) {
    unsupportedFeatures.push('Ancient debris mining target (requires 1.16+)');
  }
  if (!features.worldHeightExtended) {
    warnings.push('Classic world height (Y 0..255) active.');
  }
  if (features.signedChat) {
    warnings.push('1.19+ signed chat protocol active; server may require secure chat or offline-mode chat.');
  }

  return { features, minY, maxY, warnings, unsupportedFeatures };
}
