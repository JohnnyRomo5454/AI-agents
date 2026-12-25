/** Everybody changes their own password, whatever they may do in the panel. */
import { useState } from "react";
import { call } from "../api/client.ts";
import { useChange } from "../api/hooks.ts";
import { useT } from "../i18n/index.tsx";
import { useMe } from "../session.tsx";
import { Button, Dialog, Input, Problem } from "../ui/ui.tsx";

const EMPTY = { current: "", next: "", again: "" };

export function ChangePassword({ onClose }: { onClose: () => void }) {
  const { t } = useT();
  const me = useMe();
  const [form, setForm] = useState(EMPTY);
  const change = useChange(() => call("POST /v1/panel/password", { body: { current: form.current, next: form.next } }));
  const set = (name: keyof typeof EMPTY) => (event: { target: { value: string } }) => setForm({ ...form, [name]: event.target.value });
  const isDifferent = form.again !== "" && form.again !== form.next;
  return (
    <Dialog title={t.password.title} onClose={onClose}>
      {change.isSuccess ? (
        <>
          <p role="status">{t.password.done}</p>
          <div className="row end">
            <Button onClick={onClose}>{t.common.close}</Button>
          </div>
        </>
      ) : (
        <form
          onSubmit={(event) => {
            event.preventDefault();
            if (form.next === form.again) change.mutate(undefined);
          }}
        >
          {/* For whoever keeps the passwords: it says whose it is. */}
          <input type="email" value={me.email} autoComplete="username" readOnly hidden />
          <Input label={t.password.current} type="password" value={form.current} onChange={set("current")} autoComplete="current-password" required />
          <Input label={t.password.next} hint={t.password.hint} type="password" value={form.next} onChange={set("next")} autoComplete="new-password" minLength={12} maxLength={200} required />
          <Input label={t.password.again} type="password" value={form.again} onChange={set("again")} autoComplete="new-password" required />
          <Problem error={isDifferent ? new Error(t.password.different) : change.error} />
          <div className="row end">
            <Button onClick={onClose}>{t.common.cancel}</Button>
            <Button type="submit" variant="primary" busy={change.isPending}>
              {t.app.changePassword}
            </Button>
          </div>
        </form>
      )}
    </Dialog>
  );
}
