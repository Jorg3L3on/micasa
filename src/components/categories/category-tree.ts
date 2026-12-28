import type { CategoryOption } from '@/types/catalog';

export type CategoryGroup = {
  root: CategoryOption;
  children: CategoryOption[];
};

export const isActiveCategory = (category: CategoryOption): boolean => category.active ?? true;

const fold = (text: string): string =>
  text
    .normalize('NFD')
    .replace(/\p{Diacritic}/gu, '')
    .toLocaleLowerCase('es-MX')
    .trim();

const byOrder = (a: CategoryOption, b: CategoryOption): number =>
  (a.sortOrder ?? 0) - (b.sortOrder ?? 0) || a.name.localeCompare(b.name, 'es');

/**
 * Parents with their children, in the user's order. A search that hits the
 * parent keeps all its children; one that hits a child keeps only the hits.
 */
export const buildCategoryTree = (
  categories: CategoryOption[],
  { showInactive, query }: { showInactive: boolean; query: string },
): CategoryGroup[] => {
  const visible = showInactive ? categories : categories.filter(isActiveCategory);
  const needle = fold(query);
  const matches = (category: CategoryOption) => fold(category.name).includes(needle);

  return visible
    .filter((category) => category.parentId == null)
    .sort(byOrder)
    .flatMap((root) => {
      const children = visible.filter((c) => c.parentId === root.id).sort(byOrder);
      if (!needle || matches(root)) return [{ root, children }];
      const hits = children.filter(matches);
      return hits.length > 0 ? [{ root, children: hits }] : [];
    });
};

/** Subcategories a parent takes with it when it is turned off. */
export const activeChildCount = (
  categories: CategoryOption[],
  category: CategoryOption,
): number =>
  categories.filter((c) => c.parentId === category.id && isActiveCategory(c)).length;

export const subcategoryCount = (count: number): string =>
  `${count} ${count === 1 ? 'subcategoría' : 'subcategorías'}`;
