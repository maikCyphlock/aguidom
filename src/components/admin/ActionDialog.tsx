"use client";

import type { FormEvent, ReactNode } from "react";
import { useAdmin } from "./AdminApp";
import { Dialog, DialogActions } from "./ui";

export const text = (form: FormData, name: string) => String(form.get(name) ?? "").trim();

/** Formulario dentro de un diálogo: envía, avisa y cierra solo si salió bien. */
export function ActionDialog({ title, submit, done, danger, work, onClose, children }: {
  title: string; submit: string; done: string; danger?: boolean;
  work: (form: FormData) => Promise<unknown>; onClose: () => void; children: ReactNode;
}) {
  const { busy, act } = useAdmin();
  async function send(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    if (await act(() => work(form), done)) onClose();
  }
  return (
    <Dialog title={title} onClose={onClose}>
      <form className="adm-form" onSubmit={send}>
        {children}
        <DialogActions onCancel={onClose} busy={busy} danger={danger}>{submit}</DialogActions>
      </form>
    </Dialog>
  );
}
