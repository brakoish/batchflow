# Worker archive and restore

An owner can archive an employee from **Team & Hours → Employees** once they have no active shift. Archive removes the employee from the active roster and from new assignment pickers. Existing shifts, activity, and attribution remain in place. Archived employees remain selectable in historical hours reports. Owners and the signed-in employee cannot be archived.

Archive blocks PIN sign-in and revokes both PIN sessions and linked NextAuth sessions. Restore requires a different, unused four-digit PIN. The previous PIN stays reserved while the employee is archived; it is not accepted at login. Restore does not restore sessions. Existing assignments are retained, so they can become actionable again when the employee returns.

## Rollout notes

- The migration only adds an archive timestamp, indexes, and the PIN session table. Apply it before starting the new code. Stop or replace all old app instances before using archive: old code does not enforce the archive marker and still accepts legacy PIN cookies.
- Existing PIN cookie users must sign in again. The legacy workerId cookie is no longer accepted. New cookies carry opaque, expiring tokens; only their hashes are stored.
- Use a disposable local PostgreSQL database named worker_archive_test to run the opt-in test. Prepare it from the upstream Prisma schema, apply this migration, and run the workerArchive.db.test.ts test with WORKER_ARCHIVE_TEST_DATABASE_URL set to the local database URL.
