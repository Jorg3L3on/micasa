import { z } from 'zod';

/**
 * Spanish for the messages Zod writes itself. Its defaults are in English and reach
 * the screen through forms and through the `details` of a 400. A message set in a
 * schema always wins. Import this module for its effect; the settings are global.
 */

const TYPE_MESSAGES: Record<string, string> = {
  number: 'Escribe un número válido',
  int: 'Escribe un número entero',
  string: 'Escribe un texto válido',
  boolean: 'Elige sí o no',
  date: 'Selecciona una fecha válida',
};

const FORMAT_MESSAGES: Record<string, string> = {
  email: 'Escribe un correo válido',
  url: 'Escribe un enlace válido',
  date: 'Selecciona una fecha válida',
  datetime: 'Selecciona una fecha válida',
};

const characters = (n: number | bigint) => `${n} ${Number(n) === 1 ? 'carácter' : 'caracteres'}`;

export const zodSpanishMessage: z.core.$ZodErrorMap = (issue) => {
  switch (issue.code) {
    case 'invalid_type':
      return issue.input == null
        ? 'Falta un dato'
        : (TYPE_MESSAGES[issue.expected] ?? 'Dato inválido');
    case 'too_small':
      if (issue.origin === 'string') {
        return Number(issue.minimum) <= 1
          ? 'Falta un dato'
          : `Escribe al menos ${characters(issue.minimum)}`;
      }
      if (issue.origin === 'array' || issue.origin === 'set') {
        return `Elige al menos ${issue.minimum}`;
      }
      return issue.inclusive
        ? `Debe ser ${issue.minimum} o más`
        : `Debe ser mayor a ${issue.minimum}`;
    case 'too_big':
      if (issue.origin === 'string') return `Usa ${characters(issue.maximum)} o menos`;
      if (issue.origin === 'array' || issue.origin === 'set') {
        return `Elige ${issue.maximum} o menos`;
      }
      return issue.inclusive
        ? `Debe ser ${issue.maximum} o menos`
        : `Debe ser menor a ${issue.maximum}`;
    case 'invalid_format':
      return FORMAT_MESSAGES[issue.format] ?? 'Formato inválido';
    case 'invalid_value':
      return `Elige una opción válida: ${issue.values.map(String).join(', ')}`;
    case 'unrecognized_keys':
      return `Datos que no se esperaban: ${issue.keys.join(', ')}`;
    default:
      return 'Dato inválido';
  }
};

z.config({ customError: zodSpanishMessage });
