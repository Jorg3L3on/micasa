type NamedIncome = {
  source: string | null;
  templateName: string | null;
  templateSource: string | null;
};

/**
 * Name of an income as the Panel shows it: the scheduled income's name, unless
 * this one was renamed (its source no longer matches the one it was created with).
 */
export const incomeLabel = ({ source, templateName, templateSource }: NamedIncome): string => {
  const renamed = source && source !== templateSource;
  return (renamed ? source : templateName || source) || 'Ingreso';
};
