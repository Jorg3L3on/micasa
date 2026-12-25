type ImportDebtRecord = {
  id: number;
  /** False on imports made before the debt change was recorded. */
  debt_recorded: boolean;
  /** The import replaced the debt with the statement's total. */
  debt_synced: boolean;
};

/** Explains, before the user confirms, what undoing this import does. */
export const statementUndoDescription = (
  importId: number,
  imports: ImportDebtRecord[],
): string => {
  const recorded = imports.find((row) => row.id === importId)?.debt_recorded ?? false;
  const newerSync = imports.some((row) => row.id > importId && row.debt_synced);

  const debt = newerSync
    ? 'La deuda de la tarjeta no cambia, porque un estado de cuenta más reciente ya la fijó.'
    : recorded
      ? 'La deuda de la tarjeta vuelve a la que tenía antes de importarlo, contando lo que hayas registrado después.'
      : 'Es una importación antigua y no guardó la deuda anterior: se restan sus gastos, así que revisa la deuda de la tarjeta al terminar.';

  return `Se eliminarán los gastos de este PDF y el registro de la importación (con el archivo, si lo guardaste). ${debt} Los pagos y las cuotas a meses que trajo el PDF se quedan, y esos pagos siguen descontando deuda. Esta acción no se puede deshacer.`;
};
