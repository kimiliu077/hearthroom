"use client";

import { FormEvent, useEffect, useState } from "react";
import Link from "next/link";
import "../account-action.css";

const API = process.env.NEXT_PUBLIC_API_URL || "http://127.0.0.1:8000";

export default function ResetPassword() {
  const [token, setToken] = useState("");
  const [message, setMessage] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [done, setDone] = useState(false);

  useEffect(() => {
    const value = new URLSearchParams(location.hash.slice(1)).get("token") || "";
    setToken(value);
    history.replaceState({}, "", location.pathname);
    if (!value) setMessage("This link is invalid or expired.");
  }, []);

  const submit = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    // The reset token is single-use server-side: a second submit after a
    // success used to overwrite the success message with "invalid or
    // expired", which made users think the update had failed even though
    // the password had already changed. Block repeat submits instead.
    if (submitting || done || !token) return;
    setSubmitting(true);
    const password = new FormData(e.currentTarget).get("password");
    try {
      const r = await fetch(`${API}/auth/password/reset`, {
        method: "POST",
        credentials: "include",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ token, password }),
      });
      const data = await r.json().catch(() => ({}));
      if (r.ok) {
        // Do not stay on the reset page: hand the new credentials to the
        // sign-in page via sessionStorage (same tab only, cleared on
        // first read there, never in the URL or localStorage) and go there.
        try {
          sessionStorage.setItem(
            "cr_signin_prefill",
            JSON.stringify({
              email: data.email || "",
              password: String(password || ""),
              message: "Password updated. Sign in to continue.",
            }),
          );
        } catch {}
        window.location.href = "/?mode=signin";
        return;
      } else {
        setMessage(data.detail || "This link is invalid or expired.");
      }
    } catch {
      setMessage("Password reset is temporarily unavailable. Please try again.");
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <main className="account-action-shell">
      <form className="account-action-card" onSubmit={submit}>
        <Link href="/">← CommonRoom</Link>
        <h1>Choose a new password</h1>
        <input
          className="field"
          name="password"
          type="password"
          minLength={10}
          autoComplete="new-password"
          required
          disabled={done}
        />
        {message && <p role="status">{message}</p>}
        <button disabled={!token || submitting || done}>
          {submitting ? "Updating…" : done ? "Password updated" : "Update password"}
        </button>
        {done && (
          <Link className="button-link" href="/?mode=signin">
            Sign in
          </Link>
        )}
      </form>
    </main>
  );
}
