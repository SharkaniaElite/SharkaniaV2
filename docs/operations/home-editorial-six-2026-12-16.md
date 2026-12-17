# SHARKANIA WEB — Portada editorial de seis publicaciones

**Fecha:** 16 de diciembre de 2026 (Chile). Solicitud del propietario: ampliar a seis publicaciones, dos filas de tres columnas en escritorio.

## Alcance y fundamento
- Base verificada: `b9fa70c2513a7d1a8a0f2dde5822ba3edbb19185` (PR #153, popup de liga a 3 segundos). No se mezclan PR SEO #143, ELO v2 (issue #98), popup, marketing, Supabase, preferencias de edad, CSS ni rutas.
- `src/pages/arena-home.tsx`: un único límite 6 para la consulta de noticias, el recorte del feed editorial combinado y los placeholders. Se conserva filtro existente de promociones revisadas/vigentes, orden descendente por fecha y carga diferida al acercarse a la sección. Si hay menos de seis publicaciones elegibles, se muestran las disponibles, sin rellenar con duplicados ni ofertas pendientes.
- El CSS existente ya define 3 columnas en escritorio y 1 en pantallas de hasta 760px. Se preserva diseño, accesibilidad, SEO y enlace a /noticias. La carga diferida de imágenes y dimensiones se mantienen.

## Evidencia y liberación
- `node --test --test-reporter=tap tests/arena-home-editorial-capacity.test.mjs`: sobre copia exacta de main (hash de blob verificado) 2/4 PASS, 2/4 FAIL esperados; candidato 4/4 PASS. Node 24.24.0. Pruebas estáticas de contrato; no sustituyen visualización real ni CI completo.
- Verificar CI completo, preview si disponible y autorización de liberación antes del merge; luego comprobar deploy canónico exacto y render de seis tarjetas con viewport escritorio. No eludir diálogo de edad.
- Rollback: revertir únicamente el PR de capacidad editorial (sin DDL/DML, migraciones, configuración, DNS, secretos ni cambio de permisos).
- No repetir auditoría SEO, ELO, marketing o popup. Próxima acción: liberar PR enfocado tras validaciones y aprobación.
