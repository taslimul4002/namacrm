-- Run against an isolated database after migrations 0001-0012.
-- The invoking role must be able to SET ROLE to wacrm_auth.

\set ON_ERROR_STOP on

BEGIN;
SET LOCAL ROLE wacrm_auth;

DO $$
DECLARE
  v_user_id UUID;
  v_account_id UUID;
  v_session_id UUID;
  v_verification_id UUID;
BEGIN
  INSERT INTO app.users (email, name)
  VALUES (gen_random_uuid()::text || '@example.test', 'Auth ID test')
  RETURNING id INTO v_user_id;

  INSERT INTO app.auth_accounts ("accountId", "providerId", "userId")
  VALUES (v_user_id::text, 'credential', v_user_id)
  RETURNING id INTO v_account_id;

  INSERT INTO app.auth_sessions ("expiresAt", token, "userId")
  VALUES (now() + interval '1 hour', gen_random_uuid()::text, v_user_id)
  RETURNING id INTO v_session_id;

  INSERT INTO app.auth_verifications (identifier, value, "expiresAt")
  VALUES (gen_random_uuid()::text, 'test', now() + interval '1 hour')
  RETURNING id INTO v_verification_id;

  IF v_user_id IS NULL OR v_account_id IS NULL
     OR v_session_id IS NULL OR v_verification_id IS NULL THEN
    RAISE EXCEPTION 'authentication ID was not generated';
  END IF;
END
$$;

ROLLBACK;
