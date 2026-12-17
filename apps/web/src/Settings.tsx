import { useState, type FormEvent, type ReactNode } from "react";
import { Download } from "lucide-react";
import { api, message, type User } from "./api";

function SettingsForm({ method, children }: { method: "DELETE" | "PATCH" | "POST"; children: ReactNode }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [saved, setSaved] = useState(false);
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const data = Object.fromEntries(new FormData(event.currentTarget));
    setBusy(true);
    setError("");
    try {
      await api(method === "POST" ? "account/password" : "account", method, data);
      if (method === "PATCH") setSaved(true);
      else location.replace(method === "DELETE" ? "/" : "/login");
    } catch (err) {
      setError(message(err));
    } finally {
      setBusy(false);
    }
  }
  return <form onSubmit={submit}>
    <fieldset className="stack" disabled={busy} onChange={() => setSaved(false)}>
      {children}
      {saved && <p role="status">Name saved.</p>}
      {error && <p role="alert">{error}</p>}
    </fieldset>
  </form>;
}

function CurrentPassword() {
  return <label>Current password<input type="password" name="currentPassword" autoComplete="current-password" required maxLength={256} /></label>;
}

export default function Settings({ user }: { user: User }) {
  return <>
    <h1>Settings</h1>
    <div className="pair settings">
      <section className="panel stack">
        <h2>Account</h2>
        <p>{user.email} · {user.verifiedAt ? "Verified" : "Unverified"}</p>
        <SettingsForm method="PATCH">
          <label>Display name<input name="displayName" defaultValue={user.displayName ?? ""} autoComplete="name" required maxLength={80} /></label>
          <button className="secondary">Save name</button>
        </SettingsForm>
      </section>
      <section className="panel stack">
        <h2>Security</h2>
        <p>Changing your password signs you out on all devices.</p>
        <SettingsForm method="POST">
          <CurrentPassword />
          <label>New password (12 or more characters)<input type="password" name="newPassword" autoComplete="new-password" required minLength={12} maxLength={256} /></label>
          <button className="secondary">Change password</button>
        </SettingsForm>
      </section>
    </div>
    <section className="panel stack">
      <h2>Export your URLs</h2>
      <p>Save a JSON copy of your short URLs, destinations and QR designs before deleting your account. Keep it private.</p>
      <a className="secondary" href="/api/v1/account/export" download><Download />Download export</a>
    </section>
    <section className="panel stack">
      <h2>Delete account</h2>
      <p>Deletion is permanent. All devices will sign out. Your short links and printed dynamic QR codes will stop working.
        Their addresses can never be reused. Your profile, mappings, designs and visit counts will be removed.
        Static QR codes will keep working.</p>
      <details>
        <summary>Confirm account deletion</summary>
        <SettingsForm method="DELETE">
          <CurrentPassword />
          <label>Type DELETE to confirm<input name="confirmation" required pattern="DELETE" autoComplete="off" /></label>
          <button className="primary destructive">Permanently delete account</button>
        </SettingsForm>
      </details>
    </section>
  </>;
}
