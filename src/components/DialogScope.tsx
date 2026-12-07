import { useLayoutEffect, useRef, type ReactNode } from 'react';

const tabbable = 'button, input:not([type="hidden"]), select, textarea, a[href], [tabindex]';

export function DialogScope({ label, onClose, children, overlayClassName }: {
  label: string;
  onClose: () => void;
  children: ReactNode;
  overlayClassName?: string;
}) {
  const ref = useRef<HTMLDialogElement>(null);

  useLayoutEffect(() => {
    const dialog = ref.current;
    if (!dialog) return;
    const previous = document.activeElement;
    dialog.showModal();
    dialog.querySelector<HTMLElement>('[data-dialog-initial-focus]')?.focus({ preventScroll: true });
    return () => {
      dialog.close();
      // 入口可能随筛选结果或视图切换而消失，届时把焦点交还主内容。
      requestAnimationFrame(() => {
        if (document.querySelector('dialog[open]') || document.activeElement !== document.body) return;
        const target = previous instanceof HTMLElement && previous.isConnected && previous.getClientRects().length
          ? previous
          : document.getElementById('main-content');
        target?.focus({ preventScroll: true });
      });
    };
  }, []);

  return (
    <dialog ref={ref} aria-label={label} aria-modal="true"
      className="fixed inset-0 m-0 h-full max-h-none w-full max-w-none overflow-visible bg-transparent p-0 text-inherit backdrop:bg-transparent"
      onCancel={event => {
        event.preventDefault();
        event.stopPropagation();
        onClose();
      }}
      onKeyDown={event => {
        if (event.key !== 'Tab' || (event.target as HTMLElement).closest('dialog') !== event.currentTarget) return;
        const items = Array.from(event.currentTarget.querySelectorAll<HTMLElement>(tabbable))
          .filter(item => item.closest('dialog') === event.currentTarget && item.tabIndex >= 0 &&
            !item.matches(':disabled') && item.getClientRects().length && getComputedStyle(item).visibility === 'visible');
        const first = items[0];
        const last = items.at(-1);
        if (event.shiftKey ? document.activeElement === first : document.activeElement === last) {
          event.preventDefault();
          (event.shiftKey ? last : first)?.focus();
        }
      }}
    >
      {overlayClassName ? <div className={overlayClassName}>{children}</div> : children}
    </dialog>
  );
}
