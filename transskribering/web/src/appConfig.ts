// Offentlig klient-konfiguration. Ingen hemmeligheder: Supabase-URL og "publishable"-nøglen ender
// alligevel i browserens JavaScript. Samme Supabase-projekt (og dermed samme logins) som visualiseringen.
// OpenAI-nøglen lever kun i Vercel-funktionernes miljø. Build-env (VITE_*) vinder over disse værdier.

export const appConfig = {
  supabaseUrl: "https://czogeolinlguilkzpsyf.supabase.co",
  supabaseAnonKey: "sb_publishable_rM1GZ1Ohg1hiDQ7ex3aqBQ_K9LFt8Pp",
};
