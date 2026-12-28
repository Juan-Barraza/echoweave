import type { ReactNode } from "react";

export function Placeholder({ title, children }: { title: string; children?: ReactNode }) {
  return (
    <main className="grid min-h-dvh place-items-center px-6 py-16 text-center">
      <div>
        <svg aria-hidden="true" viewBox="0 0 160 64" className="mx-auto mb-8 w-36" fill="none" strokeWidth="3" strokeLinecap="round">
          {[0, 8, 16].map((y) => (
            <g key={y} transform={`translate(0 ${y})`}>
              <path d="M4 24 Q23 -14 42 24 T80 24 T118 24 T156 24" stroke="#237568" />
              <path d="M4 24 Q23 62 42 24 T80 24 T118 24 T156 24" stroke="#ce623d" />
            </g>
          ))}
        </svg>
        <p className="text-xs font-semibold uppercase tracking-[0.2em] text-[#88502e]">
          {title === "EchoWeave" ? "AWS Amplify Your Ideas" : "EchoWeave"}
        </p>
        <h1 className="mt-4 font-serif text-5xl tracking-tight sm:text-7xl">{title}</h1>
        <p className="mt-5 text-base text-[#47635c]">Página en preparación</p>
        {children}
      </div>
    </main>
  );
}
