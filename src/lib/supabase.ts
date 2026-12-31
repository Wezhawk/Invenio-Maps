import { createClient } from "@supabase/supabase-js";

const supabaseUrl = import.meta.env.VITE_SUPABASE_URL?.trim();
const supabaseAnonKey = import.meta.env.VITE_SUPABASE_ANON_KEY?.trim();

export const isSupabaseConfigured = Boolean(supabaseUrl && supabaseAnonKey);

export const supabase = isSupabaseConfigured
  ? createClient(supabaseUrl!, supabaseAnonKey!)
  : null;

export type Area = {
  id: string;
  name: string;
  description: string;
  default_panorama_id: string | null;
  created_at: string;
};

export type Panorama = {
  id: string;
  area_id: string;
  title: string;
  image_path: string;
  latitude: number | null;
  longitude: number | null;
  heading_degrees: number;
  camera_pitch_degrees: number | null;
  altitude_m: number | null;
  created_at: string;
};

export function panoramaUrl(path: string): string {
  if (!supabase) {
    throw new Error("Connect Supabase to load panorama images.");
  }
  return supabase.storage.from("panoramas").getPublicUrl(path).data.publicUrl;
}
