// ---------------------------------------------------------------
//  Supabase connection settings
//  Dashboard -> Project Settings -> API
//    * Project URL
//    * anon / public key   (safe to put in browser code — row-level
//      security in schema.sql protects the data. NEVER put the
//      service_role key here.)
// ---------------------------------------------------------------
window.NCC_CONFIG = {
  SUPABASE_URL: "MY ANON URL",
  SUPABASE_ANON_KEY: "MY ANON KEY"
};
