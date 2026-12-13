-- Datos de EJEMPLO para probar el flujo. Reemplazar por el catalogo real.
INSERT INTO categorias (nombre) VALUES
    ('Infraestructura vial'),
    ('Servicios publicos'),
    ('Medio ambiente')
ON CONFLICT (nombre) DO NOTHING;

INSERT INTO incidentes (id_categoria, nombre, ttl_horas)
SELECT c.id_categoria, v.nombre, v.ttl
FROM (VALUES
    ('Infraestructura vial', 'Bache',                    720),  -- horas de vigencia del reporte
    ('Infraestructura vial', 'Semaforo danado',          168),
    ('Servicios publicos',   'Falta de agua',             24),
    ('Servicios publicos',   'Alumbrado publico danado', 336),
    ('Medio ambiente',       'Basura acumulada',         120)
) AS v(categoria, nombre, ttl)
JOIN categorias c ON c.nombre = v.categoria
ON CONFLICT (id_categoria, nombre) DO UPDATE SET ttl_horas = EXCLUDED.ttl_horas;
