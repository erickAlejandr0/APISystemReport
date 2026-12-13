-- SOLO DESARROLLO. Crea 3 usuarios de prueba con una contrasena CONOCIDA y reportes de ejemplo.
-- NUNCA lo ejecutes contra Neon/produccion: por eso exige una bandera explicita.
--
--   PGOPTIONS="-c app.permitir_demo=on" psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -f database/seed/dev/01_demo.sql
--
-- Usuarios (contrasena de todos: clave-1234):  admin@api.co (admin) · mod@api.co (moderador) · ciudadano@api.co (nivel 2)
-- Idempotente. Requiere el esquema y los seeds 01 y 02 ya aplicados.
DO $$
DECLARE
    v_admin INTEGER; v_mod INTEGER; v_ciu INTEGER;
BEGIN
    IF coalesce(current_setting('app.permitir_demo', true), '') <> 'on' THEN
        RAISE EXCEPTION 'Seed de demostracion bloqueado: usa PGOPTIONS="-c app.permitir_demo=on" (solo en una base local)';
    END IF;

    SELECT id_usuario INTO v_admin FROM usuarios WHERE lower(correo) = 'admin@api.co';
    IF v_admin IS NULL THEN v_admin := registrar_usuario('Admin', 'Demo', 'admin@api.co', 'clave-1234'); END IF;
    SELECT id_usuario INTO v_mod FROM usuarios WHERE lower(correo) = 'mod@api.co';
    IF v_mod IS NULL THEN v_mod := registrar_usuario('Mod', 'Demo', 'mod@api.co', 'clave-1234'); END IF;
    SELECT id_usuario INTO v_ciu FROM usuarios WHERE lower(correo) = 'ciudadano@api.co';
    IF v_ciu IS NULL THEN v_ciu := registrar_usuario('Ciudadano', 'Demo', 'ciudadano@api.co', 'clave-1234'); END IF;

    UPDATE usuarios SET rol = 'admin' WHERE id_usuario = v_admin;
    UPDATE usuarios SET rol = 'moderador' WHERE id_usuario = v_mod;
    UPDATE usuarios SET reputacion = 25 WHERE id_usuario = v_ciu;

    -- Reportes de ejemplo (insercion directa: no pasan por los limites anti-abuso). Solo si la base no tiene reportes.
    IF NOT EXISTS (SELECT 1 FROM reportes) THEN
        INSERT INTO reportes (id_incidente, id_usuario, id_provincia, propiedades, geom, creado_en, expira_en, confianza)
        SELECT i.id_incidente, v_ciu, (SELECT id_provincia FROM provincia_de_punto(d.lon, d.lat)),
               jsonb_build_object('descripcion', d.texto),
               ST_SetSRID(ST_MakePoint(d.lon, d.lat), 4326),
               now() - d.hace, now() - d.hace + make_interval(hours => i.ttl_horas), 60
          FROM (VALUES
              ('Bache',                    -79.5199,  8.9824, interval '2 hours',  'Hueco grande frente a la parada'),
              ('Bache',                    -79.5170,  8.9850, interval '1 day',    'Bache en la via principal'),
              ('Bache',                    -79.5215,  8.9801, interval '3 days',   'Asfalto hundido'),
              ('Semaforo danado',          -79.5340,  8.9930, interval '5 hours',  'Semaforo sin luz en la interseccion'),
              ('Falta de agua',            -79.4990,  8.9700, interval '6 hours',  'Sin agua desde la manana'),
              ('Basura acumulada',         -79.5400,  9.0000, interval '1 day',    'Basura sin recolectar'),
              ('Calle inundada',           -79.9000,  9.3600, interval '3 hours',  'Calle anegada tras la lluvia'),
              ('Alumbrado publico danado', -82.4300,  8.4300, interval '2 days',   'Poste sin luz'),
              ('Fuga de agua',             -80.3800,  7.9700, interval '4 hours',  'Fuga constante en la acera'),
              ('Contaminacion de rio o quebrada', -80.3600, 8.5200, interval '1 day', 'Espuma y mal olor en la quebrada')
          ) AS d(incidente, lon, lat, hace, texto)
          JOIN incidentes i ON i.nombre = d.incidente;
    END IF;
END $$;
