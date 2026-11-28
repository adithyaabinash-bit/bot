import type { PluginMetadata } from '../../../shared/types/index.ts';
import { eventBus } from '../events/eventBus.ts';
import { logger } from '../utils/logger.ts';

export interface MineAIPluginDefinition extends PluginMetadata {
  onEnable?: () => void;
  onDisable?: () => void;
}

const DEFAULT_PLUGINS: PluginMetadata[] = [
  {
    id: 'core-navigation',
    name: 'Navigation & Pathfinder',
    version: '2.4.0',
    description: 'A* terrain navigation with mineflayer-pathfinder, lava/cliff hazard policies, door opening, and waypoint streaming.',
    supportedVersions: ['1.8.8', '1.12.2', '1.16.5', '1.18.2', '1.19.4', '1.20.1', '1.20.4', '1.21.1', '1.21.4', '26.1', '26.3'],
    dependencies: [],
    permissions: ['movement.control', 'world.read'],
    enabled: true,
    builtIn: true,
    status: 'active',
  },
  {
    id: 'advanced-mining',
    name: 'Advanced Mining Suite',
    version: '1.9.2',
    description: 'Autonomous ore prospecting, tool matching, lava adjacency safety, surface/branch/cave modes, and chest deposit.',
    supportedVersions: ['1.8.8', '1.12.2', '1.16.5', '1.18.2', '1.19.4', '1.20.1', '1.20.4', '1.21.1', '1.21.4', '26.1', '26.3'],
    dependencies: ['core-navigation'],
    permissions: ['world.dig', 'inventory.manage', 'movement.control'],
    enabled: true,
    builtIn: true,
    status: 'active',
  },
  {
    id: 'advanced-combat',
    name: 'Tactical Combat & Defense',
    version: '1.7.0',
    description: 'Hostile entity detection, version-aware attack cooldowns, armor/weapon selection, retreat thresholds, and player escort.',
    supportedVersions: ['1.8.8', '1.12.2', '1.16.5', '1.18.2', '1.19.4', '1.20.1', '1.20.4', '1.21.1', '1.21.4', '26.1', '26.3'],
    dependencies: ['core-navigation'],
    permissions: ['entity.attack', 'inventory.equip', 'movement.control'],
    enabled: true,
    builtIn: true,
    status: 'active',
  },
  {
    id: 'schematic-builder',
    name: 'Schematic Building Engine',
    version: '1.5.1',
    description: 'Blueprint parser, material inventory verification, bottom-up placement sequencing, verification, and 3D ghost preview.',
    supportedVersions: ['1.12.2', '1.16.5', '1.18.2', '1.19.4', '1.20.1', '1.20.4', '1.21.1', '1.21.4', '26.1', '26.3'],
    dependencies: ['core-navigation'],
    permissions: ['world.place', 'inventory.manage'],
    enabled: true,
    builtIn: true,
    status: 'active',
  },
  {
    id: 'entity-radar',
    name: 'Entity Radar & Telemetry',
    version: '2.1.0',
    description: 'Real-time entity classification, distance/velocity tracking, health extraction, and 2D/3D radar feeds.',
    supportedVersions: ['1.8.8', '1.12.2', '1.16.5', '1.18.2', '1.19.4', '1.20.1', '1.20.4', '1.21.1', '1.21.4', '26.1', '26.3'],
    dependencies: [],
    permissions: ['entity.read'],
    enabled: true,
    builtIn: true,
    status: 'active',
  },
  {
    id: 'farming-automation',
    name: 'Crop Farming & Forestry',
    version: '1.3.4',
    description: 'Mature crop detection, harvesting, and automated tree logging across wood variants.',
    supportedVersions: ['1.12.2', '1.16.5', '1.18.2', '1.19.4', '1.20.1', '1.20.4', '1.21.1', '1.21.4', '26.1', '26.3'],
    dependencies: ['core-navigation'],
    permissions: ['world.dig', 'world.place', 'inventory.manage'],
    enabled: true,
    builtIn: true,
    status: 'active',
  },
  {
    id: 'auto-crafting',
    name: 'Automated Crafting & Smelting',
    version: '1.4.0',
    description: 'Recipe resolution via minecraft-data, nearby crafting table navigation, and furnace fuel/input automation.',
    supportedVersions: ['1.8.8', '1.12.2', '1.16.5', '1.18.2', '1.19.4', '1.20.1', '1.20.4', '1.21.1', '1.21.4', '26.1', '26.3'],
    dependencies: ['core-navigation'],
    permissions: ['inventory.craft', 'world.activate'],
    enabled: true,
    builtIn: true,
    status: 'active',
  },
  {
    id: 'ai-task-planner',
    name: 'Natural-Language AI Planner',
    version: '2.0.0',
    description: 'Server-side Gemini function-calling planner that converts operator commands into validated bot tool sequences.',
    supportedVersions: ['1.8.8', '1.12.2', '1.16.5', '1.18.2', '1.19.4', '1.20.1', '1.20.4', '1.21.1', '1.21.4', '26.1', '26.3'],
    dependencies: ['core-navigation'],
    permissions: ['ai.plan', 'tasks.execute'],
    enabled: true,
    builtIn: true,
    status: 'active',
  },
];

