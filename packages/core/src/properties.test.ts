import { describe, expect, it } from 'vitest';
import {
  CommandBus,
  IDENTITY,
  bomCsv,
  createAssembly,
  createDocument,
  densityOf,
  insertHardware,
  layoutDrawing,
  newId,
  partsList,
  type Component,
} from './index.js';

const noViews = { visible: [], hidden: [] };
const views = { front: noViews, top: noViews, right: noViews, iso: noViews };

function bracketAssembly() {
  const bus = new CommandBus(createAssembly());
  const plate: Component = { id: newId(), name: 'Bracket', part: createDocument('Bracket').part };
  bus.execute({
    type: 'assembly.insert',
    component: plate,
    instance: { id: newId(), name: 'Bracket 1', component: plate.id, placement: IDENTITY },
  });
  for (let i = 0; i < 2; i++)
    bus.execute(
      insertHardware(bus.doc.assembly!, { kind: 'hex-bolt', size: 'M6', length: 20 }).commands,
    );
  return { bus, plate };
}

describe('part properties and BOM', () => {
  it('sets, trims and undoes a part’s properties', () => {
    const bus = new CommandBus(createDocument('Clip'));
    bus.execute({
      type: 'properties.set',
      properties: { number: ' SC-001 ', description: '', material: 'PETG' },
    });
    expect(bus.doc.part.properties).toEqual({ number: 'SC-001', material: 'PETG' });
    bus.execute({ type: 'properties.set', properties: { number: '' } });
    expect(bus.doc.part.properties).toBeUndefined();
    bus.undo();
    expect(bus.doc.part.properties).toEqual({ number: 'SC-001', material: 'PETG' });
    bus.undo();
    expect(bus.doc.part.properties).toBeUndefined();
    expect(densityOf('petg')).toBe(1.27);
    expect(densityOf('Unobtainium')).toBeNull();
  });

  it('fills the parts list, edits a whole assembly in one step, and writes CSV', () => {
    const { bus, plate } = bracketAssembly();
    const bolt = bus.doc.assembly!.components[1]!;
    expect(partsList(bus.doc.assembly!)).toEqual([
      { item: 1, name: 'Bracket', qty: 1 },
      { item: 2, name: 'M6×20 hex bolt', qty: 2, description: 'Hex bolt ISO 4017 M6×20' },
    ]);
    // One batch: every part gets a material, and the bracket a number.
    bus.execute([
      {
        type: 'properties.set',
        component: plate.id,
        properties: { number: 'BR-1', material: 'Aluminium 6061', description: 'Bracket, "wide"' },
      },
      { type: 'properties.set', component: bolt.id, properties: { material: 'Stainless steel' } },
    ]);
    const rows = partsList(bus.doc.assembly!);
    expect(rows[1]).toMatchObject({
      material: 'Stainless steel',
      description: 'Hex bolt ISO 4017 M6×20',
    });
    expect(bomCsv(rows)).toBe(
      'Item,Part number,Name,Description,Material,Qty\r\n' +
        '1,BR-1,Bracket,"Bracket, ""wide""",Aluminium 6061,1\r\n' +
        '2,,M6×20 hex bolt,Hex bolt ISO 4017 M6×20,Stainless steel,2\r\n',
    );
    bus.undo();
    expect(partsList(bus.doc.assembly!)[0]).toEqual({ item: 1, name: 'Bracket', qty: 1 });
    expect(() =>
      bus.execute({ type: 'properties.set', component: 'nope', properties: { number: '1' } }),
    ).toThrow('That part is not in this assembly.');
  });

  it('keeps spreadsheet formulas from running', () => {
    expect(bomCsv([{ item: 1, name: '=HYPERLINK("x")', qty: 1 }])).toContain(
      `"'=HYPERLINK(""x"")"`,
    );
  });

  it('shows part numbers and materials on the drawing’s parts list', () => {
    const sheet = layoutDrawing({
      title: 'Bracket assembly',
      size: 'A3',
      views,
      bom: [
        { item: 1, name: 'Bracket', qty: 1, number: 'BR-1', material: 'Aluminium 6061' },
        { item: 2, name: 'Bolt', qty: 2, description: 'Hex bolt ISO 4017 M6×20' },
      ],
      date: '2026-12-18',
    });
    expect(sheet.texts.map((t) => t.text)).toEqual(
      expect.arrayContaining([
        'PART NO.',
        'DESCRIPTION',
        'MATERIAL',
        'BR-1',
        'Aluminium 6061',
        'Hex bolt ISO 4017 M6×20',
      ]),
    );
  });
});
