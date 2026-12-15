-- ============================================================
-- Lock down the comment-images bucket.
--
-- Found 2026-12-15: with only the site's public (anon) key, anyone could
-- UPLOAD a file to comment-images and DELETE any file in it, post photos
-- included. Tested by uploading and then deleting one text file,
-- avatars/probe-anon.txt (it is gone).
--
-- The bucket holds post/comment photos (2026 site) and, from 2027, player
-- pictures under avatars/ (uploaded from the command centre). After this:
--
--   read      anyone (unchanged: the bucket is public, pictures must load)
--   upload    signed-in accounts only; avatars/ only for an admin
--   replace   admin only
--   delete    admin only
--
-- These are RESTRICTIVE policies. Postgres ANDs them with whatever
-- permissive policies already exist, so this closes the hole without
-- needing to know (or drop) the existing policies' names. It touches only
-- this bucket: every check starts with "bucket_id <> 'comment-images' or".
--
-- Needs public.is_admin() (admin-security.sql). Run it in the Supabase SQL
-- editor, in an empty tab. Re-runnable.
--
-- Nothing either site does needs more than this: the 2026 site already
-- requires sign-in before attaching a photo, and only admins delete
-- comments (which removes the photo).
-- ============================================================

drop policy if exists "comment-images: upload needs sign-in" on storage.objects;
create policy "comment-images: upload needs sign-in"
  on storage.objects as restrictive for insert to public
  with check (bucket_id <> 'comment-images' or auth.role() = 'authenticated');

drop policy if exists "comment-images: avatars are admin-only" on storage.objects;
create policy "comment-images: avatars are admin-only"
  on storage.objects as restrictive for insert to public
  with check (bucket_id <> 'comment-images' or name not like 'avatars/%' or public.is_admin());

drop policy if exists "comment-images: replace is admin-only" on storage.objects;
create policy "comment-images: replace is admin-only"
  on storage.objects as restrictive for update to public
  using (bucket_id <> 'comment-images' or public.is_admin())
  with check (bucket_id <> 'comment-images' or public.is_admin());

drop policy if exists "comment-images: delete is admin-only" on storage.objects;
create policy "comment-images: delete is admin-only"
  on storage.objects as restrictive for delete to public
  using (bucket_id <> 'comment-images' or public.is_admin());

-- ------------------------------------------------------------
-- Did it work? Signed out, with the anon key, this should now fail
-- (403 / "new row violates row-level security policy"):
--
--   curl -X POST "$SUPABASE_URL/storage/v1/object/comment-images/avatars/x.txt" \
--     -H "apikey: $ANON" -H "Authorization: Bearer $ANON" \
--     -H "Content-Type: text/plain" --data x
--
-- And an admin's picture upload in the command centre should still work.
--
-- Still needed: an admin must be able to upload at all. If the existing
-- permissive policies only allow uploads under posts/ or comments/,
-- uploads to avatars/ will fail even for an admin. Then add this one too:
--
--   create policy "comment-images: admins upload avatars"
--     on storage.objects for insert to authenticated
--     with check (bucket_id = 'comment-images' and name like 'avatars/%' and public.is_admin());
-- ------------------------------------------------------------
