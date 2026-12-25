import { readFileSync, rmSync, writeFileSync } from "node:fs";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import Information from "./apps/web/src/Information.tsx";
import Generator from "./apps/web/src/Generator.tsx";

const { APP_HOST, INDEXABLE } = process.env;
if (!/^[a-z0-9.-]+$/.test(APP_HOST ?? "") || !["true", "false"].includes(INDEXABLE)) throw Error("Invalid page settings");
const origin = "https://" + APP_HOST;
const dist = "apps/web/dist/";
const template = readFileSync(dist + "index.html", "utf8");
const descriptions = {
  "/": "Create a static QR code privately in your browser. Choose colors and download a PNG or SVG without signing up.",
  "/features": "Compare fixed QR codes, editable dynamic codes and short links. Learn when to use each and how to update printed destinations.",
  "/help": "Learn how to create, download and test QR codes, edit a dynamic link and recover your QR Paper account.",
};
const paths = Object.keys(descriptions);
for (const path of paths) {
  const body = renderToStaticMarkup(path === "/" ? createElement(Generator, {signedIn:false, concept:"3"}) : createElement(Information, {path}));
  const title = body.match(/<title>.*?<\/title>/)?.[0] ?? template.match(/<title>.*?<\/title>/)[0];
  const share = {
    type: "website", site_name: "QR Paper", url: origin + path,
    title: title.slice(7, -8), description: descriptions[path],
  };
  const head = title + '<meta name="description" content="' + descriptions[path] + '"><link rel="canonical" href="' + origin + path + '">' +
    Object.entries(share).map(([key, value]) =>
      '<meta property="og:' + key + '" content="' + value.replaceAll('"', '&quot;') + '">').join("");
  const links = '<nav><a href="/">Generator</a> <a href="/features">Features</a> <a href="/help">Help</a></nav>';
  writeFileSync(dist + (path === "/" ? "home" : path.slice(1)) + ".html",
    template.replace(/<title>.*?<\/title>/, head).replace('<div id="root"></div>', () =>
      '<div id="root">' + links + body.replace(/<title>.*?<\/title>/, "") + '</div>'));
}
const open = INDEXABLE === "true";
if (!open) rmSync(dist + "sitemap.xml", { force: true });
writeFileSync(dist + "robots.txt", "User-agent: *\n" + (open ? "Allow: /\nSitemap: " + origin + "/sitemap.xml\n" : "Disallow: /\n"));
if (open) writeFileSync(dist + "sitemap.xml", '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">' +
  paths.map(p => "<url><loc>" + origin + p + "</loc></url>").join("") + "</urlset>");
