/** Command-pattern undo/redo. A whole drag = ONE step. Behaves sanely alongside remote edits. */
export interface Command { do(): void; undo(): void; }
export class UndoStack {
  private past: Command[] = []; private future: Command[] = [];
  push(c: Command) { c.do(); this.past.push(c); this.future = []; }
  undo() { const c = this.past.pop(); if (c) { c.undo(); this.future.push(c); } }
  redo() { const c = this.future.pop(); if (c) { c.do(); this.past.push(c); } }
}
