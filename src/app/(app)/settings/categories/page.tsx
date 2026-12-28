'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import { Eye, EyeOff, Plus, SearchX, Tags } from 'lucide-react';
import { toast } from 'sonner';
import CategoryForm from '@/components/CategoryForm';
import ConfirmDeleteDialog from '@/components/ConfirmDeleteDialog';
import { CategoryTreeRow } from '@/components/categories/CategoryTreeRow';
import {
  activeChildCount,
  buildCategoryTree,
  isActiveCategory,
  subcategoryCount,
} from '@/components/categories/category-tree';
import { GlassCard } from '@/components/glass/GlassCard';
import { InCardTabs } from '@/components/glass/InCardTabs';
import { PageState } from '@/components/glass/PageState';
import { PanelCardSkeleton } from '@/components/loading/page-skeletons';
import { useFinanceContext } from '@/context/finance-context';
import {
  useRegisterToolbarActions,
  type ToolbarOverflowItem,
} from '@/context/toolbar-actions-context';
import { useIsMobile } from '@/hooks/use-mobile';
import { createCategory, deleteCategory, updateCategory } from '@/lib/api/categories';
import { clientFetchFromApi } from '@/lib/api/client-fetch';
import { PAGE_CREATE_ACTION } from '@/lib/ui/page-create-action';
import type { CategoryFormValues } from '@/schemas/category.schema';
import type { CategoryOption } from '@/types/catalog';

const CATEGORY_KIND_TABS = [
  { value: 'expense', label: 'Gastos' },
  { value: 'income', label: 'Ingresos' },
] as const;

type CategoryKindTab = (typeof CATEGORY_KIND_TABS)[number]['value'];

/** Result of a load, tagged with the list it belongs to so another tab never shows it. */
type LoadResult = { key: string; items: CategoryOption[] | 'failed' };

const messageOf = (err: unknown, fallback: string): string =>
  err instanceof Error && err.message ? err.message : fallback;

