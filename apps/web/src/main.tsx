import { lazy, Suspense, useEffect, useState } from "react";
import { createRoot } from "react-dom/client";
import { LogOut, Menu, X } from "lucide-react";
import { api, message, type User } from "./api";
import Generator from "./Generator";
import "./style.css";
import "./concepts.css";

const Dashboard = lazy(() => import("./Dashboard"));
const Account = lazy(() => import("./Account"));
const Information = lazy(() => import("./Information"));
const Report = lazy(() => import("./Report"));

const path = location.pathname.replace(/\/+$/, "") || "/";
const concept = /^\/[123]$/.test(path) ? path.slice(1) : "";
if (concept) document.body.dataset.concept = concept;
const dashboard = path === "/dashboard" || path.startsWith("/dashboard/");
const accounts = ["/login", "/register", "/verify", "/resend", "/password-reset"];

function takeToken() {
  const token = new URLSearchParams(location.hash.slice(1)).get("token");
  if (token !== null) history.replaceState(null, "", path);
  return token;
}

const publicPages = { "/": "Generator", "/features": "Features", "/help": "Help", "/status": "Status" };
const privatePages = { "/dashboard": "Overview", "/dashboard/qr-codes": "QR codes", "/dashboard/links": "Short links", "/dashboard/settings": "Settings" };

function Header({ signedIn }: { signedIn: boolean }) {
  const [open, setOpen] = useState(false);
  const [error, setError] = useState("");
  async function logout() {
    try {
      await api("auth/logout", "POST");
      location.replace("/");
    } catch (error) {
      setError(message(error));
    }
  }
  return <header>
    <a href="#main" className="skip">Skip to content</a>
    <div className="bar">
      <a href={concept ? path : "/"} className="brand" aria-label="QR Paper home">
        <svg width="37" height="37" viewBox="0 0 36 36" fill="currentColor" aria-hidden="true">
          <path d="M0 7Q0 0 7 0H25L36 11V29Q36 36 29 36H7Q0 36 0 29Z" fill="var(--blue)"/>
          <path d="M25 0V11H36" fill="white" opacity=".5"/>
          <g stroke="white" strokeWidth="3" fill="none">
            <rect x="7.5" y="7.5" width="7" height="7" rx="1"/>
            <path d="M19 8h3v7h7"/>
            <rect x="7.5" y="21.5" width="7" height="7" rx="1"/>
          </g>
          <path fill="white" d="M20 20h5v5h-5zm5 5h5v5h-5zm2-5h3v3h-3zm-7 7h3v3h-3z"/>
        </svg>QR Paper
      </a>
      <button className="icon menu" aria-expanded={open} aria-controls="links" aria-label="Menu"
        onClick={() => setOpen(!open)}>{open ? <X /> : <Menu />}</button>
      <div id="links" className={open ? "navigation open" : "navigation"}>
        <nav aria-label="Main">
          {Object.entries(dashboard ? privatePages : publicPages).map(([href, label]) =>
            <a key={href} href={concept && href === "/" ? path : href} aria-current={(concept ? "/" : path) === href || (dashboard && href !== "/dashboard" && path.startsWith(href + "/")) ? "page" : undefined}>{label}</a>)}
        </nav>
        <div className="actions">
          {dashboard ? <button className="text-button" onClick={logout}><LogOut />Sign out</button>
            : signedIn ? <a key="dashboard" className="primary" href="/dashboard">Dashboard</a>
            : <><a className="signin" href="/login">Sign in</a><a className="primary" href="/register">Create account</a></>}
        </div>
      </div>
    </div>
    {error && <p role="alert">{error}</p>}
  </header>;
}

function App() {
  const [signedIn, setSignedIn] = useState(false);
  const [token, setToken] = useState(takeToken);
  useEffect(() => {
    const readLink = () => {
      if (path === "/verify" || path === "/password-reset") {
        const value = takeToken();
        if (value !== null) setToken(value);
      }
    };
    if (!dashboard) api<User>("auth/session").then(() => setSignedIn(true)).catch(() => {});
    const restore = (event: PageTransitionEvent) => {
      if (event.persisted && (dashboard || accounts.includes(path))) location.reload();
    };
    window.addEventListener("pageshow", restore);
    window.addEventListener("hashchange", readLink);
    return () => {
      window.removeEventListener("pageshow", restore);
      window.removeEventListener("hashchange", readLink);
    };
  }, []);
  return <>
    <Header signedIn={signedIn} />
    <Suspense fallback={<main id="main" role="status">Loading…</main>}>
      {path === "/" || concept ? <Generator signedIn={signedIn} concept={concept || "3"} /> :
        dashboard ? <Dashboard path={path} /> :
        path === "/abuse" ? <Report /> :
        accounts.includes(path) ? <Account key={token} path={path} token={token} /> :
        <Information path={path} />}
    </Suspense>
    {path !== "/abuse" && <footer><a href="/abuse">Report a suspicious link</a>{" · "}
      <a href="/policies">Service policies</a>{" · "}<a href="/help">Support</a></footer>}
  </>;
}

// React supplies the title on every secondary route, including pre-rendered pages.
if (path !== "/" && !concept) document.head.querySelector("title")?.remove();
createRoot(document.getElementById("root")!).render(<App />);
