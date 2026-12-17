import { useState, type FormEvent } from "react";
import { reasons } from "@smart-qr/shared";
import { api, message } from "./api";

export default function Report() {
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [sent, setSent] = useState(false);
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const data = Object.fromEntries(new FormData(event.currentTarget));
    setError("");
    setBusy(true);
    try {
      await api("abuse-reports", "POST", data);
      setSent(true);
    } catch (err) {
      setError(message(err));
    } finally {
      setBusy(false);
    }
  }
  return <main id="main" className="narrow panel stack">
    <title>Report a suspicious link · QR.RaedGenerator</title>
    <h1>Report a suspicious link</h1>
    {sent ? <p role="status">Report received. An operator can now review this URL.</p> : <>
      <p>Paste the QR.RaedGenerator short URL without opening it. You can report it without signing in.</p>
      <form onSubmit={submit}>
        <fieldset className="stack" disabled={busy}>
          <label>Public short URL<input type="url" name="publicUrl" required maxLength={2048} /></label>
          <div><label htmlFor="reason">Reason</label>
          <select id="reason" name="reason" required defaultValue="">
            <option disabled value="">Choose a reason</option>
            {reasons.map(reason => <option key={reason}>{reason}</option>)}
          </select></div>
          <button className="primary">Send report</button>
        </fieldset>
      </form>
      {error && <p role="alert">{error}</p>}
    </>}
    <a href="/">Return home</a>
  </main>;
}
