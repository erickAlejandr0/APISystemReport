export type Clima = {
  temperatura: number;
  sensacion: number;
  humedad: number;
  viento: number;
  codigo: number;
  esDia: boolean;
};

const redondea = (n: number) => Math.round(n * 100) / 100; // ~1 km: no enviamos mas precision de la necesaria

export async function obtenerClima(lon: number, lat: number, signal?: AbortSignal): Promise<Clima> {
  const url =
    "https://api.open-meteo.com/v1/forecast?" +
    new URLSearchParams({
      latitude: String(redondea(lat)),
      longitude: String(redondea(lon)),
      current: "temperature_2m,relative_humidity_2m,apparent_temperature,weather_code,wind_speed_10m,is_day",
      timezone: "auto",
    });
  const res = await fetch(url, { signal });
  if (!res.ok) throw new Error("clima no disponible");
  const c = (await res.json()).current;
  return {
    temperatura: c.temperature_2m,
    sensacion: c.apparent_temperature,
    humedad: c.relative_humidity_2m,
    viento: c.wind_speed_10m,
    codigo: c.weather_code,
    esDia: c.is_day === 1,
  };
}

/** Codigos WMO de Open-Meteo. */
export function describirClima(codigo: number, esDia: boolean): { texto: string; icono: string } {
  if (codigo === 0) return { texto: "Despejado", icono: esDia ? "☀️" : "🌙" };
  if (codigo <= 2) return { texto: "Parcialmente nublado", icono: esDia ? "⛅" : "☁️" };
  if (codigo === 3) return { texto: "Nublado", icono: "☁️" };
  if (codigo <= 48) return { texto: "Neblina", icono: "🌫️" };
  if (codigo <= 57) return { texto: "Llovizna", icono: "🌦️" };
  if (codigo <= 67) return { texto: "Lluvia", icono: "🌧️" };
  if (codigo <= 77) return { texto: "Nieve", icono: "❄️" };
  if (codigo <= 82) return { texto: "Chubascos", icono: "🌧️" };
  if (codigo <= 86) return { texto: "Nieve", icono: "❄️" };
  return { texto: "Tormenta eléctrica", icono: "⛈️" };
}
