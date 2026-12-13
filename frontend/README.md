# Frontend

Next.js 15 (App Router) + TypeScript + Tailwind 4. Mapa con MapLibre GL (teselas OpenFreeMap), clima con Open-Meteo (sin clave).

```bash
cp .env.example .env.local   # NEXT_PUBLIC_API_URL apunta a la API
npm install
npm run dev                  # http://localhost:3000
npm run typecheck && npm test && npm run build
```

- `predev` y `prebuild` copian `database/data/provincias.geojson` a `public/data/` (no se versiona).
- La provincia del usuario se calcula en el navegador (punto en polígono). La ubicación solo viaja al servidor al crear un reporte.
- Reportes en vivo: sondeo cada 15 s con `?since=`, solo con la pestaña visible. Los propios aparecen al instante y se revierten si el servidor los rechaza.
- Reportes sin conexión: si el envío falla por red, servidor caído (5xx) o límite de uso (429), el reporte (con sus fotos) se guarda en IndexedDB (`src/lib/cola.ts`, `useCola.ts`) y se reenvía solo al volver la señal (evento `online`, al volver a la pestaña y cada 30 s, con espera de 30 s a 10 min). Usa la misma clave de idempotencia que el primer intento, así que nunca se duplica. Máximo 10 por cuenta; los de más de 24 h se descartan; un rechazo definitivo del servidor (4xx) avisa y lo descarta. No hay PWA ni service worker: la app debe estar abierta en el navegador. La cola es por cuenta y la sesión vive en `sessionStorage`: al cerrar la pestaña, lo pendiente espera hasta el próximo inicio de sesión.
- Seguridad: JWT en `sessionStorage`, CSP y cabeceras en `next.config.ts`, el texto de usuarios siempre se escapa.
- Atribución del mapa obligatoria: © OpenStreetMap contributors, OpenMapTiles y OpenFreeMap (ya visible en el mapa).
