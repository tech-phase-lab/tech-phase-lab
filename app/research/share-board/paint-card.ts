import { HEAT_FULL, IMAGE_WIDTH, heatColor } from "@/lib/research/share-board";

/** 「画像で保存」 (owner pack share-board-2-1201 §3): the card as it is on the screen, painted into a 1080px-wide PNG in the browser from its
 * measured layout (the way RESOLUTE's wallpaper is made, lib/resolute/wallpaper.ts): no external renderer, no upload, no SVG foreignObject
 * (which Safari draws unreliably). Backgrounds, borders, the logos, each chart and the QR code (as their own SVG), then every character
 * at its own position. The top row and the button are not part of the card, so they are not in the image. */
type Box = { x: number; y: number; w: number; h: number };
const CLEAR = "rgba(0, 0, 0, 0)";
// The card's own background (share-board.module.css .card), drawn here as gradients.
const CARD_TOP = "#0b1621", CARD_BOTTOM = "#081019", CARD_GLOW = "rgba(40,196,146,0.17)";

export async function paintCard(card: HTMLElement, width = IMAGE_WIDTH): Promise<Blob> {
  await document.fonts?.ready;
  const bounds = card.getBoundingClientRect(), W = card.offsetWidth, H = card.offsetHeight, k = bounds.width / W, scale = width / W;
  const rel = (r: DOMRect): Box => ({ x: (r.left - bounds.left) / k, y: (r.top - bounds.top) / k, w: r.width / k, h: r.height / k });
  const canvas = document.createElement("canvas");
  canvas.width = width; canvas.height = Math.round(H * scale);
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("canvas-unavailable");
  ctx.scale(scale, scale);
  const cardStyle = getComputedStyle(card), radius = parseFloat(cardStyle.borderTopLeftRadius) || 0;
  ctx.beginPath(); ctx.roundRect(0, 0, W, H, radius); ctx.clip();
  const base = ctx.createLinearGradient(0, 0, 0, H); base.addColorStop(0, CARD_TOP); base.addColorStop(1, CARD_BOTTOM);
  ctx.fillStyle = base; ctx.fillRect(0, 0, W, H);
  ctx.save(); ctx.translate(W, 0); ctx.scale(W * 0.9, H * 0.46);
  const glow = ctx.createRadialGradient(0, 0, 0, 0, 0, 1); glow.addColorStop(0, CARD_GLOW); glow.addColorStop(0.7, "rgba(40,196,146,0)");
  ctx.fillStyle = glow; ctx.fillRect(-1.2, -0.2, 1.4, 1.4); ctx.restore();

  const visible = (el: Element) => el.getClientRects().length > 0 && getComputedStyle(el).visibility !== "hidden";
  /** The part of the card an element can show in: its scrolling or clipping ancestors (the heatmap's tab strip scrolls). */
  const clipOf = (el: Element): Box | null => {
    let box: Box | null = null;
    for (let at = el.parentElement; at && at !== card; at = at.parentElement) {
      const style = getComputedStyle(at);
      if (style.overflowX === "visible" && style.overflowY === "visible") continue;
      const r = rel(at.getBoundingClientRect());
      box = box ? intersect(box, r) : r;
    }
    return box;
  };
  const withClip = (el: Element, draw: () => void) => {
    const clip = clipOf(el);
    ctx.save();
    if (clip) { ctx.beginPath(); ctx.rect(clip.x, clip.y, clip.w, clip.h); ctx.clip(); }
    draw(); ctx.restore();
  };
  // SVGs (charts, the QR code, the marks) become images first, with their computed paint written on every shape.
  const svgs = new Map<Element, HTMLImageElement>();
  await Promise.all([...card.querySelectorAll("svg")].filter(visible).map(async svg => {
    const r = rel(svg.getBoundingClientRect());
    if (!r.w || !r.h) return;
    svgs.set(svg, await svgImage(svg as SVGSVGElement, r, scale));
  }));

  for (const el of card.querySelectorAll<HTMLElement>("*")) {
    if (el.closest("svg") && el.tagName.toLowerCase() !== "svg") continue;
    if (!visible(el)) continue;
    const style = getComputedStyle(el), r = rel(el.getBoundingClientRect()), round = parseFloat(style.borderTopLeftRadius) || 0;
    withClip(el, () => {
      if (el.hasAttribute("data-legend")) {
        const g = ctx.createLinearGradient(r.x, 0, r.x + r.w, 0);
        g.addColorStop(0, heatColor(-HEAT_FULL)); g.addColorStop(0.49, heatColor(-0.0001)); g.addColorStop(0.51, heatColor(0.0001)); g.addColorStop(1, heatColor(HEAT_FULL));
        ctx.fillStyle = g; ctx.beginPath(); ctx.roundRect(r.x, r.y, r.w, r.h, round); ctx.fill();
      } else if (style.backgroundColor !== CLEAR) { ctx.fillStyle = style.backgroundColor; ctx.beginPath(); ctx.roundRect(r.x, r.y, r.w, r.h, Math.min(round, r.w / 2, r.h / 2)); ctx.fill(); }
      const inset = /^(rgba?\([^)]*\)).*inset/.exec(style.boxShadow);
      if (inset) { ctx.strokeStyle = inset[1]; ctx.lineWidth = 1; ctx.beginPath(); ctx.roundRect(r.x + 0.5, r.y + 0.5, r.w - 1, r.h - 1, Math.max(0, round - 0.5)); ctx.stroke(); }
      strokeBorders(ctx, style, r, round);
      if (el instanceof HTMLImageElement && el.complete && el.naturalWidth) {
        // object-fit: contain inside the image's own box, clipped to its rounding (the logo's disc).
        const fit = Math.min(r.w / el.naturalWidth, r.h / el.naturalHeight), w = el.naturalWidth * fit, h = el.naturalHeight * fit;
        ctx.save(); ctx.beginPath(); ctx.roundRect(r.x, r.y, r.w, r.h, Math.min(round, r.w / 2)); ctx.clip();
        ctx.drawImage(el, r.x + (r.w - w) / 2, r.y + (r.h - h) / 2, w, h); ctx.restore();
      }
      const image = svgs.get(el);
      if (image) ctx.drawImage(image, r.x, r.y, r.w, r.h);
    });
  }
  // Text last, each run of a line where the page put it. It is drawn at the image's own size, with no scale transform: text measured at its
  // small on-screen size and then scaled up gets whole-pixel (hinted) advances, which showed as gaps between letters (「HE AT MAP」「S N D K」).
  const paint = ctx as CanvasRenderingContext2D & { letterSpacing?: string; textRendering?: string; fontKerning?: string };
  // The web fonts the card uses, loaded for the canvas too (a canvas does not wait for a face the page loaded lazily).
  const faces = new Map<string, string>();
  for (const el of card.querySelectorAll<HTMLElement>("*")) {
    if (!el.childNodes.length || ![...el.childNodes].some(n => n.nodeType === Node.TEXT_NODE && n.textContent?.trim())) continue;
    const style = getComputedStyle(el);
    faces.set(`${style.fontStyle} ${style.fontWeight} 16px ${style.fontFamily}`, (faces.get(`${style.fontStyle} ${style.fontWeight} 16px ${style.fontFamily}`) ?? "") + (el.textContent ?? ""));
  }
  await Promise.all([...faces].map(([font, text]) => document.fonts?.load(font, text).catch(() => null)));
  const walker = document.createTreeWalker(card, NodeFilter.SHOW_TEXT);
  while (walker.nextNode()) {
    const node = walker.currentNode as Text, el = node.parentElement;
    if (!el || el.closest("svg") || !visible(el)) continue;
    const style = getComputedStyle(el), size = parseFloat(style.fontSize) * scale;
    withClip(el, () => {
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      ctx.font = `${style.fontStyle} ${style.fontWeight} ${size}px ${style.fontFamily}`;
      ctx.fillStyle = style.color; ctx.textBaseline = "alphabetic"; ctx.textAlign = "left";
      paint.textRendering = "geometricPrecision"; paint.fontKerning = "normal";
      const spacing = parseFloat(style.letterSpacing);
      paint.letterSpacing = `${Number.isFinite(spacing) ? spacing * scale : 0}px`;
      // Runs of characters on one line, each drawn at the place and width the page gave it (a wrapped line starts a new run); a slightly
      // different font in the canvas is matched by size, never by spacing.
      const text = node.textContent ?? "";
      let offset = 0, run = "", start: Box | null = null, end = 0;
      const flush = () => {
        if (start && run.trim()) {
          const metrics = ctx.measureText(run), ascent = metrics.fontBoundingBoxAscent ?? size * 0.88, descent = metrics.fontBoundingBoxDescent ?? size * 0.12;
          const x = start.x * scale, y = start.y * scale, h = start.h * scale, width = (end - start.x) * scale;
          const fit = metrics.width > 0 ? Math.min(1.15, Math.max(0.87, width / metrics.width)) : 1;
          ctx.save(); ctx.translate(x, y + (h - ascent - descent) / 2 + ascent); ctx.scale(fit, 1); ctx.fillText(run, 0, 0); ctx.restore();
        }
        run = ""; start = null;
      };
      for (const char of text) {
        const range = document.createRange();
        range.setStart(node, offset); range.setEnd(node, offset + char.length); offset += char.length;
        const box = rel(range.getBoundingClientRect());
        if (!box.w && !box.h) continue;
        if (start && Math.abs(box.y - start.y) > box.h * 0.5) flush();
        if (!start) start = box;
        run += char; end = box.x + box.w;
      }
      flush();
    });
  }
  return new Promise((resolve, reject) => canvas.toBlob(blob => blob ? resolve(blob) : reject(new Error("png-failed")), "image/png"));
}

