// ════════════════════════════════════════════════════════════════════
// Panel Metates — configuración de conexión a Supabase
//
// Mismo proyecto que la app de la mesera (ConectaX, ref
// gizfikiwsjylemdrpvkx) y la MISMA anon key: es pública por diseño;
// la seguridad la pone la base (RLS por rol), no esconder esta llave.
//
// La service_role key JAMÁS va en esta página ni en ninguna otra:
// solo vive en el intermediario (Edge Functions / secretos).
// La CLABE del negocio (mt_negocio_privado) tampoco se lee aquí:
// esa tabla no tiene políticas para ningún rol de las apps.
// ════════════════════════════════════════════════════════════════════
window.MT_CONFIG = {
  SUPABASE_URL: 'https://gizfikiwsjylemdrpvkx.supabase.co',

  // Anon key del proyecto ConectaX (la heredada JWT, misma que usa la
  // app de la mesera). Supabase la retira a principios de 2027 —
  // migrar entonces a la publicable (sb_publishable_…), ver
  // ../DESPLIEGUE.md.
  SUPABASE_ANON_KEY: 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6ImdpemZpa2l3c2p5bGVtZHJwdmt4Iiwicm9sZSI6ImFub24iLCJpYXQiOjE3ODAyNjkzOTEsImV4cCI6MjA5NTg0NTM5MX0.SDTOM0hkvywyCLOYIBUmgnwk6hRS8ZoeQEAYYWtsjXs',
};
