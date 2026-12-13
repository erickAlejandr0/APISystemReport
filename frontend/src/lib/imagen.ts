/** Fotos: se reducen y se vuelven a codificar en el navegador. Redibujar en un canvas descarta
 *  todos los metadatos (EXIF: GPS, modelo del telefono, fecha) antes de que la foto salga del equipo. */

export const MAX_LADO = 1600;
export const MAX_FOTOS = 3;

/** Dimensiones finales: el lado mayor no pasa de `max` y nunca se amplia. */
export function escalar(ancho: number, alto: number, max = MAX_LADO): { ancho: number; alto: number } {
  const f = Math.min(1, max / Math.max(ancho, alto));
  return { ancho: Math.max(1, Math.round(ancho * f)), alto: Math.max(1, Math.round(alto * f)) };
}

export async function prepararFoto(archivo: File): Promise<Blob> {
  if (!archivo.type.startsWith("image/")) throw new Error("Elige un archivo de imagen.");
  // imageOrientation "from-image" aplica la rotacion del EXIF antes de descartarlo.
  const bmp = await createImageBitmap(archivo, { imageOrientation: "from-image" });
  const { ancho, alto } = escalar(bmp.width, bmp.height);
  const canvas = document.createElement("canvas");
  canvas.width = ancho;
  canvas.height = alto;
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("Tu navegador no puede procesar la imagen.");
  ctx.drawImage(bmp, 0, 0, ancho, alto);
  bmp.close();
  const blob = await new Promise<Blob | null>((ok) => canvas.toBlob(ok, "image/jpeg", 0.82));
  if (!blob) throw new Error("No se pudo procesar la imagen.");
  return blob;
}
