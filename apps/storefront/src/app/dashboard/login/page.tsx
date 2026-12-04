"use client";

import { FormEvent, useState } from "react";
import { useRouter } from "next/navigation";

export default function DashboardLogin() {
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const router = useRouter();

  async function submit(event: FormEvent) {
    event.preventDefault(); setBusy(true); setError("");
    try {
      const response = await fetch("/api/admin/session", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ email, password }) });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error || "No pudimos iniciar sesión");
      const order = new URLSearchParams(window.location.search).get("order") ?? "";
      router.replace(`/dashboard${/^NQN-[A-Z0-9-]{8,40}$/.test(order) ? `?order=${encodeURIComponent(order)}` : ""}`); router.refresh();
    } catch (e) { setError(e instanceof Error ? e.message : "No pudimos iniciar sesión"); }
    finally { setBusy(false); }
  }

  return <main className="admin-page login-page"><a className="brand" href="/"><span className="brand-mark">N</span><span><strong>Nutre Store</strong><small>Panel privado</small></span></a><form className="login-card" onSubmit={submit}><span className="eyebrow">Acceso del titular</span><h1>Ingresar al panel</h1><label>Correo<input autoComplete="username" type="email" required value={email} onChange={(e) => setEmail(e.target.value)} /></label><label>Contraseña<input autoComplete="current-password" type="password" required value={password} onChange={(e) => setPassword(e.target.value)} /></label>{error && <p className="form-error" role="alert">{error}</p>}<button className="primary-button" disabled={busy}>{busy ? "Ingresando…" : "Ingresar"}</button><a className="back-link" href="/">Volver a la tienda</a></form></main>;
}
