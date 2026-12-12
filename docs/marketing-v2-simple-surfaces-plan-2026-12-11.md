# SHARKANIA — Publicación V2: expansión explícita de superficies (11/12/2026, NO GO)
Nueva solicitud del propietario, posterior al cierre B06 y PR138. No reabrir B06 ni alterar las pruebas ELO. PR139 (dimensiones) y PR140 (metadatos comunes) son ancestros del candidato; conservar sus evidencias y no fusionarlos automáticamente. 

## Hallazgo comprobado
El administrador admite 14 propuestas y la ruta pública, snapshot y aprobación sólo implementaron el piloto de 5. La función hosted admin_publication rechaza el conjunto completo si contiene otra ubicación. No es un fallo de tamaño ni se resuelve completando únicamente metadatos. Producción: ranking_info, calendar_info y news_directory deshabilitadas, 0 asignaciones activas y 1 propuesta deshabilitada cada una. No alterar datos comerciales. 
La ampliación de tres páginas estáticas es el primer incremento, no una liberación general. Las otras seis requieren contextos adicionales.

## Candidato actual: ranking, calendario, noticias
- Rutas canónicas exactas /ranking, /calendar, /noticias; no /ranking/:player, /calendar/*, /blog índice (alias no verificado), admin, cuenta ni herramientas. Un único slot por ruta, dimensiones actuales sin cambios.
- Frontend consume el proveedor existente; origen y build opt-in intactos. Relay firmado y Edge siguen usando el protocolo existente, nuevo allowlist exacto y familia de medición correspondiente.
- SQL review candidate docs/marketing-v2-simple-surfaces-candidate.sql: cinco funciones CREATE OR REPLACE derivadas de cuerpos hosted verificados por MD5, una restricción de pares placement/family. No DML, GRANT, REVOKE, nuevos secretos, flags, cron ni apertura de placements. Preflight exacto y transacción; aborta si hay activación previa o drift. Las cuatro funciones originales coinciden byte a byte con sus cuerpos de repo; record_admitted_measurement usa revisión auth-late posterior, no la inicial.
- Rollback docs/marketing-v2-simple-surfaces-rollback.NO-GO.sql sólo antes de activar nuevas ubicaciones y sin eventos nuevos; preserva histórico; después de activación no borrar eventos ni retroceder esquema a costa de datos, preferir parada selectiva y corrección revisada. Revisión de locks y tamaño tabla antes de GO.
- CI disposable: instala candidato tras auth-late, prueba publicación explícita, selección exacta y Storage privado, móvil/país denegado, contexto de medición guest y path admin rechazado; test del protocolo firmado y mounts. Todavía no hay PASS del candidato exacto; no afirmar prueba end-to-end real. Completar además HTTP Pages/Edge, render Chromium de nuevas rutas y evento voluntario válido por familia, Auth y guest, antes de producción. Verificar CI no despliegue y paquete Edge reproducible. No crear recursos pagados.
- Política WPT-only, +18 declarado, país IP y riesgo, destinos autorizados, permiso por campaña/mercado, datos editoriales exactos y vigentes, storage privado/PNG y consentimientos se preservan. No modificar aprobación, fecha ni país de campaña existente. El propietario autoriza cada campaña desde admin.
- No modificar main ni aplicar SQL/Edge/flags. La UI no debe declarar ubicaciones disponibles antes de que backend compatible esté instalado y revisado.

## Siguiente incremento: seis superficies
1. tournament_info: resolver torneo público real a partir de slug/ID del router, comprobar visibilidad y no inventar contexto. 
2. club_info y league_info: resolver entidades públicas y patrocinio desde fuente confiable, preservar exclusiveRequired; nunca servir WPT si patrocinador requerido no coincide o falta evidencia. No ampliar partners por inferencia.
3. article_sidebar: sólo PC, preservar máximo dos piezas por artículo y una para cortos (final); decidir precedencia y exclusividad sin caída a campaña genérica ante propuesta específica denegada. Ajustar snapshot, proyección, asset y medición, no habilitar por simple lista.
4. education_end: resolver contenido educativo público real y relevancia editorial server-side; excluir páginas privadas, contenido desconocido y cualquier ruta no comprobada.
5. promotion_detail: resolver la sala/patrocinador exacto de cada promoción publicada; preservar exclusividad, excluir otras salas y contextos ambiguos. No inventar patrocinio WPT.
Para cada ruta: vista, resolver contenido, relay, snapshot, admin publication, proof, medición Auth/guest, persistencia y reporte, negativas de ámbito, dispositivo/país, OFF, expiración, revocación, render real PC/móvil. Mantener candidatos separados del piloto productivo hasta validación. No forzar todas las asignaciones aprobadas si una ubicación sigue sin soporte: informar la causa. 
## ELO
Pausa explícita mientras se resuelve este pedido. Árbol candidato 8c37b3141930b951b568fd7451ee11e3e07f9c52 intacto; Issue #98 único tablero ELO. Reconciliar sólo delta final Marketing una vez cerrado. 

## Desktop sidebar increment (candidate, NO GO)
- Prior list delta exact 8f4cab83 passed 8/8, 12/12 signed HTTP/Chromium Auth/guest cases. New delta retains all limits and adds article_sidebar only for long canonical public articles, PC 300x250. Existing mid/end precedence, duplicate-partner prevention and two-piece maximum remain. No mobile substitute or expansion of partners/territories.
- Admin generic and article-specific proposal/editorial simulation support; exact specific winner and no unrelated exclusive partner. Eight guarded private SQL definitions with preactivation rollback and no public ACL changes. Real local admin RPC + signed Page/Edge + private PNG/desktop Chromium auth/guest regression added; short/missing/exclusive other/mobile denial. Actual App transport-active layout remains separately pending. Do not declare PASS until exact CI. No hosted changes.
