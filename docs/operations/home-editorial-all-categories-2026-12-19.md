# SHARKANIA WEB — Portada de todas las categorías editoriales

Fecha: 19/12/2026, Chile. Base main comprobada: 5e30d3fab7f008fa6aa765c8f77708161083a3a7 (PR #155).

## Diagnóstico y alcance
- La publicación Freezeout vs. Reentry (slug freezeout-vs-reentry-poker-diferencias-igualdad-competitiva) está publicada (ICM & Torneos, 2026-12-19 12:25:01.501+00). Era excluida por getBlogPosts({category: "Noticias"}) en portada. No es un problema de publicación ni imágenes.
- Consulta no promocional: todas las categorías presentes o futuras menos Promociones, con filtro published=true previo al límite de seis y fechas nulas al final. Promociones se consultan aparte, manteniendo límite 20, validación de revisión/vigencia en Santiago, orden y combinación finales. No se relajan pruebas ni políticas comerciales. Nuevos artículos enlazan a /blog/slug mediante el enrutador editorial existente.
- Se mantienen seis tarjetas, tres columnas/escritorio, una/móvil, skeletons, lazy loading, carga diferida y consultas de ranking/torneos. Título editorial y CTA de artículo ajustados; se conserva enlace a Noticias. Sin DDL/DML, cambios SEO técnicos, DNS, campañas, ELO, permisos, popup o configuración.
- SELECT de lectura sobre producción (19/12/2026): la nueva selección devuelve Freezeout primero, seguido por Andrade, lanzamiento League, Snoop, Arismendi y Ovalle (dos con fecha igual, orden relativo no determinista). No se afirma render público hasta despliegue.

## QA
- Blob main de arena-home.tsx: 13b6c371b2147422f450619b18d7455206c619e2; candidato de36b78b973e197ab15d401ce51bd3c51ab3c0e6. Diff acotado a copia, consulta editorial y CTA. Se agrega únicamente el blob exacto compatible al guard existente, no se modifica manifiesto, marcadores ni excepciones históricas.
- Contrato local Node 24.24.0: 5/5 PASS. Regresión funcional en tests/home-p0-04.test.mjs para categorías existentes y futuras, borradores, promociones no revisadas, orden, rutas canónicas y 6 cards; requiere CI con React y TypeScript instalados.
- Verificar CI completo y aprobación de propietario antes de fusionar. Luego validar deploy canónico y render de la portada, sin eludir declaración de edad. Rollback: revertir PR completo, no tocar datos.
