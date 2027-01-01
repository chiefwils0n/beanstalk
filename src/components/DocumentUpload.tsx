"use client";

import { useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { DOCUMENT_CATEGORIES } from "../lib/types";

const SHOWN = 100;

/** A menu of the newest options, with a search box that reaches all of them. */
function LinkPicker({
  name,
  label,
  options,
}: {
  name: string;
  label: string;
  options: { id: string; label: string }[];
}) {
  const [query, setQuery] = useState("");
  const [value, setValue] = useState("");
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  const matches = options.filter((o) => words.every((w) => o.label.toLowerCase().includes(w)));
  const shown = matches.slice(0, SHOWN);
  // Keep the chosen one listed while searching, so the choice is never dropped unseen.
  const chosen = options.find((o) => o.id === value);
  if (chosen && !shown.includes(chosen)) shown.unshift(chosen);

  return (
    <div>
      <label className="label" htmlFor={`${name}-menu`}>
        {label}
      </label>
      <div className="flex gap-2">
        {options.length > 10 && (
          <input
            type="search"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter") e.preventDefault(); // searching shouldn't send the upload
            }}
            className="input w-36"
            placeholder="Search…"
            aria-label={`Search: ${label}`}
          />
        )}
        <select
          id={`${name}-menu`}
          name={name}
          value={value}
          onChange={(e) => setValue(e.target.value)}
          className="input max-w-72"
        >
          <option value="">{words.length ? `— ${matches.length.toLocaleString("en-US")} found —` : "—"}</option>
          {shown.map((o) => (
            <option key={o.id} value={o.id}>
              {o.label}
            </option>
          ))}
          {matches.length > SHOWN && (
            <option disabled>{(matches.length - SHOWN).toLocaleString("en-US")} more: search to find them</option>
          )}
        </select>
      </div>
    </div>
  );
}

export function DocumentUpload({
  entries,
  invoices,
}: {
  entries: { id: string; label: string }[];
  invoices: { id: string; label: string }[];
}) {
  const router = useRouter();
  const formRef = useRef<HTMLFormElement>(null);
  const [busy, setBusy] = useState(false);
  const [uploads, setUploads] = useState(0); // remounts the pickers, clearing them, after each upload
  const [error, setError] = useState<string | null>(null);

  const onSubmit = async (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    setError(null);
    setBusy(true);
    try {
      const res = await fetch("/api/documents", {
        method: "POST",
        body: new FormData(e.currentTarget),
      });
      if (!res.ok) {
        const body = await res.json().catch(() => ({}));
        throw new Error(body.error || `Upload failed (${res.status})`);
      }
      formRef.current?.reset();
      setUploads((n) => n + 1);
      router.refresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Upload failed");
    } finally {
      setBusy(false);
    }
  };

  return (
    <form ref={formRef} onSubmit={onSubmit} className="flex flex-wrap items-end gap-3">
      <div>
        <label className="label">File</label>
        <input type="file" name="file" required className="input" />
      </div>
      <div>
        <label className="label">Category</label>
        <select name="category" className="input">
          {DOCUMENT_CATEGORIES.map((c) => (
            <option key={c} value={c}>
              {c.charAt(0) + c.slice(1).toLowerCase()}
            </option>
          ))}
        </select>
      </div>
      <LinkPicker key={`entry-${uploads}`} name="entryId" label="Link to transaction (optional)" options={entries} />
      <LinkPicker key={`invoice-${uploads}`} name="invoiceId" label="Link to invoice (optional)" options={invoices} />
      <button className="btn btn-primary" disabled={busy}>
        {busy ? "Uploading…" : "Upload"}
      </button>
      {error && <span className="pb-2 text-sm text-red-600 dark:text-red-400">{error}</span>}
    </form>
  );
}
