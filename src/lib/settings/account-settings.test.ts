import { describe, expect, it } from 'vitest';

import { parseAccountSettingsPatch } from './account-settings';

describe('parseAccountSettingsPatch', () => {
  it('accepts known preferences and rejects unsupported or invalid values', () => {
    expect(
      parseAccountSettingsPatch({
        default_currency: 'EUR',
        reply_target_minutes: 30,
      })
    ).toEqual({
      ok: true,
      value: { default_currency: 'EUR', reply_target_minutes: 30 },
    });

    expect(parseAccountSettingsPatch({ default_currency: 'EURO' }).ok).toBe(false);
    expect(parseAccountSettingsPatch({ reply_target_minutes: 0 }).ok).toBe(false);
    expect(parseAccountSettingsPatch({ account_id: 'another-account' }).ok).toBe(false);
    expect(parseAccountSettingsPatch({}).ok).toBe(false);
  });
});
