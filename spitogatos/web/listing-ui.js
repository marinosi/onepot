"use strict";

const byId = (id) => document.getElementById(id);
const number = new Intl.NumberFormat("en-GB");
const euro = new Intl.NumberFormat("en-IE", {style: "currency", currency: "EUR", maximumFractionDigits: 0});
const precision = {
  exact: "Listing location",
  approximate: "Approximate source location",
  neighbourhood: "Neighbourhood estimate",
  area: "Area estimate",
};

function el(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

function priceText(listing) {
  return listing.price > 0 ? euro.format(listing.price) : "Price on request";
}

function facts(listing) {
  return [
    listing.area > 0 && number.format(listing.area) + " m²",
    Number.isInteger(listing.beds) && listing.beds > 0 && listing.beds + (listing.beds === 1 ? " bed" : " beds"),
    Number.isInteger(listing.baths) && listing.baths > 0 && listing.baths + (listing.baths === 1 ? " bath" : " baths"),
  ].filter(Boolean).join(" · ");
}

function makeButton(label, action, className) {
  const button = el("button", className, label);
  button.type = "button";
  button.addEventListener("click", action);
  return button;
}

function listingHref(id) {
  return "/listings/" + encodeURIComponent(id);
}

function listingLink(listing, label, className) {
  const link = el("a", className, label);
  link.href = listingHref(listing.id);
  return link;
}

function addStreetMap(map) {
  return L.tileLayer("https://tile.openstreetmap.org/{z}/{x}/{y}.png", {
    maxZoom: 19,
    attribution: '© <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors',
  }).addTo(map);
}

function cdfPlot(values, ask, perMetre, marketPlot=false) {
  const ns = "http://www.w3.org/2000/svg";
  const svg = document.createElementNS(ns, "svg");
  svg.setAttribute("viewBox", "0 0 360 190");
  svg.setAttribute("role", "img");
  svg.setAttribute("aria-label", marketPlot ? "Cumulative share of matching listings at or below each asking price" : "Cumulative share of peer ads at or below each asking price. The dashed line marks this listing.");
  const draw = (tag, attrs, text) => {
    const item = document.createElementNS(ns, tag);
    Object.entries(attrs).forEach(([k,v]) => item.setAttribute(k,v));
    if (text !== undefined) item.textContent = text;
    svg.append(item);
  };
  const min = Math.min(values[0], ask ?? Infinity), max = Math.max(values.at(-1), ask ?? -Infinity);
  const span = max - min || Math.max(1, max * .05);
  const low = Math.max(0, min - span * .06), high = max + span * .06;
  const logAxis = marketPlot && min>0 && max/min>8;
  const x = value => 40 + 302 * (logAxis ? Math.log(value/min)/Math.log(max/min) : (value-low)/(high-low));
  const y = fraction => 148 - 124 * fraction;
  for (const fraction of [0, .5, 1]) {
    draw("line", {x1:40,x2:342,y1:y(fraction),y2:y(fraction),stroke:"#d6dfda"});
    draw("text", {x:35,y:y(fraction)+4,"text-anchor":"end"}, (fraction*100)+"%");
  }
  let path = "M40 148";
  values.forEach((value,i) => { if(i===values.length-1 || value!==values[i+1])path += " H"+x(value).toFixed(2)+" V"+y((i+1)/values.length).toFixed(2); });
  draw("path", {d:path+" H342 V148 H40 Z",fill:"#dfefe7"});
  draw("path", {d:path+" H342",fill:"none",stroke:"#176651","stroke-width":2});
  if(Number.isFinite(ask)) {
  draw("line", {x1:x(ask),x2:x(ask),y1:19,y2:148,stroke:"#985219","stroke-dasharray":"4 3"});
  draw("text", {x:Math.max(68,Math.min(310,x(ask))),y:14,"text-anchor":"middle",fill:"#804316"}, "This listing");
  }
  for (const [val, pos, anchor] of (marketPlot ? [[logAxis?min:low,40,"start"],[logAxis?Math.sqrt(min*max):(low+high)/2,191,"middle"],[logAxis?max:high,342,"end"]] : [[low,40,"start"],[high,342,"end"]])) {
    draw("text", {x:pos,y:166,"text-anchor":anchor}, euro.format(val));
  }
  draw("text", {x:191,y:185,"text-anchor":"middle"}, (perMetre ? "Asking price per m²" : "Total asking price")+(logAxis ? " · log scale" : ""));
  if(typeof marketPlot==="function")marketPlot(svg,x,y);
  return svg;
}


function previewPhotos(photos, start = 0, onSelect, loadGallery) {
  const viewer = el("dialog", "photo-preview");
  viewer.setAttribute("aria-label", "Full-window listing photos");
  const close = makeButton("Close", () => viewer.close(), "preview-close");
  const stage = el("div", "preview-stage");
  const img = el("img");
  const error = el("span", "", "Photo unavailable");
  const caption = el("span", "preview-caption");
  caption.setAttribute("aria-live", "polite");
  let index = start;
  const prev = makeButton("Previous", () => select(index - 1));
  const next = makeButton("Next", () => select(index + 1));
  function select(position) {
    index = (position + photos.length) % photos.length;
    const item = photos[index];
    error.hidden = true;
    img.hidden = false;
    img.alt = item.caption || "Listing photo " + (index + 1);
    img.src = item.url;
    caption.textContent = (index + 1) + " / " + photos.length + (item.caption ? " · " + item.caption : "");
    prev.hidden = next.hidden = photos.length < 2;
  }
  img.addEventListener("error", () => { img.hidden = true; error.hidden = false; });
  stage.append(img, error);
  const controls = el("div", "preview-controls");
  controls.append(prev, caption, next);
  viewer.append(close, stage, controls);
  document.body.append(viewer);
  const controller = new AbortController();
  viewer.addEventListener("close", () => {
    controller.abort();
    viewer.remove();
    if (onSelect) onSelect(index);
  }, {once: true});
  viewer.addEventListener("keydown", event => {
    if (event.key === "ArrowLeft" || event.key === "ArrowRight") {
      event.preventDefault();
      select(index + (event.key === "ArrowLeft" ? -1 : 1));
    }
  });
  select(start);
  viewer.showModal();
  if (loadGallery) loadGallery(controller.signal).then(items => {
    if (viewer.open && items?.length) {
      const current = photos[index].url;
      photos = items;
      select(Math.max(0, photos.findIndex(item => item.url === current || item.thumbnail === current)));
    }
  }).catch(() => {}); // The cover remains available when the detail request fails.
}
