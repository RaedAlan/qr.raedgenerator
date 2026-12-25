import { useEffect, useState } from "react";
import { getServiceStatus, readinessPath, type ServiceStatus } from "@smart-qr/shared";

const messages = {
  checking: "Checking connection…",
  ready: "API and database connected",
  "database-unavailable": "Database unavailable. Try again in a moment.",
  unreachable: "API unreachable. Check your connection and try again.",
};

function Status() {
  const [status, setStatus] = useState<ServiceStatus | "checking">("checking");
  async function check() {
    setStatus("checking");
    try {
      const response = await fetch(readinessPath, { signal: AbortSignal.timeout(8000) });
      setStatus(await getServiceStatus(response));
    } catch {
      setStatus("unreachable");
    }
  }
  useEffect(() => { void check(); }, []);
  return <>
    <p role="status" data-service-status={status}>{messages[status]}</p>
    <button className="secondary" onClick={check} disabled={status === "checking"}>Check again</button>
    <p>Static generation works in your browser even if the API is offline.</p>
  </>;
}

export default function Information({ path }: { path: string }) {
  const pages: Record<string, string> = { "/features": "Features", "/help": "Help", "/status": "Service status", "/policies": "Service policies" };
  const title = pages[path] ?? "Page not found";
  return <main id="main" className="narrow panel stack">
    <title>{(path === "/features" ? "Static vs dynamic QR codes and short links" :
      path === "/help" ? "How to create, print and update QR codes" : title) + " · QR Paper"}</title><h1>{title}</h1>
    {path === "/policies" ? <>
      <p>Service operator: QR.RaedGenerator</p>
      <h2>Terms and limits</h2>
      <p>Static QR codes contain your URL. Test your image before printing. Keep your account secure and share only content you have permission to publish. Check the dashboard for your current creation limit. Reaching it leaves existing links and destination edits available.</p>
      <h2>Privacy</h2>
      <p>Static destinations stay in this browser. We store your email, account details, password hash, sessions and managed links and designs. Our email provider processes account messages. Never put private information in a public link.</p>
      <p>We count visits by link and UTC date for 90 days. Bots and repeat visits count and some visits may be missed. We use IP addresses temporarily to limit traffic. Product analytics do not store visitor IP addresses. Moderation audits and resolved reports expire after 14 days. Open reports remain for review.</p>
      <h2>Acceptable use</h2>
      <p>Phishing, malware, spam and illegal content are prohibited. We may restrict reported links during review, disable abuse and restore cleared links. <a href="/abuse">Report a suspicious link</a>.</p>
      <h2>Continuity and deletion</h2>
      <p>We aim to keep legitimate links working without a subscription. Outages, legal obligations, abuse or service closure can interrupt access. If we close the service, we aim to give advance notice and time to export.</p>
      <p>Export mappings and QR settings from account settings before deletion. Deleting a link or account breaks the corresponding printed codes. We keep slug reservations to prevent reuse. Copies may remain in protected backups until rotation.</p>
      <a href="/help">Get help</a>
    </> : path === "/status" ? <Status /> : path === "/features" ? <>
      <h2>Static QR codes</h2><p>For a permanent page like a portfolio, encode its URL directly. Your browser makes the image locally. The printed destination is fixed.</p>
      <h2>Dynamic QR codes</h2><p>For a changing menu or event, print one stable short URL. Sign in to update its destination or download a fresh design.</p>
      <h2>Short links</h2><p>Create a separate link for a newsletter or chat so it has its own address. Manage it independently from a printed QR code.</p>
      <h2>What happens when a menu changes?</h2>
      <p>If you replace a PDF at the same web address, a static code still works. If each menu gets a new address, use a dynamic code. Edit the destination of the existing code and scan the original print to check the new menu.</p>
      <p>A dynamic code depends on its redirect. Deleting it breaks existing prints. Read the <a href="/policies">continuity policy</a> and <a href="/help">print checklist</a> before ordering copies.</p>
      <a href="/register">Create an account</a>
    </> : path === "/help" ? <>
      <h2>How do I test a print?</h2>
      <p>Download SVG for a layout you need to resize. Keep the square proportions and the clear margin on every side. Print one copy at the final size on the intended material.</p>
      <p>Scan it from your reader’s distance in bright and dim light. If the camera struggles, try a larger code, darker ink or a matte finish. Open the result and check the full destination before printing the batch.</p>
      <h2>Do QR codes expire?</h2>
      <p>A static code keeps the same URL, even if that page disappears. A dynamic code also needs an active redirect. <a href="/features">Compare static and dynamic codes</a> before choosing one.</p>
      <h2>How do I create a QR code?</h2><p>Replace the example with a full https:// or http:// URL. Choose dark ink and a light background. Use PNG for an image or SVG for a scalable file. Keep the blank border intact and test a sample scan.</p>
      <h2>Can I change a printed code?</h2><p>Static destinations are fixed. For a dynamic code, open QR codes in your dashboard, select its name, change the destination and save. Test the public URL. Color changes only affect future downloads.</p>
      <h2>Why can’t I create a dynamic code?</h2><p>Verify your email first. If a link expired, <a href="/resend">request another email</a>. Local test URLs only work on the computer hosting the app. Keep them off printed materials.</p>
      <h2>Having trouble signing in?</h2><p><a href="/password-reset">Reset your password</a> or <a href="/status">check service status</a>.</p>
    </> : <p>Check the address or return to the generator.</p>}
    {(path === "/help" || path === "/policies") && <p>Contact support at <a href="mailto:alnanraed@gmail.com">alnanraed@gmail.com</a>.</p>}
    <a href="/">Open generator</a>
  </main>;
}
