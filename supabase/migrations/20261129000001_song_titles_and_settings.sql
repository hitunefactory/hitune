-- ==============================================================================
-- HI Tune Factory: SONG TITLES MANAGEMENT, SYSTEM SETTINGS WRITE & REALTIME
-- Run this migration in Supabase SQL Editor to sync managed song titles across devices
-- ==============================================================================

ALTER TABLE public.system_settings ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "Public manage system_settings" ON public.system_settings;
CREATE POLICY "Public manage system_settings" ON public.system_settings FOR ALL USING (true) WITH CHECK (true);

ALTER TABLE public.order_categories ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "Public manage order_categories" ON public.order_categories;
CREATE POLICY "Public manage order_categories" ON public.order_categories FOR ALL USING (true) WITH CHECK (true);

INSERT INTO public.system_settings (key, value)
VALUES ('election_song_titles', '[]'::jsonb)
ON CONFLICT (key) DO NOTHING;

UPDATE public.system_settings
SET value = jsonb_set(value, '{studio_name}', '"HI Tune Factory"'),
    updated_at = now()
WHERE key = 'general' AND value->>'studio_name' = 'HI TUNE STUDIO';

DO $$
BEGIN
  BEGIN
    ALTER PUBLICATION supabase_realtime ADD TABLE public.system_settings;
  EXCEPTION WHEN duplicate_object THEN NULL;
  END;
END $$;
