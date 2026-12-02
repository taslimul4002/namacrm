export interface AccountSettingsPatch {
  default_currency?: string;
  reply_target_minutes?: number;
}

export type AccountSettingsParseResult =
  | { ok: true; value: AccountSettingsPatch }
  | { ok: false; error: string };

export function parseAccountSettingsPatch(
  input: unknown
): AccountSettingsParseResult {
  if (!input || typeof input !== 'object' || Array.isArray(input)) {
    return { ok: false, error: 'A settings object is required' };
  }

  const body = input as Record<string, unknown>;
  const allowedKeys = new Set(['default_currency', 'reply_target_minutes']);
  if (Object.keys(body).some((key) => !allowedKeys.has(key))) {
    return { ok: false, error: 'Unsupported account setting' };
  }

  const value: AccountSettingsPatch = {};
  if (Object.hasOwn(body, 'default_currency')) {
    if (
      typeof body.default_currency !== 'string' ||
      !/^[A-Z]{3}$/.test(body.default_currency)
    ) {
      return { ok: false, error: 'Currency must be a three-letter uppercase code' };
    }
    value.default_currency = body.default_currency;
  }

  if (Object.hasOwn(body, 'reply_target_minutes')) {
    const minutes = body.reply_target_minutes;
    if (
      typeof minutes !== 'number' ||
      !Number.isSafeInteger(minutes) ||
      minutes < 1 ||
      minutes > 1440
    ) {
      return { ok: false, error: 'Reply target must be an integer from 1 to 1440' };
    }
    value.reply_target_minutes = minutes;
  }

  if (Object.keys(value).length === 0) {
    return { ok: false, error: 'At least one account setting is required' };
  }
  return { ok: true, value };
}
