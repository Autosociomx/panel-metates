/* Taquería Los Metates · conexión con Supabase (proyecto de la versión SIN CoDi).
     url  → "Project URL" del proyecto
     key  → llave PÚBLICA (publishable): es pública por diseño, va en la página; la seguridad está en la base de datos.
   NUNCA pegues aquí la llave "service_role" ni "secret": esa es privada y no va en una página.
   libre: true → acceso sin cuentas: la dueña entra con su link y la mesera solo escribe su nombre.
   meseraUrl (opcional): dirección de mesera.html si la dueña la publica en otro sitio; si se omite, se deduce sola. */
window.METATES = {
  url: 'https://ripxjibnjbzgvnxtqvoc.supabase.co',
  key: 'sb_publishable_MMu9bTW8alX49iVStvGgLw_LmZIrfYs',
  libre: true
};
