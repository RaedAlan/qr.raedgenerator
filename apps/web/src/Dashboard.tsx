import { useState, type FormEvent } from "react";
import { ArrowLeft, ChevronRight, Copy, ExternalLink, Link2, Plus, QrCode, Search } from "lucide-react";
import { defaultDesign, type Design } from "@smart-qr/shared";
import { api, ApiFailure, message, useQuery, type User } from "./api";
import { Colors, Formats, Preview } from "./Generator";
import Settings from "./Settings";
import Operator from "./Operator";

type Kind = "links" | "qr-codes";
type Resource = {
  id: string; name: string; destinationUrl: string; publicUrl: string;
  status: "ACTIVE" | "DISABLED" | "QUARANTINED" | "BLOCKED"; updatedAt: string; designConfig?: Design; linkId?: string;
};
type Listing = { items: Resource[]; hasMore: boolean };
type Summary = { links: number; qrCodes: number; limit: number; recent: Resource[] };
const label = (kind: Kind) => kind === "links" ? "short link" : "QR code";
const title = (kind: Kind) => kind === "links" ? "Short links" : "QR codes";
const base = (kind: Kind) => "/dashboard/" + kind;

function Pending({ error, retry }: { error?: string; retry: () => void }) {
  return error ? <div className="stack"><p role="alert">{error}</p>
    <button className="secondary" onClick={retry}>Try again</button></div> : <p role="status">Loading…</p>;
}

function Badge({ item }: { item: Resource }) {
  const active = item.status === "ACTIVE";
  return <span className={active ? "badge active" : "badge"}>{item.status[0]}{item.status.slice(1).toLowerCase()}</span>;
}

function Rows({ items }: { items: Resource[] }) {
  return <ul className="items">{items.map(item => {
    const qr = !!item.designConfig;
    return <li key={item.id}>
      <a className="item" href={base(qr ? "qr-codes" : "links") + "/" + item.id}>
        <span className="symbol">{qr ? <QrCode /> : <Link2 />}</span>
        <span className="item-title"><strong>{item.name}</strong><span>{item.destinationUrl}</span></span>
        <time dateTime={item.updatedAt}>{new Date(item.updatedAt).toLocaleDateString()}</time>
        <Badge item={item} /><ChevronRight />
      </a>
    </li>;
  })}</ul>;
}

function Overview({ user }: { user: User }) {
  const query = useQuery<Summary>("overview");
  const summary = query.data;
  const used = summary ? summary.links + summary.qrCodes : 0;
  return <>
    <div className="row wrap">
      <div><h1>Overview</h1><p>{user.displayName || user.email}</p></div>
      {user.role === "OPERATOR" && user.verifiedAt && <a className="secondary" href="/dashboard/operator">Review reports</a>}
    </div>
    {summary && <div className="usage">
      <strong>{used} of {summary.limit} public URLs used</strong>
      <progress value={Math.min(used, summary.limit)} max={summary.limit} aria-label="Public URL usage" />
      <p className="small">Each saved short link or dynamic QR code uses one slot until deleted. Downloads are unlimited.</p>
      {used >= summary.limit && <p className="warning">Limit reached. Existing active URLs still work and you can edit them. Delete an unused URL to free a slot.</p>}
    </div>}
    <div className="pair counts">
      {(["qr-codes", "links"] as const).map(kind => <div className="panel stack" key={kind}>
        <a href={base(kind)}>{kind === "links" ? <Link2 /> : <QrCode />}{title(kind)} <ChevronRight /></a>
        <strong>{summary ? (kind === "links" ? summary.links : summary.qrCodes) : "–"}</strong>
        <a className="primary" href={base(kind) + "/new"}><Plus />Create {label(kind)}</a>
      </div>)}
    </div>
    <section className="panel stack">
      <h2>Recently updated</h2>
      {!summary ? <Pending {...query} /> : summary.recent.length ? <Rows items={summary.recent} /> :
        <p>Your saved QR codes and links will appear here. Choose a creation action above to get started.</p>}
    </section>
  </>;
}

