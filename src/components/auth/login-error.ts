export const WRONG_CREDENTIALS_MESSAGE = 'Correo o contraseña incorrectos.';
export const LOGIN_LIMIT_MESSAGE =
  'Demasiados intentos. Espera 15 minutos e inténtalo de nuevo.';
export const LOGIN_OFFLINE_MESSAGE =
  'No pudimos conectar con el servidor. Revisa tu conexión e inténtalo de nuevo.';
export const LOGIN_FAILED_MESSAGE = 'Algo salió mal. Inténtalo de nuevo.';

/** NextAuth answers `CredentialsSignin` for a bad email or password; anything else is ours. */
export const messageForSignInError = (code: string): string =>
  code === 'CredentialsSignin' ? WRONG_CREDENTIALS_MESSAGE : LOGIN_FAILED_MESSAGE;

/**
 * `signIn` throws in two cases. The attempt limit answers JSON without a `url`,
 * and `new URL(undefined)` fails: every browser names "URL" in that message.
 * A dropped connection fails in `fetch`, with no mention of a URL.
 */
export const messageForThrownSignIn = (error: unknown): string => {
  if (!(error instanceof TypeError)) return LOGIN_FAILED_MESSAGE;
  return /\bURL\b/.test(error.message) ? LOGIN_LIMIT_MESSAGE : LOGIN_OFFLINE_MESSAGE;
};
