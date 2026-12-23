import { describe, expect, it } from 'vitest';
import { urlBase64ToUint8Array } from './vapid-key';

describe('urlBase64ToUint8Array', () => {
  it('decodes base64url with and without padding', () => {
    expect([...urlBase64ToUint8Array('-_8')]).toEqual([251, 255]);
    expect([...urlBase64ToUint8Array('AQID')]).toEqual([1, 2, 3]);
  });
});
