-- Migration: Create model_sync_logs table
-- Description: Stores one audit log row per weekly NVIDIA model auto-sync run.
-- Backend / GitHub Actions only (service_role access only; locked down for public repo safety).

CREATE TABLE IF NOT EXISTS public.model_sync_logs (
  id                         uuid        PRIMARY KEY DEFAULT gen_random_uuid(),
  run_at                     timestamptz NOT NULL DEFAULT now(),
  trigger_source             text        NOT NULL DEFAULT 'github_actions'
                               CHECK (trigger_source IN ('github_actions', 'manual', 'local')),
  dry_run                    boolean     NOT NULL DEFAULT false,
  status                     text        NOT NULL
                               CHECK (status IN ('success', 'partial', 'failed')),
  total_nvidia_models        integer     NOT NULL DEFAULT 0,
  existing_db_models         integer     NOT NULL DEFAULT 0,
  missing_candidates         integer     NOT NULL DEFAULT 0,
  added_count                integer     NOT NULL DEFAULT 0,
  skipped_non_chat_count     integer     NOT NULL DEFAULT 0,
  skipped_failed_probe_count integer     NOT NULL DEFAULT 0,
  skipped_incomplete_count   integer     NOT NULL DEFAULT 0,
  duration_ms                integer     NOT NULL DEFAULT 0,
  added_models               jsonb       NOT NULL DEFAULT '[]'::jsonb,
  skipped_models             jsonb       NOT NULL DEFAULT '[]'::jsonb,
  error_message              text        NULL,
  created_at                 timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_model_sync_logs_run_at
  ON public.model_sync_logs (run_at DESC);

-- Enable RLS and block anon/authenticated roles (service_role bypasses RLS automatically)
ALTER TABLE public.model_sync_logs ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON TABLE public.model_sync_logs FROM anon, authenticated;

COMMENT ON TABLE public.model_sync_logs IS
  'Audit trail for weekly automated NVIDIA model discovery and insert-only sync runs (service_role only).';
