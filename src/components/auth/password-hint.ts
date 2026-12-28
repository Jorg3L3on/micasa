import { PASSWORD_MIN_LENGTH } from '@/schemas/auth.schema';

/** Same limit as `registerSchema`. */
export const PASSWORD_MAX_LENGTH = 128;

export type PasswordHint = {
  /** True while the length is valid. */
  met: boolean;
  /** Set when the text is an error by itself, not a hint. */
  tooLong?: boolean;
  text: string;
};

/** Live hint under the signup password: counts what is missing, then confirms. */
export const getPasswordHint = (
  length: number,
  min: number = PASSWORD_MIN_LENGTH,
): PasswordHint => {
  if (length > PASSWORD_MAX_LENGTH) {
    return { met: false, tooLong: true, text: `Máximo ${PASSWORD_MAX_LENGTH} caracteres.` };
  }
  if (length >= min) {
    return { met: true, text: `${min} caracteres o más` };
  }
  if (length <= 0) {
    return { met: false, text: `Mínimo ${min} caracteres.` };
  }
  const missing = min - length;
  return {
    met: false,
    text:
      missing === 1
        ? `Te falta 1 carácter. Mínimo ${min}.`
        : `Te faltan ${missing} caracteres. Mínimo ${min}.`,
  };
};