function ListingPage({ kind }: { kind: Kind }) {
  const [params, setParams] = useState({ q: "", status: "", page: 1 });
  const { q, status, page } = params;
  const query = new URLSearchParams({ q, page: String(page), limit: "10", ...(status && { status }) });
  const result = useQuery<Listing>(kind + "?" + query);
  const list = result.data;
  return <>
    <div className="row wrap">
      <h1>{title(kind)}</h1>
      <a className="primary" href={base(kind) + "/new"}><Plus />Create {label(kind)}</a>
    </div>
    <section className="panel stack">
      <form className="filters" onSubmit={e => {
        e.preventDefault();
        setParams({ ...params, q: String(new FormData(e.currentTarget).get("search")).trim(), page: 1 });
      }}>
        <input type="search" name="search" aria-label="Search" placeholder="Name, destination or slug" maxLength={120} />
        <button className="secondary"><Search />Search</button>
        <select aria-label="Status" value={status} onChange={e => setParams({ ...params, status: e.target.value, page: 1 })}>
          <option value="">All statuses</option><option value="ACTIVE">Active</option><option value="DISABLED">Disabled</option>
          <option value="QUARANTINED">Quarantined</option><option value="BLOCKED">Blocked</option>
        </select>
      </form>
      {!list ? <Pending {...result} /> : <>
        {list.items.length ? <Rows items={list.items} /> :
          <p role="status">{q || status ? "No matches. Try another search or status." : "Nothing saved here yet. Create a " + label(kind) + " to get started."}</p>}
        {(page > 1 || list.hasMore) && <div className="row">
          <button className="secondary" disabled={page === 1} onClick={() => setParams({ ...params, page: page - 1 })}>Previous</button>
          <span aria-live="polite">Page {page}</span>
          <button className="secondary" disabled={!list.hasMore} onClick={() => setParams({ ...params, page: page + 1 })}>Next</button>
        </div>}
      </>}
    </section>
  </>;
}

function PublicAddress({ item, setNotice }: { item: Resource; setNotice: (text: string) => void }) {
  async function copy() {
    try {
      await navigator.clipboard.writeText(item.publicUrl);
      setNotice("URL copied.");
    } catch {
      setNotice("Select and copy the address above.");
    }
  }
  return <div className="address stack">
    <div className="row"><h2>{item.designConfig ? "Encoded URL" : "Public URL"}</h2><Badge item={item} /></div>
    <strong data-testid="public-url">{item.publicUrl}</strong>
    {item.designConfig && <p>This address stays fixed after printing. Edit the destination below.</p>}
    {new URL(item.publicUrl).protocol === "http:" && <p className="warning">Local test only. Do not print or distribute this URL.</p>}
    {item.status === "ACTIVE" && <div className="actions wrap">
      <button className="text-button" type="button" onClick={copy}><Copy />Copy URL</button>
      <a href={item.publicUrl} rel="noopener noreferrer" target="_blank"><ExternalLink />Test destination</a>
    </div>}
  </div>;
}

type History = {
  from: string; to: string; timeZone: string; total: number;
  daily: { date: string; visits: number }[];
};

function Visits({ id }: { id: string }) {
  const { data, error, retry } = useQuery<History>("analytics/" + id);
  const peak = Math.max(1, ...data?.daily.map(day => day.visits) ?? []);
  return <section className="panel stack">
    <div className="row wrap"><h2>Recorded visits</h2>
      <button className="text-button" onClick={retry}>Refresh visits</button>
    </div>
    {error ? <p role="alert">{error}</p> : !data ? <p>Loading visits…</p> : <>
      <div><strong className="total">{data.total.toLocaleString()}</strong>
        <p>{data.from} – {data.to} ({data.timeZone})</p></div>
      {data.daily.length ? <ol className="history" aria-label="Visits by day">
        {data.daily.map(day => <li key={day.date}><time dateTime={day.date}>{day.date}</time>
          <span aria-hidden="true"><i style={{ width: (100 * day.visits / peak) + "%" }} /></span>
          <strong>{day.visits.toLocaleString()}</strong></li>)}
      </ol> : <p>No visits recorded in this period.</p>}
      <p className="small">This total covers only the last 90 UTC days, including today. Days without recorded visits are omitted.
        Bots, repeat requests and shared links count as visits. Visits don’t confirm QR scans.
        Counts can lag or miss visits during outages, restarts or heavy traffic.</p>
    </>}
  </section>;
}