export class PluginManager {
  private plugins = new Map<string, PluginMetadata>();
  private currentServerVersion: string | null = null;

  constructor() {
    for (const plugin of DEFAULT_PLUGINS) {
      this.plugins.set(plugin.id, { ...plugin });
    }
  }

  listPlugins(): PluginMetadata[] {
    return Array.from(this.plugins.values());
  }

  isEnabled(pluginId: string): boolean {
    const p = this.plugins.get(pluginId);
    return Boolean(p && p.enabled && p.status === 'active');
  }

  setServerVersion(version: string | null): void {
    this.currentServerVersion = version;
    for (const plugin of this.plugins.values()) {
      if (!plugin.enabled) {
        plugin.status = 'disabled';
        continue;
      }
      if (version && !this.isVersionCompatible(plugin, version)) {
        plugin.status = 'incompatible';
        plugin.lastError = `Plugin supports [${plugin.supportedVersions.join(', ')}], connected server is ${version}`;
      } else {
        plugin.status = 'active';
        plugin.lastError = undefined;
      }
    }
    this.broadcast();
  }

  setPluginEnabled(pluginId: string, enabled: boolean): PluginMetadata {
    const plugin = this.plugins.get(pluginId);
    if (!plugin) {
      throw new Error(`Plugin "${pluginId}" not found`);
    }

    if (enabled) {
      // Check dependencies
      for (const depId of plugin.dependencies) {
        const dep = this.plugins.get(depId);
        if (!dep || !dep.enabled) {
          throw new Error(`Cannot enable "${plugin.name}": dependency "${depId}" is disabled`);
        }
      }
      plugin.enabled = true;
      plugin.status =
        this.currentServerVersion && !this.isVersionCompatible(plugin, this.currentServerVersion)
          ? 'incompatible'
          : 'active';
      logger.info('Plugins', `Enabled plugin: ${plugin.name}`);
    } else {
      // Prevent disabling if another active plugin depends on it
      for (const other of this.plugins.values()) {
        if (other.enabled && other.dependencies.includes(pluginId)) {
          throw new Error(`Cannot disable "${plugin.name}": active plugin "${other.name}" depends on it`);
        }
      }
      plugin.enabled = false;
      plugin.status = 'disabled';
      logger.info('Plugins', `Disabled plugin: ${plugin.name}`);
    }

    this.broadcast();
    return { ...plugin };
  }

  registerCustomPlugin(meta: Omit<PluginMetadata, 'builtIn' | 'status'>): PluginMetadata {
    if (this.plugins.has(meta.id)) {
      throw new Error(`Plugin ID "${meta.id}" is already registered`);
    }
    const plugin: PluginMetadata = {
      ...meta,
      builtIn: false,
      status: meta.enabled ? 'active' : 'disabled',
    };
    this.plugins.set(plugin.id, plugin);
    this.broadcast();
    return plugin;
  }

  private isVersionCompatible(plugin: PluginMetadata, version: string): boolean {
    const majorMinor = version.split('.').slice(0, 2).join('.');
    return plugin.supportedVersions.some((sv) => sv === '*' || sv === version || sv.startsWith(`${majorMinor}.`) || sv === majorMinor);
  }

  private broadcast(): void {
    eventBus.emitWs({ type: 'plugins_update', payload: this.listPlugins() });
  }
}

export const pluginManager = new PluginManager();
