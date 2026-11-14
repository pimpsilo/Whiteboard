import { defaultStyle, type Board } from '@wb/shared';
/** Demo board: every object type, a frame, a group, connectors, a configured timer. */
export function seedBoard(): Board {
  const s = (o: any) => ({ rotation: 0, parentId: null, style: defaultStyle(), ...o });
  return {
    id: 'demo', name: 'Demo board', classification: 'Company Confidential',
    timer: { durationMs: 300000, endsAt: null, state: 'idle', remainingMs: 300000 },
    shapes: [
      s({ id: 'f1', type: 'frame', x: 100, y: 100, width: 520, height: 320, zIndex: 0, text: 'Retro' }),
      s({ id: 'n1', type: 'sticky', x: 150, y: 180, width: 150, height: 120, zIndex: 1, parentId: 'f1', text: 'What went well' }),
      s({ id: 'v1', type: 'shape', kind: 'vsm_process', x: 700, y: 160, width: 150, height: 100, zIndex: 2, text: 'Assembly' }),
      s({ id: 'd1', type: 'shape', kind: 'db_cylinder', x: 700, y: 300, width: 140, height: 110, zIndex: 3, text: 'Orders DB' }),
      s({ id: 'c1', type: 'connector', x: 0, y: 0, width: 0, height: 0, zIndex: 4,
          from: { shapeId: 'n1', port: 'E' }, to: { shapeId: 'v1', port: 'W' }, routing: 'elbow' }),
    ],
  };
}
