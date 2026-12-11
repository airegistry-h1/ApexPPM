import { createClient } from '@supabase/supabase-js';

const supabaseUrl =
  import.meta.env.VITE_SUPABASE_URL || 'https://tzqbzzdctwdyvwvyvwzk.supabase.co';
const supabaseAnonKey =
  import.meta.env.VITE_SUPABASE_ANON_KEY || 'sb_publishable_Jve6BGkRJUrhkX8vMlDJUA_m_4RoWpT';

export const dbClient = createClient(supabaseUrl, supabaseAnonKey);
