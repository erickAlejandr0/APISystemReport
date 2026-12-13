"""Tarea periodica: vence reportes, enruta a instituciones, limpia subidas abandonadas y despacha la cola."""
import json

from app import almacen, envios


async def ejecutar(pool) -> dict:
    async with pool.acquire() as conn:
        resumen = json.loads(await conn.fetchval("SELECT mantenimiento_db()"))
        claves = [r["clave_objeto"] for r in await conn.fetch("SELECT * FROM fotos_abandonadas_reclamar()")]
    borradas = 0
    if almacen.activo():
        for clave in claves:
            try:
                await almacen.borrar(clave)
                borradas += 1
            except Exception:  # el objeto puede no existir (la subida nunca llego): no es un error
                pass
    resumen["fotos_abandonadas"] = len(claves)
    resumen["objetos_borrados"] = borradas
    resumen.update(await envios.despachar(pool))
    return resumen
