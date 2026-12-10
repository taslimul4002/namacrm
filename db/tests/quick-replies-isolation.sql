-- Run only against an isolated database after migrations 0001-0011.
\set ON_ERROR_STOP on

BEGIN;
SET LOCAL ROLE wacrm_migrator;

INSERT INTO app.users (id, email, name) VALUES
  ('00000000-0000-0000-0000-000000000a01', 'quick-owner-a@example.test', 'Owner A'),
  ('00000000-0000-0000-0000-000000000a02', 'quick-owner-b@example.test', 'Owner B'),
  ('00000000-0000-0000-0000-000000000a03', 'quick-viewer@example.test', 'Viewer A'),
  ('00000000-0000-0000-0000-000000000a04', 'quick-agent@example.test', 'Agent A');
INSERT INTO app.accounts (id, name, owner_user_id) VALUES
  ('10000000-0000-0000-0000-000000000a01', 'Account A', '00000000-0000-0000-0000-000000000a01'),
  ('10000000-0000-0000-0000-000000000a02', 'Account B', '00000000-0000-0000-0000-000000000a02');
INSERT INTO app.account_memberships (account_id, user_id, role) VALUES
  ('10000000-0000-0000-0000-000000000a01', '00000000-0000-0000-0000-000000000a01', 'owner'),
  ('10000000-0000-0000-0000-000000000a01', '00000000-0000-0000-0000-000000000a03', 'viewer'),
  ('10000000-0000-0000-0000-000000000a01', '00000000-0000-0000-0000-000000000a04', 'agent'),
  ('10000000-0000-0000-0000-000000000a02', '00000000-0000-0000-0000-000000000a02', 'owner');
INSERT INTO app.quick_replies (id, account_id, user_id, title, content_text) VALUES
  ('20000000-0000-0000-0000-000000000a01', '10000000-0000-0000-0000-000000000a01', '00000000-0000-0000-0000-000000000a01', 'A', 'Hello'),
  ('20000000-0000-0000-0000-000000000a02', '10000000-0000-0000-0000-000000000a02', '00000000-0000-0000-0000-000000000a02', 'B', 'Hello');

SET LOCAL ROLE wacrm_app;
SELECT app.set_tenant_context('00000000-0000-0000-0000-000000000a03', '10000000-0000-0000-0000-000000000a01');
DO $$
DECLARE affected INTEGER;
BEGIN
  IF (SELECT count(*) FROM app.quick_replies) <> 1 THEN
    RAISE EXCEPTION 'viewer saw quick replies from another account';
  END IF;
  UPDATE app.quick_replies SET title = 'forbidden';
  GET DIAGNOSTICS affected = ROW_COUNT;
  IF affected <> 0 THEN RAISE EXCEPTION 'viewer updated quick replies'; END IF;
  BEGIN
    INSERT INTO app.quick_replies (account_id, user_id, title, content_text)
    VALUES (app.current_account_id(), app.current_user_id(), 'forbidden', 'text');
    RAISE EXCEPTION 'viewer inserted a quick reply';
  EXCEPTION WHEN insufficient_privilege THEN NULL;
  END;
END
$$;

SELECT app.set_tenant_context('00000000-0000-0000-0000-000000000a04', '10000000-0000-0000-0000-000000000a01');
DO $$
DECLARE affected INTEGER;
BEGIN
  UPDATE app.quick_replies SET title = 'updated'
  WHERE id = '20000000-0000-0000-0000-000000000a01';
  GET DIAGNOSTICS affected = ROW_COUNT;
  IF affected <> 1 THEN RAISE EXCEPTION 'agent could not update a reply'; END IF;
  DELETE FROM app.quick_replies WHERE id = '20000000-0000-0000-0000-000000000a02';
  GET DIAGNOSTICS affected = ROW_COUNT;
  IF affected <> 0 THEN RAISE EXCEPTION 'agent deleted another account reply'; END IF;
  BEGIN
    INSERT INTO app.quick_replies (account_id, user_id, title, content_text)
    VALUES (app.current_account_id(), '00000000-0000-0000-0000-000000000a01', 'spoofed', 'text');
    RAISE EXCEPTION 'agent spoofed the author';
  EXCEPTION WHEN insufficient_privilege THEN NULL;
  END;
  INSERT INTO app.quick_replies (account_id, user_id, title, content_text)
  VALUES (app.current_account_id(), app.current_user_id(), 'agent', 'text');
END
$$;
ROLLBACK;
