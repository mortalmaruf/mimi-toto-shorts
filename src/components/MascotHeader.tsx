export function MascotHeader() {
  return (
    <header className="rounded-3xl bg-gradient-to-br from-[#FFF3D4] via-[#FFF9EC] to-[#EBF6FF] p-5 shadow-sm ring-1 ring-[#F2DFBE]">
      <div className="flex items-center gap-3.5">
        <div
          className="flex h-14 w-14 shrink-0 items-center justify-center rounded-2xl bg-white shadow-sm ring-1 ring-[#F0DFC2]"
          aria-hidden="true"
        >
          <img src="./favicon.svg" alt="" className="h-12 w-12" />
        </div>
        <div className="min-w-0">
          <p className="text-xs font-extrabold tracking-wide text-[#C2540A] uppercase">
            Kids YouTube Shorts • 9:16
          </p>
          <h1 className="font-display text-2xl leading-tight font-bold text-[#2B2118]">
            Mimi &amp; Toto Maker
          </h1>
        </div>
      </div>

      <div className="mt-3.5 grid grid-cols-2 gap-2 text-xs">
        <div className="flex items-center gap-2 rounded-2xl bg-white/85 px-3 py-2 ring-1 ring-[#F4D9B0]">
          <span className="h-3 w-3 shrink-0 rounded-full bg-[#F97316] ring-2 ring-[#2563EB]" />
          <span className="leading-snug text-[#4B3A2C]">
            <strong className="text-[#2B2118]">Mimi</strong>: orange bunny, blue scarf
          </span>
        </div>
        <div className="flex items-center gap-2 rounded-2xl bg-white/85 px-3 py-2 ring-1 ring-[#CDEBD6]">
          <span className="h-3 w-3 shrink-0 rounded-full bg-[#22C55E] ring-2 ring-[#DC2626]" />
          <span className="leading-snug text-[#4B3A2C]">
            <strong className="text-[#2B2118]">Toto</strong>: baby turtle, red cap
          </span>
        </div>
      </div>
    </header>
  );
}
