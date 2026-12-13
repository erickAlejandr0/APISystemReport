import type { NextConfig } from "next";

const API = process.env.NEXT_PUBLIC_API_URL ?? "http://localhost:8080";
const dev = process.env.NODE_ENV !== "production";
// Turnstile (CAPTCHA del registro): solo se permite su dominio si hay clave configurada.
const TS = process.env.NEXT_PUBLIC_TURNSTILE_SITE_KEY ? " https://challenges.cloudflare.com" : "";

const csp = [
  "default-src 'self'",
  // Next inyecta scripts en linea para hidratar; en desarrollo ademas necesita eval.
  `script-src 'self' 'unsafe-inline'${dev ? " 'unsafe-eval'" : ""}${TS}`,
  "style-src 'self' 'unsafe-inline'",
  `img-src 'self' data: blob: ${API} https://storage.googleapis.com https://tiles.openfreemap.org`,
  "font-src 'self' data: https://tiles.openfreemap.org",
  `connect-src 'self' ${API} https://storage.googleapis.com https://api.open-meteo.com https://tiles.openfreemap.org${TS}`,
  `frame-src 'self' blob:${TS}`,
  "worker-src 'self' blob:",
  "child-src blob:",
  "frame-ancestors 'none'",
  "base-uri 'self'",
  "form-action 'self'",
  "object-src 'none'",
].join("; ");

const config: NextConfig = {
  poweredByHeader: false,
  reactStrictMode: true,
  async headers() {
    return [
      {
        source: "/(.*)",
        headers: [
          { key: "Content-Security-Policy", value: csp },
          { key: "X-Content-Type-Options", value: "nosniff" },
          { key: "X-Frame-Options", value: "DENY" },
          { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
          // La geolocalizacion es la unica capacidad que usamos.
          { key: "Permissions-Policy", value: "geolocation=(self), camera=(), microphone=()" },
        ],
      },
    ];
  },
};

export default config;
