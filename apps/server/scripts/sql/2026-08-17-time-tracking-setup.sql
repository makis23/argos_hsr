-- apps/server/scripts/sql/2026-08-17-time-tracking-setup.sql
--
-- Data setup for time tracking: the StatBid entity, entity classifications,
-- module registration and permission grants.
--
-- Needs INSERT and UPDATE, so run with the application credentials — the
-- scoped DDL account deliberately has neither.
--
-- Instance-independent by design. Nothing here hardcodes a record_id or a
-- module id, because those are AUTO_INCREMENT values that differ between the
-- development and production databases. Rows are matched on their unique
-- business keys instead: clients.id and module.slug.
--
-- Every statement is idempotent. Re-running changes nothing and adds nobody
-- twice, so it is safe to run again later to pick up new accounts.

-- ===========================================================================
-- 1. Create StatBid as a client record
-- ===========================================================================
-- Poolaroo already exists as a client row; StatBid does not. Internal time and
-- all paid leave are recorded against StatBid, and 26 of the 38 legacy Harvest
-- mapping rules are scoped statbid_internal, so the row is required before any
-- of that can be entered.
--
-- status = 'Inactive' is deliberate. Five existing queries select
-- FROM clients WHERE status = 'Active' — SEM reality-check, both portfolio
-- services, and the shared client filter. An Active StatBid row would appear as
-- a client in production dropdowns and reports. The time module selects
-- internal entities by entity_type, not status, so Inactive costs it nothing.
--
-- entity_type is set here rather than in a follow-up UPDATE, so the row is
-- never briefly misclassified as external.

INSERT INTO clients (id, name, status, business_type, entity_type, include_in_alerts)
SELECT 'statbid', 'StatBid', 'Inactive', NULL, 'internal', 0
  FROM DUAL
 WHERE NOT EXISTS (SELECT 1 FROM clients WHERE id = 'statbid');


-- ===========================================================================
-- 2. Classify the internal entities
-- ===========================================================================
-- Matched on clients.id, the UNIQUE business identifier, so at most one row is
-- touched and the statement is portable between instances. Every other client
-- keeps the 'external' default until BA-6 is confirmed.
--
--   id '1440'    Poolaroo -> lab       (a nonbillable StatBid lab)
--   id 'statbid' StatBid  -> internal  (already set above; guarded for re-runs)

UPDATE clients SET entity_type = 'lab'
 WHERE id = '1440' AND entity_type <> 'lab';

UPDATE clients SET entity_type = 'internal'
 WHERE id = 'statbid' AND entity_type <> 'internal';


-- ===========================================================================
-- 3. Register the module
-- ===========================================================================
-- `slug` is what the code matches on: checkModulePermission('time', ...) on the
-- server and moduleRegistry on the client. Nothing hardcodes the numeric id, so
-- AUTO_INCREMENT assigns it.
--
-- The four colour columns use the brand blue from the design system (#346ED9).
-- Every existing module except Clients still carries the table's placeholder
-- defaults of ff0000/00ff00, so these appear unused — brand blue is simply a
-- better default than red.

INSERT INTO module (name, slug, color_dark_primary, color_dark_secondary,
                    color_light_primary, color_light_secondary)
SELECT 'Time Tracking', 'time', '346ED9', '5B8AE6', '346ED9', '1E4FA8'
  FROM DUAL
 WHERE NOT EXISTS (SELECT 1 FROM module WHERE slug = 'time');


-- ===========================================================================
-- 4. Grant access to internal staff, admin to the time/finance admins
-- ===========================================================================
-- Expressed as a rule over email domain rather than a list of user ids, so it
-- documents the intent and can be re-run when someone joins.
--
-- Included: every @statbid.com and @poolaroo.com account. Poolaroo staff are
-- included deliberately — Roy and Dieter logged 1,293 and 1,233 hours
-- respectively in Harvest, so they are time-tracking users.
--
-- Excluded, and why:
--   ssintala@windsorplywood.com  client-side reports user, not staff
--   rguzman2e@gmail.com          external collaborator; duplicate of ruben@statbid.com
--   rguzman3e@gmail.com          same
--   shiny@statbid.com            appears to be a service account, not a person
--
-- permission_admin goes to the four time/finance admins. Saira Tehmin runs
-- payment preparation and is named in TS-08 and AC-9.

INSERT INTO module_user_rel (module_id, user_id, permission_access, permission_admin)
SELECT m.id,
       u.id,
       1,
       CASE WHEN u.email IN ('andrew@statbid.com',
                             'shilo@statbid.com',
                             'jeff@statbid.com',
                             'saira@statbid.com')
            THEN 1 ELSE 0 END
  FROM user u
  CROSS JOIN module m
 WHERE m.slug = 'time'
   AND (u.email LIKE '%@statbid.com' OR u.email LIKE '%@poolaroo.com')
   AND u.email <> 'shiny@statbid.com'
ON DUPLICATE KEY UPDATE
  permission_access = VALUES(permission_access),
  permission_admin  = VALUES(permission_admin);
