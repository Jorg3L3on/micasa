import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import '@/lib/zod-spanish';

const messageOf = (schema: z.ZodType, value: unknown) =>
  schema.safeParse(value).error?.issues[0]?.message;

describe('Zod messages in Spanish', () => {
  it.each([
    ['a missing value', z.string(), undefined, 'Falta un dato'],
    ['an emptied amount field', z.number(), Number.NaN, 'Escribe un número válido'],
    ['a number with decimals', z.number().int(), 1.5, 'Escribe un número entero'],
    ['zero where it must be above', z.number().positive(), 0, 'Debe ser mayor a 0'],
    ['a number over the limit', z.number().max(31), 32, 'Debe ser 31 o menos'],
    ['an empty text', z.string().min(1), '', 'Falta un dato'],
    ['a long text', z.string().max(5), 'abcdef', 'Usa 5 caracteres o menos'],
    ['an empty list', z.array(z.string()).min(1), [], 'Elige al menos 1'],
    ['a bad email', z.email(), 'x', 'Escribe un correo válido'],
    ['an unknown option', z.enum(['a', 'b']), 'c', 'Elige una opción válida'],
    ['a missing option', z.enum(['a', 'b']), undefined, 'Falta un dato'],
    ['an unknown key', z.strictObject({}), { x: 1 }, 'Datos que no se esperaban: x'],
  ])('%s', (_name, schema, value, expected) => {
    expect(messageOf(schema, value)).toBe(expected);
  });

  it('keeps the message written in the schema', () => {
    expect(messageOf(z.number().min(1, 'Escribe el monto'), 0)).toBe('Escribe el monto');
  });
});