function Editor({ kind, initial }: { kind: Kind; initial?: Resource }) {
  const qr = kind === "qr-codes";
  const [item, setItem] = useState(initial);
  const [name, setName] = useState(item?.name ?? "");
  const [target, setTarget] = useState(item?.destinationUrl ?? "");
  const [design, setDesign] = useState(item?.designConfig ?? defaultDesign);
  const [format, select] = useState<"PNG" | "SVG">("PNG");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const disabled = !!item && item.status !== "ACTIVE";
  const heading = item ? "Manage " + label(kind) : "Create " + label(kind);

  async function mutate(action: "save" | "disable" | "delete") {
    if (action !== "save" && !window.confirm((action === "disable" ? "Disable" : "Delete") +
      " this " + label(kind) + "? Shared URLs" + (qr ? " and printed codes" : "") +
      " will stop working permanently. This cannot be undone.")) return;
    setBusy(true);
    setNotice("");
    setError("");
    try {
      const path = kind + (item ? "/" + item.id : "");
      if (action === "delete") {
        await api(path, "DELETE");
        location.replace(base(kind));
        return;
      }
      const payload = action === "disable" ? { status: "DISABLED" } :
        { name, destinationUrl: target, ...(qr && { designConfig: design }) };
      const saved = await api<Resource>(path, item ? "PATCH" : "POST", payload);
      if (!item) history.replaceState(null, "", base(kind) + "/" + saved.id);
      setItem(saved);
      setName(saved.name);
      setTarget(saved.destinationUrl);
      if (saved.designConfig) setDesign(saved.designConfig);
      setNotice(action === "disable" ? "Disabled." : item ? "Changes saved." : "Saved. Your public URL is ready.");
      if (!item) window.scrollTo(0, 0);
    } catch (err) {
      if (err instanceof ApiFailure && err.code === "UNAUTHENTICATED") location.replace("/login");
      setError(err instanceof ApiFailure && err.code === "INVALID_REQUEST" ?
        "Enter a name and a valid HTTP or HTTPS destination without credentials or a redirect loop." : message(err));
    } finally {
      setBusy(false);
    }
  }

  function submit(event: FormEvent) {
    event.preventDefault();
    void mutate("save");
  }

  return <>
    <a className="back" href={base(kind)}><ArrowLeft />{title(kind)}</a>
    <h1>{heading}</h1>
    <div className={item && (!qr || disabled) ? "manage-grid" : "stack"}>
      <div className={qr && item && !disabled ? "studio editor" : "panel editor"}>
        <div className="stack">
          {item && <PublicAddress item={item} setNotice={setNotice} />}
          {disabled && item?.status !== "DISABLED" && <p className="warning">An operator restricted this URL. Redirects and editing are paused.</p>}
          {notice && <p role="status">{notice}</p>}
          {!disabled && <form onSubmit={submit}>
            <fieldset className="stack" disabled={busy} onChange={() => setNotice("")}>
              <label>Name<input required maxLength={120} value={name} onChange={e => setName(e.target.value)} /></label>
              <label>Destination URL<input type="url" placeholder="https://example.com" required maxLength={2048}
                value={target} onChange={e => setTarget(e.target.value)} /></label>
              {qr && <Colors design={design} change={value => { setDesign(value); setNotice(""); }} />}
              <button className="primary">{item ? "Save changes" : heading}</button>
            </fieldset>
          </form>}
          {error && <p role="alert">{error}</p>}
          {item && <div className="actions danger">
            {!disabled && <button type="button" onClick={() => mutate("disable")} disabled={busy}>Disable</button>}
            <button type="button" onClick={() => mutate("delete")} disabled={busy}>Delete</button>
          </div>}
        </div>
        {qr && item && !disabled && <div className="export stack">
          <Formats format={format} select={select} />
          <Preview value={item.publicUrl} design={design} format={format} hint="Downloads use the preview colors. Save changes to keep them." />
        </div>}
      </div>
      {item && <Visits id={item.linkId ?? item.id} />}
    </div>
  </>;
}

function Existing({ kind, id }: { kind: Kind; id: string }) {
  const query = useQuery<Resource>(kind + "/" + id);
  return query.data ? <Editor kind={kind} initial={query.data} /> : <Pending {...query} />;
}

export default function Dashboard({ path }: { path: string }) {
  const { data: user, ...query } = useQuery<User>("auth/session");
  const [, , kind, id, extra] = path.split("/");
  const valid = (kind === "links" || kind === "qr-codes") && !extra;
  return <main className="dashboard stack" id="main">
    <title>{(valid ? title(kind) : "Dashboard") + " · QR.RaedGenerator"}</title>
    {!user ? <Pending {...query} /> : <>
      {!user.verifiedAt && <p className="warning">Verify your email before creating public URLs. <a href="/resend">Resend verification email</a></p>}
      {!kind ? <Overview user={user} /> : path === "/dashboard/settings" ? <Settings user={user} /> :
        path === "/dashboard/operator" && user.role === "OPERATOR" && user.verifiedAt ? <Operator /> :
        !valid ? <p>Page not found. <a href="/dashboard">Open overview</a></p> :
        !id ? <ListingPage kind={kind} /> : id !== "new" ? <Existing kind={kind} id={id} /> :
          user.verifiedAt ? <Editor kind={kind} /> : <a href="/dashboard">Return to overview</a>}
    </>}
  </main>;
}
