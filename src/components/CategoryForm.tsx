'use client';

import { useEffect, useMemo } from 'react';
import { zodResolver } from '@hookform/resolvers/zod';
import { useForm } from 'react-hook-form';
import { CategoryIconPicker } from '@/components/categories/CategoryIconPicker';
import { CategoryLabel } from '@/components/categories/CategoryLabel';
import {
  FormGroupedRow,
  OVERLAY_GROUPED_CARD_CLASS,
  OVERLAY_PRIMARY_BUTTON_CLASS,
  OVERLAY_ROW_INPUT_CLASS,
  OVERLAY_ROW_TRIGGER_CLASS,
  OVERLAY_SECONDARY_BUTTON_CLASS,
  OverlayErrorBanner,
} from '@/components/overlay/overlay-form';
import { ResponsiveOverlay } from '@/components/overlay/responsive-overlay';
import { Button } from '@/components/ui/button';
import { Form, FormControl, FormField, FormItem, FormMessage } from '@/components/ui/form';
import { Input } from '@/components/ui/input';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import {
  CATEGORY_NAME_MAX_LENGTH,
  createCategoryFormSchema,
  type CategoryFormValues,
} from '@/schemas/category.schema';
import type { CategoryOption } from '@/types/catalog';

type CategoryFormProps = {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** Rejects when the save fails; `error` then says why. */
  onSave: (data: CategoryFormValues) => Promise<void>;
  /** Memoize it: a new object resets what the user typed. */
  defaultValues?: CategoryFormValues;
  mode: 'create' | 'edit';
  error?: string | null;
  parentOptions?: CategoryOption[];
  /** Edit only: the current state, and the action that flips it. */
  active?: boolean;
  onToggleActive?: () => void;
};

const EMPTY_VALUES: CategoryFormValues = {
  name: '',
  description: '',
  icon: '',
  parentId: null,
};

const NO_PARENT = 'none';

export default function CategoryForm({
  open,
  onOpenChange,
  onSave,
  defaultValues = EMPTY_VALUES,
  mode,
  error,
  parentOptions = [],
  active,
  onToggleActive,
}: CategoryFormProps) {
  const existingIcon = defaultValues.icon || null;
  const formSchema = useMemo(() => createCategoryFormSchema(existingIcon), [existingIcon]);

  const form = useForm<CategoryFormValues>({
    resolver: zodResolver(formSchema),
    defaultValues,
  });

  useEffect(() => {
    if (open) form.reset(defaultValues);
  }, [open, defaultValues, form]);

  const handleSubmit = async (data: CategoryFormValues) => {
    try {
      await onSave(data);
      onOpenChange(false);
    } catch {
      // The parent shows the reason through `error`; what was typed stays.
    }
  };

  const isSubmitting = form.formState.isSubmitting;
  const isCreate = mode === 'create';

  return (
    <ResponsiveOverlay
      open={open}
      onOpenChange={onOpenChange}
      title={isCreate ? 'Agregar categoría' : 'Editar categoría'}
      description={
        isCreate
          ? 'Nombre, ícono y categoría padre opcional.'
          : 'Actualiza el nombre, ícono o descripción. El padre no se puede cambiar.'
      }
      busy={isSubmitting}
    >
      {({ handleSelectOpenChange }) => (
        <Form {...form}>
          <form
            onSubmit={form.handleSubmit(handleSubmit)}
            className="flex flex-col gap-3"
            noValidate
          >
            <div className={OVERLAY_GROUPED_CARD_CLASS}>
              <FormField
                control={form.control}
                name="name"
                render={({ field }) => (
                  <FormGroupedRow label="Nombre" labelWidth="wide">
                    <FormControl>
                      <Input
                        placeholder="Ej. Mascotas"
                        maxLength={CATEGORY_NAME_MAX_LENGTH}
                        autoCapitalize="sentences"
                        autoComplete="off"
                        className={OVERLAY_ROW_INPUT_CLASS}
                        {...field}
                      />
                    </FormControl>
                  </FormGroupedRow>
                )}
              />
              {isCreate && parentOptions.length > 0 ? (
                <FormField
                  control={form.control}
                  name="parentId"
                  render={({ field }) => (
                    <FormGroupedRow label="Dentro de" labelWidth="wide">
                      <Select
                        value={field.value != null ? String(field.value) : NO_PARENT}
                        onValueChange={(value) =>
                          field.onChange(value === NO_PARENT ? null : Number(value))
                        }
                        onOpenChange={handleSelectOpenChange}
                      >
                        <FormControl>
                          <SelectTrigger
                            aria-label="Categoría padre"
                            className={OVERLAY_ROW_TRIGGER_CLASS}
                          >
                            <SelectValue />
                          </SelectTrigger>
                        </FormControl>
                        <SelectContent>
                          <SelectItem value={NO_PARENT}>Ninguna</SelectItem>
                          {parentOptions.map((parent) => (
                            <SelectItem key={parent.id} value={String(parent.id)}>
                              <CategoryLabel name={parent.name} icon={parent.icon} />
                            </SelectItem>
                          ))}
                        </SelectContent>
                      </Select>
                    </FormGroupedRow>
                  )}
                />
              ) : null}
              <FormField
                control={form.control}
                name="description"
                render={({ field }) => (
                  <FormGroupedRow label="Descripción" labelWidth="wide">
                    <FormControl>
                      <Input
                        placeholder="Opcional"
                        autoCapitalize="sentences"
                        autoComplete="off"
                        className={OVERLAY_ROW_INPUT_CLASS}
                        {...field}
                      />
                    </FormControl>
                  </FormGroupedRow>
                )}
              />
            </div>

            <FormField
              control={form.control}
              name="icon"
              render={({ field }) => (
                <FormItem>
                  <CategoryIconPicker value={field.value ?? ''} onChange={field.onChange} />
                  <FormMessage />
                </FormItem>
              )}
            />

            {error ? <OverlayErrorBanner>{error}</OverlayErrorBanner> : null}

            <Button
              type="submit"
              disabled={isSubmitting}
              aria-busy={isSubmitting}
              className={OVERLAY_PRIMARY_BUTTON_CLASS}
            >
              {isSubmitting ? 'Guardando…' : isCreate ? 'Agregar categoría' : 'Guardar cambios'}
            </Button>
            {!isCreate && onToggleActive ? (
              <Button
                type="button"
                variant="ghost"
                disabled={isSubmitting}
                className={OVERLAY_SECONDARY_BUTTON_CLASS}
                onClick={onToggleActive}
              >
                {active ? 'Desactivar categoría' : 'Activar categoría'}
              </Button>
            ) : null}
          </form>
        </Form>
      )}
    </ResponsiveOverlay>
  );
}
