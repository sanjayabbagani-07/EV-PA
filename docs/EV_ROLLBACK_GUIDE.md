# EV Rollback Guide (Milestone 10)

## 1. Source & Backend Rollback
1. **Baseline Snapshot:** The exact pre-upgrade baseline is `sanjayabbagani-07/EV-PA` commit `515b034a4d12f3f6c568e8631a9c76eea0c23989` (also preserved locally in `EV-PA-baseline-backup` during development).
2. **Database Migrations:**
   - Migrations `001_agent_records.sql` and `002_conversations.sql` are untouched.
   - Migration `003_agent_extensions.sql` only widens the `ev_agent_records.kind` CHECK constraint and adds partial unique indexes (`ev_agent_records_task_idempotency_idx`, `ev_agent_records_schedule_run_idempotency_idx`). Existing rows remain 100% compatible with `515b034`.
   - If rolling back schema completely:
     ```sql
     DROP INDEX IF EXISTS ev_agent_records_task_idempotency_idx;
     DROP INDEX IF EXISTS ev_agent_records_schedule_run_idempotency_idx;
     DELETE FROM ev_agent_schema_migrations WHERE version = 3;
     ```
     (Remove `schedule`/`schedule_run`/`notification`/`audit` rows before restoring the original `CHECK` constraint if needed.)
3. **Backend Service:** Redeploy baseline commit `515b034a4d12f3f6c568e8631a9c76eea0c23989` on Render (`npm ci && npm start`). Existing paired device tokens, owner passphrases, conversations, and memories remain valid.

## 2. Android Application Rollback
- Baseline signed/tracked APK artifact: `build-artifacts/EV-release.apk` (SHA-256: `19ebfc3f24c715dedb8dd20b6feaa2e2f5777cbf31db9ca36ac1ed69043b5f5e`).
- Because `versionCode = 7` and `applicationId = com.evassistant.mobile` were preserved, downgrading over a newer build requires uninstalling first or keeping `versionCode` monotonic on a hotfix revert build:
  ```sh
  adb uninstall com.evassistant.mobile
  adb install build-artifacts/EV-release.apk
  ```
- Re-pair the phone if app data was cleared during uninstall, and revoke the prior device entry in EV Settings.
