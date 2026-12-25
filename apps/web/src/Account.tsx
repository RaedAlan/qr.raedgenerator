import { useState, type FormEvent } from "react";
import { ArrowRight, QrCode } from "lucide-react";
import { api, ApiFailure, message } from "./api";

type Screen = { title: string; action: string; endpoint: string; email?: boolean; password?: boolean; success: string };

const login: Screen = {
  title: "Welcome back", action: "Sign in", endpoint: "login", email: true, password: true, success: "",
};
const register: Screen = {
  title: "Create account", action: "Create account", endpoint: "register", email: true, password: true,
  success: "Check your email for a verification link. Already registered? Sign in or request another link.",
};
const verify: Screen = {
  title: "Verify your email", action: "Verify email", endpoint: "verify",
  success: "Email verified. Sign in to create your first QR code or short link.",
};
const resend: Screen = {
  title: "Resend verification", action: "Send verification email", endpoint: "verify/resend", email: true,
  success: "If your account needs verification, a new link is on its way. Use the newest email.",
};
const reset: Screen = {
  title: "Forgot your password?", action: "Send reset link", endpoint: "password-reset", email: true,
  success: "If your account exists, check your inbox for a reset link. It expires in 30 minutes.",
};
const confirm: Screen = {
  title: "Set a new password", action: "Update password", endpoint: "password-reset/confirm", password: true,
  success: "Password updated. Sign in again with your new password.",
};

export default function Account({ path, token }: { path: string; token: string | null }) {
  const screen = path === "/register" ? register : path === "/login" ? login :
    path === "/verify" ? verify : path === "/resend" ? resend : token ? confirm : reset;
  const [error, setError] = useState(screen === verify && !token ? "This link is incomplete. Request a new one." : "");
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState(false);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const fields = Object.fromEntries(new FormData(event.currentTarget));
    setBusy(true);
    setError("");
    try {
      await api("auth/" + screen.endpoint, "POST",
        screen === verify || screen === confirm ? { ...fields, token } : fields);
      if (screen === login) {
        location.replace("/dashboard");
        return;
      }
      setDone(true);
    } catch (error) {
      setError(error instanceof ApiFailure && error.code === "INVALID_REQUEST" && !screen.email
        ? "This link is invalid. Request a new email." : message(error));
    } finally {
      setBusy(false);
    }
  }

  return <main className={screen === login ? "account panel stack login" : "account panel stack"} id="main">
    <title>{screen.title + " · QR Paper"}</title>
    {screen === login ? <div className="login-intro">
      <div className="login-print" aria-hidden="true"><QrCode size={44} strokeWidth={2.3} /></div>
      <h1>{screen.title}</h1>
      <p>Sign in to manage your QR codes and short links.</p>
    </div> : <h1>{screen.title}</h1>}
    {done ? <p role="status">{screen.success}</p> :
      <form onSubmit={submit} className="stack">
        {screen.email && <label>Email address<input type="email" name="email" autoComplete="email" maxLength={254} required /></label>}
        {screen.password && <label>{screen === confirm ? "New password" : "Password"}
          <input type="password" name="password" autoComplete={screen === login ? "current-password" : "new-password"}
            minLength={12} maxLength={256} required />
          {screen !== login && <span className="small">Use at least 12 characters.</span>}
        </label>}
        {error && <p role="alert">{error}</p>}
        {screen === login && <a className="login-reset" href="/password-reset">Forgot password?</a>}
        {(screen !== verify || token) && <button className="primary" disabled={busy}>{busy ? "Please wait…" : screen.action}
          {screen === login && <ArrowRight size={19} aria-hidden="true" />}
        </button>}
      </form>}
    {screen === login ? <div className="login-links">
      <p>New to QR Paper? <a href="/register">Create account</a></p>
      <a href="/resend">Resend verification email</a>
    </div> :
      <a href="/login">Sign in</a>}
    {(screen === register || (screen === verify && !done)) && <a href="/resend">Resend verification email</a>}
    {screen === confirm && !done && <a href="/password-reset">Request a new reset link</a>}
  </main>;
}
