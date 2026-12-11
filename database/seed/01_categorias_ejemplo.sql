-- Datos de EJEMPLO para probar el flujo. Reemplazar por el catalogo real.
INSERT INTO categorias (nombre) VALUES
    ('Infraestructura vial'),
    ('Servicios publicos'),
    ('Medio ambiente')
ON CONFLICT (nombre) DO NOTHING;

INSERT INTO incidentes (id_categoria, nombre)
SELECT c.id_categoria, v.nombre
FROM (VALUES
    ('Infraestructura vial', 'Bache'),
    ('Infraestructura vial', 'Semaforo danado'),
    ('Servicios publicos',   'Falta de agua'),
    ('Servicios publicos',   'Alumbrado publico danado'),
    ('Medio ambiente',       'Basura acumulada')
) AS v(categoria, nombre)
JOIN categorias c ON c.nombre = v.categoria
ON CONFLICT (id_categoria, nombre) DO NOTHING;
