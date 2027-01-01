"use client";

import { useActionState, useState } from "react";
import {
  addUserAction,
  changeAccessAction,
  newLinkAction,
  removeUserAction,
  type UserFormState,
} from "../lib/userActions";

type Business = { id: string; name: string };
const START: UserFormState = {};
const MUTED = "text-sm text-zinc-500 dark:text-zinc-400";

function AccessFields({ businesses, owner, roles }: { businesses: Business[]; owner: boolean; roles: Record<string, string> }) {
  const [level, setLevel] = useState(owner ? "owner" : "some");
  return (
    <div className="flex flex-col">
      <label className="flex items-center justify-between gap-4 py-2 text-sm">
        Access
        <select name="level" className="input w-48" value={level} onChange={(e) => setLevel(e.target.value)}>
          <option value="some">By business</option>
          <option value="owner">Owner of everything</option>
        </select>
      </label>
      {level === "some" &&
        businesses.map((b) => (
          <label
            key={b.id}
            className="flex items-center justify-between gap-4 border-t border-zinc-100 py-2 text-sm dark:border-zinc-800"
          >
            {b.name}
            <select name={`role:${b.id}`} className="input w-48" defaultValue={roles[b.id] ?? ""}>
              <option value="">No access</option>
              <option value="viewer">Viewer</option>
              <option value="bookkeeper">Bookkeeper</option>
            </select>
          </label>
        ))}
    </div>
  );
}

function Result({ state }: { state: UserFormState }) {
  const [copied, setCopied] = useState("");
  return (
    <div aria-live="polite" className="text-sm empty:hidden">
      {state.error && <p className="text-red-600 dark:text-red-400">{state.error}</p>}
      {state.done && <p className="text-emerald-700 dark:text-emerald-400">{state.done}</p>}
      {state.link && (
        <div className="flex flex-col gap-2 rounded-lg border border-emerald-300 bg-emerald-50 p-3 dark:border-emerald-800 dark:bg-emerald-950">
          <p>
            Send this to {state.link.name}. It works once, for an hour, and you won&apos;t see it again. They choose their
            own password.
          </p>
          <p className="font-mono text-xs break-all select-all">{state.link.url}</p>
          {state.link.localOnly && (
            <p className="text-amber-700 dark:text-amber-400">
              This link only opens on this computer. For someone else, open Beanstalk at its HTTPS address and make the
              link there.
            </p>
          )}
          <button
            type="button"
            className="btn btn-sm self-start"
            onClick={() => navigator.clipboard.writeText(state.link!.url).then(() => setCopied(state.link!.url))}
          >
            {copied === state.link.url ? "Copied" : "Copy link"}
          </button>
        </div>
      )}
    </div>
  );
}

export function AddUserForm({ businesses }: { businesses: Business[] }) {
  const [state, action, pending] = useActionState(addUserAction, START);
  const [fields, setFields] = useState({ name: "", email: "" });
  return (
    <form action={action} className="flex flex-col gap-3">
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        {(["name", "email"] as const).map((key) => (
          <div key={key}>
            <label className="label" htmlFor={`new-${key}`}>
              {key === "name" ? "Name" : "Email"}
            </label>
            <input
              id={`new-${key}`}
              name={key}
              type={key === "email" ? "email" : "text"}
              required
              autoComplete="off"
              value={fields[key]}
              onChange={(e) => setFields({ ...fields, [key]: e.target.value })}
              className="input"
            />
          </div>
        ))}
      </div>
      <AccessFields businesses={businesses} owner={false} roles={{}} />
      <button className="btn btn-primary self-start" disabled={pending}>
        {pending ? "Adding…" : "Add and get a link"}
      </button>
      <Result state={state} />
    </form>
  );
}

export function UserCard({
  user,
  businesses,
  self,
  status,
}: {
  user: { id: string; name: string; email: string; owner: boolean; roles: Record<string, string>; ready: boolean };
  businesses: Business[];
  self: boolean;
  status: string;
}) {
  const [saved, save, saving] = useActionState(changeAccessAction.bind(null, user.id), START);
  const [linked, newLink, linking] = useActionState(newLinkAction.bind(null, user.id), START);
  const [removed, remove, removing] = useActionState(removeUserAction.bind(null, user.id), START);
  const ask = (message: string) => (e: React.MouseEvent) => {
    if (!confirm(message)) e.preventDefault();
  };
  return (
    <div className="card flex flex-col gap-3">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <h2 className="font-semibold">
            {user.name}
            {self && <span className={`font-normal ${MUTED}`}> · you</span>}
          </h2>
          <p className={`wrap-anywhere ${MUTED}`}>{user.email}</p>
          <p className={user.ready ? MUTED : "text-sm text-amber-700 dark:text-amber-400"}>{status}</p>
        </div>
        {self ? (
          <span className="badge bg-emerald-100 text-emerald-800 dark:bg-emerald-950 dark:text-emerald-300">owner</span>
        ) : (
          <div className="flex gap-2">
            <form action={newLink}>
              <button
                className="btn btn-sm"
                disabled={linking}
                onClick={
                  user.ready
                    ? ask(`Reset ${user.name}'s login? They're signed out everywhere and set up a new password and phone.`)
                    : undefined
                }
              >
                {user.ready ? "Reset login" : "New link"}
              </button>
            </form>
            <form action={remove}>
              <button
                className="btn btn-sm"
                disabled={removing}
                onClick={ask(`Remove ${user.name}? They're signed out and can't get back in. Their past changes stay in the audit log.`)}
              >
                Remove
              </button>
            </form>
          </div>
        )}
      </div>
      <Result state={linked} />
      <Result state={removed} />
      {!self && (
        <form action={save} className="flex flex-col gap-3">
          <AccessFields key={JSON.stringify([user.owner, user.roles])} businesses={businesses} owner={user.owner} roles={user.roles} />
          <div className="flex items-center gap-3">
            <button className="btn btn-sm" disabled={saving}>
              {saving ? "Saving…" : "Save access"}
            </button>
            <Result state={saved} />
          </div>
        </form>
      )}
    </div>
  );
}
