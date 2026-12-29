import type { JSX, ReactNode } from "react";

export const ComposerFooter = ({
  children,
}: {
  children: ReactNode;
}): JSX.Element => (
  <footer className="app-session-footer min-w-0 border-t border-slate-900/80 bg-slate-950/40 px-5 pb-3 pt-2.5 backdrop-blur-xl">
    <div className="mx-auto w-full max-w-5xl min-w-0">{children}</div>
  </footer>
);
