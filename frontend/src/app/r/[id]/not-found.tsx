export default function NoEncontrado() {
  return (
    <div className="grid h-dvh place-items-center bg-slate-50 p-6">
      <div className="max-w-sm rounded-3xl border border-slate-200 bg-white p-6 text-center shadow-lg">
        <p className="text-3xl">🔎</p>
        <h1 className="mt-2 font-bold">Este reporte no está disponible</h1>
        <p className="mt-1 text-sm text-slate-500">Pudo haber sido retirado o el enlace no es correcto.</p>
        <a href="/" className="btn mt-4 inline-block bg-indigo-600 px-5 py-2 text-sm text-white">Ir al mapa</a>
      </div>
    </div>
  );
}
