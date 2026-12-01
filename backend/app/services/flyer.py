"""Flyers A5 à imprimer (même style que l'affiche du lien public), avec le QR code d'un lien d'affiliation:
d'un coach (/inscription/<nom>), d'un club (/inscription/club/<nom>), ou le lien public (/inscription).
Ouverts dans le navigateur: « Imprimer » (ou enregistrer en PDF), une page A5."""
import html
import os

import segno

LOGO = ('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 512 512"><defs><linearGradient id="g{n}" x1="0" y1="0" x2="1" y2="1">'
        '<stop offset="0" stop-color="#c2410c"/><stop offset="1" stop-color="#f97316"/></linearGradient></defs>'
        '<rect width="512" height="512" rx="112" fill="url(#g{n})"/><g fill="#fff"><rect x="108" y="318" width="44" height="80" rx="13"/>'
        '<rect x="176" y="248" width="44" height="150" rx="13"/></g><path d="M266 376V140h56a72 72 0 0 1 0 144h-56" fill="none" '
        'stroke="#fff" stroke-width="44" stroke-linecap="round" stroke-linejoin="round"/></svg>')

CSS = """
@page { size: 148mm 210mm; margin: 0; }
* { box-sizing: border-box; margin: 0; padding: 0; }
body { font-family: "Barlow", system-ui, sans-serif; color: #0f172a; background: #e5e7eb; -webkit-print-color-adjust: exact; print-color-adjust: exact; }
.tools { display: flex; gap: 8px; justify-content: center; padding: 12px; font-family: system-ui, sans-serif; }
.tools button, .tools a { font: 600 15px system-ui, sans-serif; padding: 10px 16px; border-radius: 10px; border: 0; background: #c2410c; color: #fff; text-decoration: none; cursor: pointer; }
.tools a { background: #fff; color: #0f172a; }
.page { width: 148mm; height: 210mm; margin: 0 auto 16px; display: flex; flex-direction: column; overflow: hidden; position: relative;
  background: linear-gradient(160deg, #0b1220 0%, #1f2937 58%, #7c2d12 100%); color: #fff; }
.page::before { content: ""; position: absolute; right: -34mm; top: -30mm; width: 90mm; height: 90mm; border-radius: 50%; border: 10mm solid rgba(249,115,22,.16); }
.page > * { position: relative; }
.brand { display: flex; align-items: center; gap: 3mm; padding: 10mm 11mm 0; font-family: "Barlow Condensed"; font-weight: 800; font-size: 8.5mm; letter-spacing: .03em; text-transform: uppercase; }
.brand svg { width: 10.5mm; height: 10.5mm; }
.head { display: flex; align-items: center; gap: 5mm; padding: 7mm 11mm 0; }
.photo { width: 30mm; height: 30mm; border-radius: 50%; object-fit: cover; border: 1.2mm solid #f97316; flex: none; }
h1 { font-family: "Barlow Condensed"; font-weight: 800; text-transform: uppercase; line-height: .93; }
h1 span { color: #f97316; display: block; }
.tags { display: flex; gap: 2.5mm; padding: 6mm 11mm 0; flex-wrap: wrap; }
.tags b { background: #f97316; color: #0f172a; font-weight: 700; font-size: 4.2mm; padding: 1.6mm 4mm; border-radius: 99px; }
.tags b.ghost { background: rgba(255,255,255,.12); color: #fff; }
.qrbox { margin: auto 11mm; background: #fff; color: #0f172a; border-radius: 7mm; padding: 6mm 6mm 5mm; display: grid; grid-template-columns: 62mm 1fr; gap: 5mm; align-items: center; box-shadow: 0 2mm 8mm rgba(0,0,0,.35); }
.qr { position: relative; width: 62mm; aspect-ratio: 1; }
.qr > svg { width: 100%; height: 100%; display: block; }
.qr .logo { position: absolute; left: 50%; top: 50%; width: 19%; height: 19%; transform: translate(-50%,-50%); background: #fff; padding: 1mm; border-radius: 2.5mm; }
.qr .logo svg { width: 100%; height: 100%; display: block; }
.scan { font-family: "Barlow Condensed"; font-weight: 800; font-size: 8.2mm; line-height: .95; text-transform: uppercase; color: #c2410c; }
.arrow { font-size: 9mm; color: #c2410c; line-height: 1; margin: 1mm 0 2mm; }
.how { font-size: 3.8mm; line-height: 1.3; color: #334155; }
.url { margin-top: 3mm; font-weight: 700; font-size: 3.5mm; word-break: break-all; }
.foot { margin: 0 11mm 9mm; display: flex; align-items: center; justify-content: space-between; gap: 4mm; font-size: 3.8mm; color: #e2e8f0; }
.foot strong { font-family: "Barlow Condensed"; font-size: 5.4mm; text-transform: uppercase; color: #fdba74; white-space: nowrap; }
@media print { body { background: none; } .tools { display: none; } .page { margin: 0; } }
"""


def site() -> str:
    return os.getenv("APP_URL", "https://padel-boost.net").rstrip("/")


def _qr(url: str) -> str:
    svg = segno.make(url, error="h").svg_inline(scale=10, border=0, dark="#0f172a")
    return svg


def _size(text: str) -> float:
    n = max((len(w) for w in text.split()), default=0)
    return 14.6 if n <= 11 and len(text) <= 22 else 12 if n <= 14 else 9.5


def page(title: str, line1: str, line2: str, tags: list[str], scan: str, how: str, path: str, photo: str = "") -> str:
    url = site() + path
    short = url.split("://", 1)[-1]
    e = html.escape
    tag_html = "".join(f'<b class="{"" if i == 0 else "ghost"}">{e(x)}</b>' for i, x in enumerate(tags[:4]))
    img = f'<img class="photo" src="{e(photo)}" alt="">' if photo else ""
    return f"""<!doctype html><html lang="fr"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>{e(title)}</title>
<link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Barlow:wght@500;600;700&family=Barlow+Condensed:wght@700;800&display=swap">
<style>{CSS}</style></head><body>
<div class="tools"><button onclick="window.print()">Imprimer / PDF (A5)</button><a href="/">Retour à l'appli</a></div>
<div class="page">
<div class="brand">{LOGO.format(n=1)} Padel Boost</div>
<div class="head">{img}<h1 style="font-size:{_size(line2)}mm">{e(line1)}<span>{e(line2)}</span></h1></div>
<div class="tags">{tag_html}</div>
<div class="qrbox">
  <div class="qr">{_qr(url)}<div class="logo">{LOGO.format(n=2)}</div></div>
  <div><div class="scan">{scan}</div><div class="arrow">←</div><div class="how">{e(how)}</div><div class="url">{e(short)}</div></div>
</div>
<div class="foot"><strong>Vous êtes coach ?</strong><span>Votre espace gratuit : {e(site().split("://", 1)[-1])}/coach</span></div>
</div></body></html>"""
