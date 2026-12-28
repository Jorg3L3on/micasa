import { z } from 'zod';
import { validateCategoryIconInput } from '@/lib/category-icons';
import { requiredStringSchema, optionalStringSchema } from './common.schema';

export const categoryKindSchema = z.enum(['EXPENSE', 'INCOME']);

const categoryIconSchema = (existingIcon: string | null = null) =>
  z
    .string()
    .optional()
    .superRefine((value, ctx) => {
      const result = validateCategoryIconInput(value, existingIcon);
      if (!result.ok) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message: result.message,
        });
      }
    });

export const CATEGORY_NAME_MAX_LENGTH = 100;

const CATEGORY_NAME_TOO_LONG = `El nombre no puede tener más de ${CATEGORY_NAME_MAX_LENGTH} caracteres`;

const categoryNameSchema = requiredStringSchema.max(
  CATEGORY_NAME_MAX_LENGTH,
  CATEGORY_NAME_TOO_LONG,
);

// Category schemas
export const createCategorySchema = z.object({
  name: categoryNameSchema,
  description: optionalStringSchema,
  icon: z
    .string()
    .optional()
    .superRefine((value, ctx) => {
      const result = validateCategoryIconInput(value, null);
      if (!result.ok) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message: result.message,
        });
      }
    }),
  parentId: z.number().int().positive().nullable().optional(),
  kind: categoryKindSchema.optional().default('EXPENSE'),
});

export const updateCategorySchema = z.object({
  name: categoryNameSchema.optional(),
  description: optionalStringSchema,
  icon: z.string().optional(),
  active: z.boolean().optional(),
});

export const createCategoryFormSchema = (existingIcon: string | null = null) =>
  z.object({
    name: categoryNameSchema,
    description: z.string().optional(),
    icon: categoryIconSchema(existingIcon),
    parentId: z.number().int().positive().nullable().optional(),
    kind: categoryKindSchema.optional(),
  });

export const categorySchema = createCategoryFormSchema();

// Type exports
export type CreateCategoryInput = z.infer<typeof createCategorySchema>;
export type UpdateCategoryInput = z.infer<typeof updateCategorySchema>;
export type CategoryFormValues = z.infer<typeof categorySchema>;
export type CategoryKindValue = z.infer<typeof categoryKindSchema>;
