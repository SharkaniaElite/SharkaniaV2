# Temporada enero 2027 — Popup propio
Aprobación del propietario en la conversación del 16/12/2026: diseño aprobado y expiración en fecha 3 (incluido el registro tardío). La fecha 3 programada es domingo 10/01/2027, 21:00 America/Santiago. Fin exclusivo: 21:30 Chile (2027-01-11T00:30:00Z). La copia local anuncia la fecha siguiente y, durante el registro tardío, indica la fecha en curso. No asegura disponibilidad tras una reprogramación; el calendario oficial permanece en la página de la liga.

## Alcance
- Popup de la liga propia, no placement de afiliación ni fallback del sistema Marketing V2. Solo en modo V2, host canónico, rutas públicas permitidas (inicio, ranking y perfiles, calendario, directorios clubs/ligas, noticias/blog); sin páginas privadas, legales, de ofertas, detalles con patrocinios exclusivos ni la propia liga.
- Declaración de edad ya existente; ausencia/error bloquea la aparición. Solo Chile según metadata de Cloudflare, sin aceptar parámetros ni cabeceras de geolocalización suministradas por el cliente. No se habilitan otros mercados por analogía.
- 12 segundos en una ruta elegible, con documento visible, sin dialog activo; una impresión en 24 horas por navegador (localStorage). Sin medición nueva, cookies, identificadores personales, IP persistida ni solicitudes a Supabase.
- Modal nativo con foco, Escape/cierre, botón de navegación interna y contenido legible/desplazable en móvil. Imagen optimizada local (23 KB), escudo existente. Los importes provienen de las constantes de liga. La fecha usa UTC, equivalencia Santiago validada.
- No se cambian Marketing V2, sus límites/placements/controles, SEO, edad, ELO v1/v2, roles, datos, DNS, secretos, ambiente o facturación.

## QA y rollback
- `node --test tests/sharkania-league-popup.test.mjs`: 6 pruebas locales (Node 24); validan ventana exacta, cambios de fecha, rutas, frecuencia, mercado, endpoint y montaje.
- CI completo debe pasar; incluye TypeScript, compilación Vite y Cloudflare Functions. Verificar canonical deployment antes de afirmar publicación. Smoke de interfaz histórica requiere visitante en Chile y declaración de edad real, sin forzar elegibilidad.
- Rollback: revertir únicamente el commit de este PR en main y esperar despliegue canónico. Alternativamente, PR mínimo cambia `LEAGUE_POPUP_ENABLED` a false; la página de liga queda intacta. No hay migración ni acción reversible de datos.
