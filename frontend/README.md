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
- Seguridad: JWT en `sessionStorage`, CSP y cabeceras en `next.config.ts`, el texto de usuarios siempre se escapa.
- Atribución del mapa obligatoria: © OpenStreetMap contributors, OpenMapTiles y OpenFreeMap (ya visible en el mapa).
