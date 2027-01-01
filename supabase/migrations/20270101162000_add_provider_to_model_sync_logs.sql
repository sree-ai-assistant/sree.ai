-- Migration: Add provider column to model_sync_logs
-- Description: Allows NVIDIA and Google model auto-sync workflows to share public.model_sync_logs cleanly.

ALTER TABLE public.model_sync_logs
  ADD COLUMN IF NOT EXISTS provider text NOT NULL DEFAULT 'nvidia';

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'model_sync_logs_provider_check'
      AND conrelid = 'public.model_sync_logs'::regclass
  ) THEN
    ALTER TABLE public.model_sync_logs
      ADD CONSTRAINT model_sync_logs_provider_check
      CHECK (provider IN ('nvidia', 'google'));
  END IF;
END $$;

CREATE INDEX IF NOT EXISTS idx_model_sync_logs_provider_run_at
  ON public.model_sync_logs (provider, run_at DESC);

COMMENT ON COLUMN public.model_sync_logs.provider IS
  'Model provider synced in this run (nvidia | google). Existing rows default to nvidia.';
