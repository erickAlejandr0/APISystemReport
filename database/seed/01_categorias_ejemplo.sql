-- Catalogo inicial de categorias e incidentes. Editable: ajusta nombres y vigencias a tu realidad.
-- ttl_horas = cuantas horas sigue vigente un reporte de ese tipo (un bache dura semanas; un corte de agua, horas).
-- Idempotente. OJO: al volver a ejecutarlo se restablecen las vigencias (ttl_horas) de estos incidentes.
-- Sin tildes a proposito: es el estilo de los datos ya cargados y evita duplicados por diferencias de escritura.
INSERT INTO categorias (nombre) VALUES
    ('Infraestructura vial'),
    ('Servicios publicos'),
    ('Medio ambiente')
ON CONFLICT (nombre) DO NOTHING;

INSERT INTO incidentes (id_categoria, nombre, ttl_horas)
SELECT c.id_categoria, v.nombre, v.ttl
FROM (VALUES
    ('Infraestructura vial', 'Bache',                          720),
    ('Infraestructura vial', 'Semaforo danado',                168),
    ('Infraestructura vial', 'Calle inundada',                  24),
    ('Infraestructura vial', 'Senalizacion danada o ausente',  336),
    ('Infraestructura vial', 'Alcantarilla o tapa abierta',    168),
    ('Infraestructura vial', 'Derrumbe o deslizamiento',       168),
    ('Servicios publicos',   'Falta de agua',                   24),
    ('Servicios publicos',   'Alumbrado publico danado',       336),
    ('Servicios publicos',   'Fuga de agua',                    72),
    ('Servicios publicos',   'Corte de electricidad',           12),
    ('Medio ambiente',       'Basura acumulada',               120),
    ('Medio ambiente',       'Quema de basura',                 24),
    ('Medio ambiente',       'Contaminacion de rio o quebrada', 168),
    ('Medio ambiente',       'Tala ilegal',                    720)
) AS v(categoria, nombre, ttl)
JOIN categorias c ON c.nombre = v.categoria
ON CONFLICT (id_categoria, nombre) DO UPDATE SET ttl_horas = EXCLUDED.ttl_horas;