function intersect(a: Box, b: Box): Box {
  const x = Math.max(a.x, b.x), y = Math.max(a.y, b.y);
  return { x, y, w: Math.max(0, Math.min(a.x + a.w, b.x + b.w) - x), h: Math.max(0, Math.min(a.y + a.h, b.y + b.h) - y) };
}
function strokeBorders(ctx: CanvasRenderingContext2D, style: CSSStyleDeclaration, r: Box, round: number) {
  const sides = ["top", "right", "bottom", "left"] as const;
  const widths = sides.map(side => parseFloat(style.getPropertyValue(`border-${side}-width`)) || 0);
  if (!widths.some(Boolean)) return;
  if (widths.every(w => w === widths[0])) {
    ctx.strokeStyle = style.borderTopColor; ctx.lineWidth = widths[0];
    ctx.beginPath(); ctx.roundRect(r.x + widths[0] / 2, r.y + widths[0] / 2, r.w - widths[0], r.h - widths[0], Math.max(0, round - widths[0] / 2)); ctx.stroke();
    return;
  }
  const lines = { top: [r.x, r.y, r.x + r.w, r.y], right: [r.x + r.w, r.y, r.x + r.w, r.y + r.h], bottom: [r.x, r.y + r.h, r.x + r.w, r.y + r.h], left: [r.x, r.y, r.x, r.y + r.h] };
  sides.forEach((side, i) => {
    if (!widths[i]) return;
    const [x, y, x2, y2] = lines[side];
    ctx.strokeStyle = style.getPropertyValue(`border-${side}-color`); ctx.lineWidth = widths[i];
    ctx.beginPath(); ctx.moveTo(x, y); ctx.lineTo(x2, y2); ctx.stroke();
  });
}
const PAINT = ["fill", "fill-opacity", "stroke", "stroke-width", "stroke-dasharray", "stroke-linejoin", "stroke-linecap", "stroke-opacity", "opacity", "stop-color", "stop-opacity", "shape-rendering"] as const;
/** One SVG as an image at the saved size; strokes that do not scale on the screen keep their screen width in the image. */
function svgImage(svg: SVGSVGElement, r: Box, scale: number): Promise<HTMLImageElement> {
  const copy = svg.cloneNode(true) as SVGSVGElement, from = [svg, ...svg.querySelectorAll("*")], to = [copy, ...copy.querySelectorAll("*")];
  from.forEach((source, i) => {
    const style = getComputedStyle(source), target = to[i] as SVGElement;
    const fixed = style.getPropertyValue("vector-effect") === "non-scaling-stroke";
    const parts = PAINT.map(name => {
      let value = style.getPropertyValue(name);
      if (!value) return "";
      if (fixed && name === "stroke-width") value = `${parseFloat(value) * scale}px`;
      if (fixed && name === "stroke-dasharray" && value !== "none") value = value.split(/[ ,]+/).map(v => `${parseFloat(v) * scale}`).join(" ");
      return `${name}:${value}`;
    }).filter(Boolean);
    // No vector-effect in the copy: its widths are already in the saved image's pixels (see the stretched chart below).
    target.setAttribute("style", parts.join(";"));
    target.removeAttribute("class");
  });
  // A chart stretched to its box (preserveAspectRatio="none"): its drawing is moved into the saved image's own pixels, so the lines keep
  // the width they have on the screen (an SVG drawn as an image does not keep non-scaling strokes). Its shapes are M / L / Z paths and lines.
  const view = svg.viewBox?.baseVal;
  if (svg.getAttribute("preserveAspectRatio") === "none" && view && view.width && view.height) {
    const W = r.w * scale, H = r.h * scale, sx = W / view.width, sy = H / view.height;
    copy.setAttribute("viewBox", `0 0 ${W} ${H}`);
    copy.querySelectorAll("path").forEach(path => {
      let i = 0;
      path.setAttribute("d", (path.getAttribute("d") ?? "").replace(/-?\d*\.?\d+(?:e-?\d+)?/gi, n => String(Number(n) * (i++ % 2 ? sy : sx))));
    });
    copy.querySelectorAll("line").forEach(line => {
      for (const [name, k] of [["x1", sx], ["x2", sx], ["y1", sy], ["y2", sy]] as const) line.setAttribute(name, String(Number(line.getAttribute(name) ?? 0) * k));
    });
  }
  copy.setAttribute("xmlns", "http://www.w3.org/2000/svg");
  copy.setAttribute("width", String(Math.round(r.w * scale)));
  copy.setAttribute("height", String(Math.round(r.h * scale)));
  copy.style.color = getComputedStyle(svg).color;
  const url = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(new XMLSerializer().serializeToString(copy))}`;
  return new Promise((resolve, reject) => { const image = new Image(); image.onload = () => resolve(image); image.onerror = () => reject(new Error("svg-image")); image.src = url; });
}

/** Hands the PNG to the phone's share sheet (X, LINE, saving to Photos…) when the browser can share files, else downloads it. */
export async function shareOrDownload(blob: Blob, name: string): Promise<"shared" | "downloaded" | "cancelled"> {
  const file = new File([blob], name, { type: "image/png" });
  const nav = navigator as Navigator & { canShare?: (data: ShareData) => boolean };
  if (typeof nav.share === "function" && nav.canShare?.({ files: [file] })) {
    try { await nav.share({ files: [file] }); return "shared"; }
    catch (error) { if (error instanceof DOMException && error.name === "AbortError") return "cancelled"; }
  }
  const url = URL.createObjectURL(blob), link = document.createElement("a");
  link.href = url; link.download = name; document.body.appendChild(link); link.click(); link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
  return "downloaded";
}
