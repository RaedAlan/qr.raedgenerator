import { useState } from "react";
import { api, message, useQuery } from "./api";

type Case = {
  id: string; slug: string; updatedAt: string; destinationUrl: string; status: string;
  moderation: "CLEAR" | "QUARANTINED" | "BLOCKED"; reports: { reason: string; createdAt: string }[];
};

export default function Operator() {
  const [page, setPage] = useState(1);
  const queue = useQuery<{ items: Case[]; hasMore: boolean }>("operator/reports?page=" + page);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  async function act(item: Case, action: string) {
    if (!window.confirm(action + " /" + item.slug + "? This resolves all open reports for this URL.")) return;
    setBusy(true);
    setError("");
    try {
      await api("operator/links/" + item.id, "POST", { action, updatedAt: item.updatedAt });
      queue.retry();
    } catch (err) {
      setError(message(err));
    } finally {
      setBusy(false);
    }
  }
  return <>
    <div className="row wrap"><h1>Review reports</h1>
      <button className="secondary" onClick={() => { setError(""); queue.retry(); }}>Refresh queue</button>
    </div>
    <p>Check the current destination without following it. Restoring a URL clears operator restrictions. Owner-disabled URLs stay disabled.</p>
    {(error || queue.error) && <p role="alert">{error || queue.error}</p>}
    {!queue.data && !queue.error && <p role="status">Loading reports…</p>}
    {queue.data?.items.length === 0 && <p>No reports or restricted URLs on this page.</p>}
    {queue.data?.items.map(item => <section className="panel stack" key={item.id}>
      <h2>/{item.slug}</h2>
      <p>{item.destinationUrl}</p>
      <p>Owner status · {item.status} &nbsp; Moderation · {item.moderation}</p>
      {item.reports.length > 0 && <details open>
        <summary>Open reports (latest 20)</summary>
        <ul>{item.reports.map((report, index) => <li key={index}>
          {report.reason} · {new Date(report.createdAt).toLocaleString()}
        </li>)}</ul>
      </details>}
      <fieldset disabled={busy} className="actions wrap">
        {item.moderation === "CLEAR" && <button className="secondary" onClick={() => act(item, "QUARANTINE")}>Quarantine</button>}
        {item.moderation !== "BLOCKED" && <button className="secondary" onClick={() => act(item, "DISABLE")}>Disable</button>}
        {item.moderation !== "CLEAR" && <button className="secondary" onClick={() => act(item, "RESTORE")}>Restore</button>}
        {!!item.reports.length && <button className="text-button" onClick={() => act(item, "DISMISS")}>Dismiss reports</button>}
      </fieldset>
    </section>)}
    <div className="row">
      <button className="secondary" disabled={page === 1} onClick={() => setPage(page - 1)}>Previous</button>
      <span>Page {page}</span>
      <button className="secondary" disabled={!queue.data?.hasMore} onClick={() => setPage(page + 1)}>Next</button>
    </div>
  </>;
}
