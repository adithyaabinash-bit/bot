import minecraftData from 'minecraft-data';
import mineflayer from 'mineflayer';
import type { VersionCompatibilityReport, VersionFeatureSupportLevel } from '../../../shared/types/index.ts';
import { getVersionFeatures, parseMinecraftVersion } from './featureSupport.ts';

export class VersionCompatibilityManager {
  private readonly testedSet: Set<string>;
  private readonly supportedMcDataSet: Set<string>;

  constructor() {
    this.testedSet = new Set(mineflayer.testedVersions ?? []);
    this.supportedMcDataSet = new Set(minecraftData.supportedVersions.pc ?? []);
  }

  checkCompatibility(version: string): VersionCompatibilityReport {
    const clean = version.trim();
    const parsed = parseMinecraftVersion(clean);
    const majorMinor = `${parsed.major}.${parsed.minor}`;

    const mcData = minecraftData(clean) ?? null;
    const isSupportedByMcData = Boolean(mcData) || this.supportedMcDataSet.has(clean);
    const isTestedByMineflayer =
      this.testedSet.has(clean) ||
      Array.from(this.testedSet).some((v) => v.startsWith(`${majorMinor}.`) || v === majorMinor);

    const { features, minY, maxY, warnings, unsupportedFeatures } = getVersionFeatures(clean);

    let supportLevel: VersionFeatureSupportLevel = 'unsupported';
    let notes = '';

    if (isSupportedByMcData && isTestedByMineflayer) {
      supportLevel = 'full';
      notes = `Verified by mineflayer (${clean}) and minecraft-data protocol ${mcData?.version?.version ?? 'unknown'}.`;
    } else if (isSupportedByMcData) {
      supportLevel = 'partial';
      notes = `minecraft-data is available for ${clean}, but this exact release is outside mineflayer's testedVersions list. Some packets may differ.`;
      warnings.push(`Version ${clean} is not in mineflayer.testedVersions; test movement and inventory before autonomous use.`);
    } else {
      supportLevel = 'unsupported';
      notes = `Version ${clean} has no compatible minecraft-data registry installed. Connection may fail or misinterpret block/entity packets.`;
      unsupportedFeatures.push(`Full protocol registry for ${clean}`);
    }

    return {
      version: clean,
      majorMinor,
      protocolVersion: mcData?.version?.version ?? 0,
      isTestedByMineflayer,
      isSupportedByMcData,
      supportLevel,
      minY,
      maxY,
      features,
      warnings,
      unsupportedFeatures,
      notes,
    };
  }

  getCompatibilityMatrix(): VersionCompatibilityReport[] {
    const targetSeries = [
      '1.8.8',
      '1.9.4',
      '1.10.2',
      '1.11.2',
      '1.12.2',
      '1.13.2',
      '1.14.4',
      '1.15.2',
      '1.16.5',
      '1.17.1',
      '1.18.2',
      '1.19.4',
      '1.20.1',
      '1.20.4',
      '1.20.6',
      '1.21.1',
      '1.21.4',
      '1.21.8',
      '26.1',
      '26.3',
    ];
    return targetSeries.map((v) => this.checkCompatibility(v));
  }

  getSelectableVersions(): string[] {
    return ['auto', ...Array.from(this.testedSet)];
  }
}

export const versionManager = new VersionCompatibilityManager();
