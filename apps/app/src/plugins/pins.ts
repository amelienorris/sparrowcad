import type { InstalledPlugin } from './host';
import type { PluginAction } from './runtime';

/** A pinned plugin action is kept as "<plugin name>:<action id>". */
export const pinKey = (plugin: string, action: string) => `${plugin}:${action}`;

/** Turns a pin on or off, keeping the order the actions were pinned in. */
export function togglePin(pins: readonly string[], key: string): string[] {
  return pins.includes(key) ? pins.filter((k) => k !== key) : [...pins, key];
}

/**
 * The pinned actions that still exist, in pin order. Pins for a removed
 * plugin or a renamed action are skipped, and come back if it returns.
 */
export function pinnedActions(
  plugins: readonly InstalledPlugin[],
  pins: readonly string[],
): { plugin: InstalledPlugin; action: PluginAction }[] {
  const out: { plugin: InstalledPlugin; action: PluginAction }[] = [];
  for (const key of pins) {
    for (const plugin of plugins) {
      const action = plugin.info.actions.find((a) => pinKey(plugin.info.name, a.id) === key);
      if (action) out.push({ plugin, action });
    }
  }
  return out;
}
