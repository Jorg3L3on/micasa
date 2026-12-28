import { describe, expect, it } from 'vitest';
import type { CategoryOption } from '@/types/catalog';
import { activeChildCount, buildCategoryTree } from './category-tree';

const cat = (id: number, name: string, parentId: number | null = null, active = true) =>
  ({ id, name, parentId, active, sortOrder: 0 }) as CategoryOption;

const all = [
  cat(1, 'Hogar'),
  cat(2, 'Renta', 1),
  cat(3, 'Jardín', 1, false),
  cat(4, 'Comida'),
  cat(5, 'Café', 4),
  cat(6, 'Vieja', null, false),
];

const shape = (query: string, showInactive = false) =>
  buildCategoryTree(all, { query, showInactive }).map(
    ({ root, children }) => `${root.name}: ${children.map((c) => c.name).join(', ')}`,
  );

describe('buildCategoryTree', () => {
  it('hides inactive categories unless asked', () => {
    expect(shape('')).toEqual(['Comida: Café', 'Hogar: Renta']);
    expect(shape('', true)).toEqual(['Comida: Café', 'Hogar: Jardín, Renta', 'Vieja: ']);
  });

  it('keeps the parent of a child that matches, without accents or case', () => {
    expect(shape('CAFE')).toEqual(['Comida: Café']);
    expect(shape('jardin', true)).toEqual(['Hogar: Jardín']);
  });

  it('keeps every child of a parent that matches', () => {
    expect(shape('hogar')).toEqual(['Hogar: Renta']);
    expect(shape('nada')).toEqual([]);
  });
});

it('counts only the active children of a parent', () => {
  expect(activeChildCount(all, all[0])).toBe(1);
  expect(activeChildCount(all, all[1])).toBe(0);
});
