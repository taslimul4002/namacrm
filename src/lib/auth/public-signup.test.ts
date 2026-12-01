import { describe, expect, it } from 'vitest';

import { isPublicSignupRequest } from './public-signup';

describe('isPublicSignupRequest', () => {
  it('blocks Better Auth sign-up API endpoints', () => {
    expect(
      isPublicSignupRequest(
        new Request('https://crm.example.com/api/auth/sign-up/email', {
          method: 'POST',
        })
      )
    ).toBe(true);
  });

  it('blocks sign-up routes regardless of configured auth prefix', () => {
    expect(
      isPublicSignupRequest(
        new Request('https://crm.example.com/auth/sign-up/social', {
          method: 'POST',
        })
      )
    ).toBe(true);
  });

  it('does not block login or non-mutating requests', () => {
    expect(
      isPublicSignupRequest(
        new Request('https://crm.example.com/api/auth/sign-in/email', {
          method: 'POST',
        })
      )
    ).toBe(false);
    expect(
      isPublicSignupRequest(
        new Request('https://crm.example.com/api/auth/sign-up/email')
      )
    ).toBe(false);
  });
});
