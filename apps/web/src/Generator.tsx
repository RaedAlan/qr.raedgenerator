import { useRef, useState } from "react";
import { ArrowRight, Download, Link2, LockKeyhole, QrCode, RefreshCw, RotateCcw, X } from "lucide-react";
import { QRCodeSVG } from "qrcode.react";
import { defaultDesign, type Design } from "@smart-qr/shared";
import { download, scanRisk, staticTarget } from "./qr";

function Color({ label, value, onChange }: { label: string; value: string; onChange: (color: string) => void }) {
  const [draft, setDraft] = useState<string>();
  return <div>
    <label htmlFor={label}>{label}</label>
    <div className="field swatch">
      <input type="color" aria-label={label + " color picker"} value={value}
        onChange={event => onChange(event.target.value.toUpperCase())} />
      <input id={label} value={draft ?? value} maxLength={7} autoComplete="off" spellCheck={false}
        onFocus={event => event.target.select()} onBlur={() => setDraft(undefined)}
        onChange={event => {
          const text = event.target.value.toUpperCase();
          setDraft(text);
          if (/^#?[0-9A-F]{6}$/.test(text)) onChange("#" + text.replace("#", ""));
        }} />
    </div>
  </div>;
}

export function Colors({ design, change }: { design: Design; change: (design: Design) => void }) {
  return <section className="colors">
    <div className="row">
      <h2>Colors</h2>
      <button type="button" className="text-button small" onClick={() => change(defaultDesign)}>
        <RotateCcw size={15} />Reset
      </button>
    </div>
    <div className="pair">
      <Color label="Foreground" value={design.foreground} onChange={foreground => change({ ...design, foreground })} />
      <Color label="Background" value={design.background} onChange={background => change({ ...design, background })} />
    </div>
    {scanRisk(design) && <p role="alert" className="warning">Low contrast or inverted colors may prevent scanning. Choose darker ink on a lighter background.</p>}
  </section>;
}

type Format = "PNG" | "SVG";

export function Formats({ format, select }: { format: Format; select: (format: Format) => void }) {
  return <fieldset>
    <legend>Download format</legend>
    <div className="pair">
      {(["PNG", "SVG"] as const).map(item =>
        <label className="format" key={item}>
          <input type="radio" name="format" checked={format === item} onChange={() => select(item)} />
          {item}<span>{item === "PNG" ? "Image" : "Vector"}</span>
        </label>)}
    </div>
  </fieldset>;
}

export function Preview({ value, design, format, hint }: {
  value: string; design: Design; format: Format; hint?: string;
}) {
  const svg = useRef<SVGSVGElement>(null);
  const [error, setError] = useState(false);
  async function save() {
    if (!svg.current) return;
    setError(false);
    try {
      await download(svg.current, format);
    } catch {
      setError(true);
    }
  }
  return <section className="preview" aria-label="QR code preview">
    <div className="live"><span className={value ? "dot" : ""} />{value ? "Live preview" : "Preview"}</div>
    <div className="scanner">
      <div className="paper">
        {value ? <QRCodeSVG value={value} ref={svg} size={1024} level="M" marginSize={4}
          fgColor={design.foreground} bgColor={design.background} aria-label="QR code" />
          : <QrCode size={96} aria-hidden="true" />}
      </div>
    </div>
    <button type="button" className="primary download" disabled={!value} onClick={save}>
      <Download size={19} /> Download {format}
    </button>
    {error && <p role="alert">Export failed. Try another format.</p>}
    {hint && <p className="small">{hint}</p>}
  </section>;
}

export default function Generator({ signedIn, concept }: { signedIn: boolean; concept: string }) {
  const [target, setTarget] = useState("https://example.com");
  const [dynamic, setDynamic] = useState(false);
  const [design, setDesign] = useState(defaultDesign);
  const [format, setFormat] = useState<Format>("PNG");
  const input = useRef<HTMLInputElement>(null);
  const url = staticTarget(target);
  const intro = <div className="intro">
    <h1>{concept === "3" ? "Make a QR code" : concept === "2" ? "Create a QR code" : "QR code generator"}</h1>
    {concept !== "2" && <p>Turn a link into a custom QR code in seconds.</p>}
  </div>;
  return <main id="main" className="generator">
    {concept !== "2" && intro}
    <div className="studio">
      <div className="controls">
        {concept === "2" && intro}
        <div className="switch" role="group" aria-label="QR type">
          <button aria-pressed={!dynamic} onClick={() => setDynamic(false)}><QrCode />Static QR</button>
          <button aria-pressed={dynamic} onClick={() => setDynamic(true)}><RefreshCw />Dynamic QR</button>
        </div>
        {dynamic ? <div className="stack">
          <h2>Change the destination after printing</h2>
          <p>A dynamic QR code points to a permanent short URL. Update where it leads from your dashboard and keep the same image.</p>
          <p>Save a name, destination and colors with a verified account. Your static draft stays on this device.</p>
          <a className="primary" href={signedIn ? "/dashboard/qr-codes/new" : "/register"}>
            {signedIn ? "Create QR code" : "Create account"} <ArrowRight />
          </a>
          {!signedIn && <a href="/login">Sign in to your dashboard</a>}
        </div> : <>
          <div>
            <label htmlFor="target">Destination URL</label>
            <div className="field">
              <Link2 />
              <input ref={input} id="target" type="url" value={target} autoComplete="off" spellCheck={false}
                placeholder="https://example.com" maxLength={2048} aria-describedby="guidance"
                aria-invalid={!!target && !url} onFocus={e => e.target.select()}
                onChange={event => setTarget(event.target.value)} />
              {target && <button type="button" aria-label="Clear URL" className="icon" onClick={() => {
                setTarget(""); input.current?.focus();
              }}><X size={17}/></button>}
            </div>
            <p className="small" id="guidance" aria-live="polite">{target && !url
              ? "Enter an HTTP or HTTPS URL without credentials, up to 2,048 bytes."
              : "Static codes have a fixed destination once printed."}</p>
          </div>
          <Colors design={design} change={setDesign} />
          {concept && <div className="inks" role="group" aria-label="Quick ink colors">
            {[defaultDesign.foreground, "#5140C8", "#174DAD", "#006750", "#A62960", "#9C421B"].map(ink =>
              <button key={ink} aria-label={"Use ink " + ink} aria-pressed={design.foreground === ink}
                style={{ background: ink }} onClick={() => setDesign({ ...design, foreground: ink })} />)}
          </div>}
          <Formats format={format} select={setFormat} />
        </>}
      </div>
      {dynamic ? <div className="preview"><div className="scanner illustration"><RefreshCw size={84} /></div>
        <strong>One code, editable destination</strong></div> :
        <Preview value={url} design={design} format={format} />}
    </div>
    {!dynamic && <p className="privacy"><LockKeyhole size={16} />Your URL stays on this device. No account needed.</p>}
  </main>;
}
