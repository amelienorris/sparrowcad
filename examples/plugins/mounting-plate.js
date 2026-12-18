// A SparrowCAD plugin: a flat plate with a row of screw holes.
// Install it from Palette → Plugins → Install plugin file.
register({
  name: 'Mounting plate',
  version: '1.0',
  description: 'A flat plate with a row of screw holes, ready to print.',
  actions: [
    {
      id: 'plate',
      title: 'Make a mounting plate',
      inputs: [
        { key: 'width', label: 'Width', type: 'number', default: 80, min: 10, max: 500 },
        { key: 'height', label: 'Height', type: 'number', default: 40, min: 10, max: 500 },
        { key: 'thickness', label: 'Thickness', type: 'number', default: 4, min: 1, max: 50 },
        { key: 'holes', label: 'Holes', type: 'number', default: 3, min: 1, max: 20 },
      ],
      run(b, input) {
        const outline = b.add(b.rectangleSketch('XY', input.width, input.height));
        b.add(b.extrude(outline, input.thickness));
        // Hole centres in a row across the middle, a hole's width from each end.
        let marks = b.sketch('XY');
        const n = Math.round(input.holes);
        const span = input.width - 20;
        for (let i = 0; i < n; i++) {
          const x = n === 1 ? 0 : -span / 2 + (span * i) / (n - 1);
          marks = { ...marks, sketch: b.draw.addPoint(marks.sketch, x, 0).sketch };
        }
        b.add(marks);
        b.add(b.hole(marks));
      },
    },
  ],
});
