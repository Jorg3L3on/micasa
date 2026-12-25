import { describe, expect, it } from 'vitest';
import { statementUndoDescription } from './statement-import-undo';

const row = (id: number, debt_recorded = true, debt_synced = true) => ({ id, debt_recorded, debt_synced });

describe('statementUndoDescription', () => {
  it('says the debt goes back when this is the newest statement', () => {
    expect(statementUndoDescription(2, [row(2), row(1)])).toContain('vuelve a la que tenía');
  });
  it('says the debt stays when a newer statement set it', () => {
    expect(statementUndoDescription(1, [row(2), row(1)])).toContain('no cambia');
  });
  it('ignores a newer import that did not set the debt', () => {
    expect(statementUndoDescription(1, [row(2, true, false), row(1)])).toContain('vuelve a la que tenía');
  });
  it('asks to check the debt for an import made before it was recorded', () => {
    expect(statementUndoDescription(1, [row(1, false, false)])).toContain('revisa la deuda');
  });
});
