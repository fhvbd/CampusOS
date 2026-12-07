import { Suspense, useEffect, useRef, useState, type ReactNode } from 'react';

export function LoadingContent({ floating = false }: { floating?: boolean }) {
  return (
    <p role="status" className={floating
      ? 'pointer-events-none fixed inset-x-0 top-20 z-50 mx-auto w-fit rounded-xl bg-white px-4 py-2 text-sm shadow'
      : 'rounded-xl border border-white/60 bg-white/60 px-4 py-5 text-sm text-slate-700'}>
      正在加载…
    </p>
  );
}

export function DeferredChart({ label, children }: { label: string; children: ReactNode }) {
  const region = useRef<HTMLElement>(null);
  const [visible, setVisible] = useState(false);

  useEffect(() => {
    if (visible || !region.current) return;
    const observer = new IntersectionObserver(([entry]) => {
      if (!entry.isIntersecting) return;
      if (region.current?.contains(document.activeElement)) region.current.focus({ preventScroll: true });
      setVisible(true);
    });
    observer.observe(region.current);
    return () => observer.disconnect();
  }, [visible]);

  return (
    <section ref={region} aria-label={label} tabIndex={-1}>
      {visible ? (
        <Suspense fallback={<LoadingContent />}>{children}</Suspense>
      ) : (
        <button type="button" className="w-full rounded-xl bg-white/70 p-4 text-sm font-semibold text-indigo-800"
          onClick={() => {
            region.current?.focus({ preventScroll: true });
            setVisible(true);
          }}>
          {label}
        </button>
      )}
    </section>
  );
}
