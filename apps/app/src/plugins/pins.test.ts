import { describe, expect, it } from 'vitest';
import type { InstalledPlugin } from './host';
import { pinKey, pinnedActions, togglePin } from './pins';

const plugin = (name: string, ...actions: string[]): InstalledPlugin => ({
  id: name,
  source: '',
  info: {
    name,
    version: '1.0.0',
    description: '',
    actions: actions.map((id) => ({ id, title: id.toUpperCase(), inputs: [] })),
  },
});

describe('plugin pins', () => {
  it('toggles a pin and keeps pin order', () => {
    let pins = togglePin([], pinKey('gears', 'spur'));
    pins = togglePin(pins, pinKey('boxes', 'tray'));
    expect(pins).toEqual(['gears:spur', 'boxes:tray']);
    expect(togglePin(pins, 'gears:spur')).toEqual(['boxes:tray']);
  });

  it('lists pinned actions in pin order and skips missing ones', () => {
    const plugins = [plugin('gears', 'spur', 'rack'), plugin('boxes', 'tray')];
    const got = pinnedActions(plugins, ['boxes:tray', 'gone:x', 'gears:rack']);
    expect(got.map((r) => `${r.plugin.info.name}/${r.action.title}`)).toEqual([
      'boxes/TRAY',
      'gears/RACK',
    ]);
  });
});
