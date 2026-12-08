// The maintenance switch lives in public.app_config, not in the repository.
// A missing table or a failed read leaves the site open.

import { supabase } from './supabase';

export async function siteInMaintenance(): Promise<boolean> {
  const { data, error } = await supabase
    .from('app_config')
    .select('maintenance')
    .eq('id', 1)
    .maybeSingle();
  if (error || !data) return false;
  return data.maintenance === true;
}