export default function CategoriesPage() {
  const { context } = useFinanceContext();
  const isMobile = useIsMobile();
  const [kindTab, setKindTab] = useState<CategoryKindTab>('expense');
  const [result, setResult] = useState<LoadResult | null>(null);
  const [query, setQuery] = useState('');
  const [showInactive, setShowInactive] = useState(false);
  const [expandedIds, setExpandedIds] = useState<ReadonlySet<number>>(new Set());
  const [openSwipeId, setOpenSwipeId] = useState<number | null>(null);

  const [createOpen, setCreateOpen] = useState(false);
  const [editOpen, setEditOpen] = useState(false);
  /** Kept after the sheet closes so its content does not vanish mid-animation. */
  const [selected, setSelected] = useState<CategoryOption | null>(null);
  const [formError, setFormError] = useState<string | null>(null);
  const [pendingDelete, setPendingDelete] = useState<CategoryOption | null>(null);
  const [deleteError, setDeleteError] = useState<string | null>(null);
  const [pendingOff, setPendingOff] = useState<CategoryOption | null>(null);
  const [offError, setOffError] = useState<string | null>(null);

  const isIncomeTab = kindTab === 'income';
  const kindNoun = isIncomeTab ? 'ingresos' : 'gastos';
  const listKey = `${context.type}-${context.id}-${kindTab}`;
  const current = result?.key === listKey ? result.items : null;
  const failed = current === 'failed';
  const categories = useMemo(() => (Array.isArray(current) ? current : []), [current]);

  /** The list stays on screen while it reloads: only a first load shows the skeleton. */
  const load = useCallback(
    () =>
      clientFetchFromApi<CategoryOption[]>(`/api/categories?kind=${kindTab}`, undefined, context).then(
        (items) => setResult({ key: listKey, items }),
        () =>
          setResult((previous) => {
            if (previous?.key === listKey && Array.isArray(previous.items)) return previous;
            return { key: listKey, items: 'failed' };
          }),
      ),
    [context, kindTab, listKey],
  );

  useEffect(() => {
    void load();
  }, [load]);

  const handleRetry = () => {
    setResult(null);
    void load();
  };

  const handleKindChange = (next: CategoryKindTab) => {
    setKindTab(next);
    setQuery('');
    setOpenSwipeId(null);
  };

  const parentOptions = useMemo(
    () => categories.filter((c) => c.parentId == null && isActiveCategory(c)),
    [categories],
  );
  const tree = useMemo(
    () => buildCategoryTree(categories, { showInactive, query }),
    [categories, showInactive, query],
  );
  const searching = query.trim() !== '';
  const visibleCount = tree.reduce((total, group) => total + 1 + group.children.length, 0);

  const editValues = useMemo<CategoryFormValues>(
    () => ({
      name: selected?.name ?? '',
      description: selected?.description ?? '',
      icon: selected?.icon ?? '',
      parentId: selected?.parentId ?? null,
    }),
    [selected],
  );

  const handleCreate = async (data: CategoryFormValues) => {
    setFormError(null);
    try {
      await createCategory(
        {
          name: data.name,
          description: data.description,
          icon: data.icon,
          parentId: data.parentId ?? null,
          kind: isIncomeTab ? 'INCOME' : 'EXPENSE',
        },
        context,
      );
    } catch (err) {
      setFormError(messageOf(err, 'No se pudo agregar la categoría. Inténtalo de nuevo.'));
      throw err;
    }
    // A new subcategory would be hidden inside its folded parent.
    const parentId = data.parentId;
    if (parentId != null) setExpandedIds((prev) => new Set(prev).add(parentId));
    toast.success('Categoría agregada');
    await load();
  };

  const handleEdit = async (data: CategoryFormValues) => {
    if (!selected) return;
    setFormError(null);
    try {
      await updateCategory(
        selected.id,
        { name: data.name, description: data.description, icon: data.icon },
        context,
      );
    } catch (err) {
      setFormError(messageOf(err, 'No se pudo guardar la categoría. Inténtalo de nuevo.'));
      throw err;
    }
    toast.success('Categoría actualizada');
    await load();
  };

  const saveActive = async (category: CategoryOption, active: boolean) => {
    await updateCategory(category.id, { active }, context);
    const leftOff =
      active && categories.some((c) => c.parentId === category.id && !isActiveCategory(c));
    toast.success(
      active
        ? leftOff
          ? 'Categoría activada. Sus subcategorías siguen inactivas.'
          : 'Categoría activada'
        : `Categoría desactivada (ya no aparece al asignar ${kindNoun})`,
    );
    await load();
  };

  const handleToggleActive = async (category: CategoryOption) => {
    setEditOpen(false);
    const active = !isActiveCategory(category);
    if (!active && activeChildCount(categories, category) > 0) {
      setOffError(null);
      setPendingOff(category);
      return;
    }
    try {
      await saveActive(category, active);
    } catch (err) {
      toast.error(messageOf(err, `No se pudo ${active ? 'activar' : 'desactivar'} la categoría.`));
    }
  };

  const handleConfirmOff = async () => {
    if (!pendingOff) return;
    setOffError(null);
    try {
      await saveActive(pendingOff, false);
      setPendingOff(null);
    } catch (err) {
      setOffError(messageOf(err, 'No se pudo desactivar la categoría.'));
    }
  };

  const handleDelete = async () => {
    if (!pendingDelete) return;
    setDeleteError(null);
    try {
      await deleteCategory(pendingDelete.id, context);
      toast.success('Categoría eliminada');
      setPendingDelete(null);
      await load();
    } catch (err) {
      setDeleteError(messageOf(err, 'No se pudo eliminar la categoría.'));
    }
  };

  const openEdit = (category: CategoryOption) => {
    setSelected(category);
    setFormError(null);
    setOpenSwipeId(null);
    setEditOpen(true);
  };

  const openDelete = (category: CategoryOption) => {
    setDeleteError(null);
    setOpenSwipeId(null);
    setPendingDelete(category);
  };

  const openCreate = useCallback(() => {
    setFormError(null);
    setCreateOpen(true);
  }, []);

  const toggleExpanded = (id: number) =>
    setExpandedIds((prev) => {
      const next = new Set(prev);
      if (!next.delete(id)) next.add(id);
      return next;
    });

  const primaryActionIcon = useMemo(() => <Plus data-icon="inline-start" />, []);

  const overflowItems = useMemo<ToolbarOverflowItem[]>(
    () => [
      {
        key: 'toggle-inactive',
        label: showInactive ? 'Ocultar inactivas' : 'Mostrar inactivas',
        onClick: () => setShowInactive((value) => !value),
        icon: showInactive ? (
          <EyeOff className="h-4 w-4 shrink-0" aria-hidden />
        ) : (
          <Eye className="h-4 w-4 shrink-0" aria-hidden />
        ),
      },
    ],
    [showInactive],
  );

  useRegisterToolbarActions({
    search: { value: query, onChange: setQuery, placeholder: 'Buscar categoría' },
    primaryAction: {
      label: PAGE_CREATE_ACTION.category.label,
      onClick: openCreate,
      icon: primaryActionIcon,
    },
    overflow: { items: overflowItems },
  });

  const rowProps = (category: CategoryOption) => ({
    category,
    swipeEnabled: isMobile,
    isSwipeOpen: openSwipeId === category.id,
    onSwipeOpenChange: (open: boolean) => setOpenSwipeId(open ? category.id : null),
    onEdit: () => openEdit(category),
    onToggleActive: () => void handleToggleActive(category),
    onRequestDelete: () => openDelete(category),
  });

  const offCount = pendingOff ? activeChildCount(categories, pendingOff) : 0;

  return (
    <>
      <div className="space-y-5">
        <div className="w-full md:max-w-80">
          <InCardTabs
            label="Tipo de categoría"
            showLabel={false}
            value={kindTab}
            onChange={handleKindChange}
            options={CATEGORY_KIND_TABS}
          />
        </div>

        {failed ? (
          <PageState
            kind="error"
            title={`No pudimos cargar tus categorías de ${kindNoun}`}
            description="Revisa tu conexión e inténtalo de nuevo."
            onRetry={handleRetry}
          />
        ) : current === null ? (
          <div aria-busy="true" aria-label="Cargando categorías">
            <PanelCardSkeleton bodyClassName="h-80" />
          </div>
        ) : tree.length === 0 ? (
          searching ? (
            <PageState
              kind="empty"
              icon={SearchX}
              title="Ninguna categoría coincide"
              action={{ label: 'Limpiar búsqueda', onClick: () => setQuery('') }}
            />
          ) : (
            <PageState
              kind="empty"
              icon={Tags}
              title={`Aún no tienes categorías de ${kindNoun}`}
              description={
                showInactive || categories.length === 0
                  ? 'Agrega la primera para ordenar tus movimientos.'
                  : 'Todas están inactivas. Puedes verlas con “Mostrar inactivas” o agregar una nueva.'
              }
              action={{ label: PAGE_CREATE_ACTION.category.label, onClick: openCreate }}
            />
          )
        ) : (
          <GlassCard
            flush
            icon={Tags}
            title={`Categorías de ${kindNoun}`}
            subtitle={`${visibleCount} ${visibleCount === 1 ? 'categoría' : 'categorías'}${
              showInactive ? ' · incluye inactivas' : ''
            }`}
          >
            <ul className="divide-y divide-border/60 border-t border-border/60">
              {tree.map(({ root, children }) => {
                const expanded = searching || expandedIds.has(root.id);
                return (
                  <li key={root.id}>
                    <CategoryTreeRow
                      {...rowProps(root)}
                      childrenLabel={
                        children.length > 0 ? subcategoryCount(children.length) : undefined
                      }
                      expanded={expanded}
                      onToggleExpanded={
                        children.length > 0 && !searching
                          ? () => toggleExpanded(root.id)
                          : undefined
                      }
                    />
                    {expanded && children.length > 0 ? (
                      <ul className="pb-1.5" aria-label={`Subcategorías de ${root.name}`}>
                        {children.map((child) => (
                          <li key={child.id}>
                            <CategoryTreeRow {...rowProps(child)} isChild />
                          </li>
                        ))}
                      </ul>
                    ) : null}
                  </li>
                );
              })}
            </ul>
          </GlassCard>
        )}

        {isMobile && tree.length > 0 ? (
          <p className="px-1 text-xs leading-relaxed text-muted-foreground">
            Toca una categoría para editarla o desactivarla. Deslízala a la izquierda para
            eliminarla.
          </p>
        ) : null}
      </div>

      <CategoryForm
        open={createOpen}
        onOpenChange={setCreateOpen}
        onSave={handleCreate}
        mode="create"
        parentOptions={parentOptions}
        error={createOpen ? formError : null}
      />

      <CategoryForm
        open={editOpen}
        onOpenChange={setEditOpen}
        onSave={handleEdit}
        mode="edit"
        defaultValues={editValues}
        active={selected ? isActiveCategory(selected) : undefined}
        onToggleActive={selected ? () => void handleToggleActive(selected) : undefined}
        error={editOpen ? formError : null}
      />

      {pendingOff ? (
        <ConfirmDeleteDialog
          open
          onOpenChange={(open) => {
            if (!open) setPendingOff(null);
          }}
          onConfirm={handleConfirmOff}
          title="Desactivar categoría"
          description={`También se ${
            offCount === 1 ? 'desactivará' : 'desactivarán'
          } ${subcategoryCount(offCount)}. Tus movimientos no cambian. Si la activas después, tendrás que activar sus subcategorías una por una.`}
          itemName={pendingOff.name}
          error={offError}
          tone="default"
          confirmLabel="Desactivar"
          loadingLabel="Desactivando…"
        />
      ) : null}

      {pendingDelete ? (
        <ConfirmDeleteDialog
          open
          onOpenChange={(open) => {
            if (!open) setPendingDelete(null);
          }}
          onConfirm={handleDelete}
          title="Eliminar categoría"
          description={
            isIncomeTab
              ? 'Solo se puede eliminar si no tiene subcategorías, ingresos ni plantillas. Si solo quieres ocultarla al asignar, usa Desactivar.'
              : 'Solo se puede eliminar si no tiene subcategorías, gastos, plantillas ni presupuestos. Si solo quieres ocultarla al asignar, usa Desactivar.'
          }
          itemName={pendingDelete.name}
          error={deleteError}
        />
      ) : null}
    </>
  );
}
