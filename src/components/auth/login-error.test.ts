import { describe, expect, it } from 'vitest';
import {
  LOGIN_FAILED_MESSAGE,
  LOGIN_LIMIT_MESSAGE,
  LOGIN_OFFLINE_MESSAGE,
  WRONG_CREDENTIALS_MESSAGE,
  messageForSignInError,
  messageForThrownSignIn,
} from './login-error';

describe('login error messages', () => {
  it('blames the password only when NextAuth says so', () => {
    expect(messageForSignInError('CredentialsSignin')).toBe(WRONG_CREDENTIALS_MESSAGE);
    expect(messageForSignInError('Configuration')).toBe(LOGIN_FAILED_MESSAGE);
  });

  it('reads the attempt limit in every browser', () => {
    for (const message of [
      "Failed to construct 'URL': Invalid URL",
      '"undefined" cannot be parsed as a URL.',
      'URL constructor: undefined is not a valid URL.',
    ]) {
      expect(messageForThrownSignIn(new TypeError(message))).toBe(LOGIN_LIMIT_MESSAGE);
    }
  });

  it('tells a dropped connection apart', () => {
    for (const message of ['Failed to fetch', 'Load failed']) {
      expect(messageForThrownSignIn(new TypeError(message))).toBe(LOGIN_OFFLINE_MESSAGE);
    }
    expect(messageForThrownSignIn(new Error('x'))).toBe(LOGIN_FAILED_MESSAGE);
  });
});
