"use client";

import { useEffect, useRef } from "react";

import type { ConfirmDialogContent } from "@/lib/domain/dialogs";

import { Button } from "./ui";

type Props = {
  dialog: ConfirmDialogContent | null;
  busy: boolean;
  onConfirm: () => void;
  onCancel: () => void;
};

/** A modal confirmation built on the browser's own dialog element: it traps the focus and closes on Escape. */
export function ConfirmDialog({ dialog, busy, onConfirm, onCancel }: Props) {
  const ref = useRef<HTMLDialogElement>(null);

  useEffect(() => {
    const element = ref.current;
    if (!element) return;
    if (dialog && !element.open) element.showModal();
    if (!dialog && element.open) element.close();
  }, [dialog]);

  return (
    <dialog
      ref={ref}
      onCancel={(event) => {
        event.preventDefault();
        if (!busy) onCancel();
      }}
      className="m-auto rounded-xl p-0 shadow-xl backdrop:bg-black/40"
    >
      {dialog ? (
        <div className="w-[min(28rem,90vw)] space-y-4 p-6">
          <h2 className="text-lg font-bold">{dialog.title}</h2>
          <p className="text-sm text-gray-700">{dialog.message}</p>
          <div className="flex justify-end gap-2">
            <Button variant="secondary" onClick={onCancel} disabled={busy}>
              {dialog.cancelLabel}
            </Button>
            <Button busy={busy} onClick={onConfirm}>
              {dialog.confirmLabel}
            </Button>
          </div>
        </div>
      ) : null}
    </dialog>
  );
}
