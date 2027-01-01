-- Migration: Rename total_nvidia_models to total_provider_models on model_sync_logs
-- Description: Makes column naming provider-agnostic for both NVIDIA and Google sync runs.

DO $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_schema = 'public'
      AND table_name = 'model_sync_logs'
      AND column_name = 'total_nvidia_models'
  ) THEN
    ALTER TABLE public.model_sync_logs
      RENAME COLUMN total_nvidia_models TO total_provider_models;
  END IF;
END $$;

COMMENT ON COLUMN public.model_sync_logs.total_provider_models IS
  'Total models fetched from the provider catalog API in this run.';
