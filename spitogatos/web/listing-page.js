"use strict";

const fieldNames = {
  sq_meters: "Floor area", priceEuro: "Asking price", pricePerSqMeters: "Price per m²",
  year_of_construction: "Year built", no_of_bathrooms: "Bathrooms", rooms: "Bedrooms",
  floorNumber: "Floor", streetAddress: "Street address", energyClass: "Energy class",
  heatingController: "Heating controls", heatingMedium: "Heating type",
  commonExpenses: "Common expenses", renovationYear: "Renovation year", newDevelopment: "New development",
  firstPublishDate: "First published", pricePreReduction: "Previous asking price",
  geocodeType: "Location precision", mainImageURL: "Cover photo URL", imageIds: "Photo IDs",
};

function fieldName(key) {
  return fieldNames[key] || key.replace(/_/g, " ").replace(/([a-z0-9])([A-Z])/g, "$1 $2")
    .replace(/^./, (letter) => letter.toUpperCase());
}

function fieldValue(key, value) {
  if (value == null || value === "") return "—";
  if (typeof value === "boolean") return value ? "Yes" : "No";
  if (typeof value === "object") return JSON.stringify(value, null, 2);
  if (typeof value === "number") {
    if (["priceEuro", "pricePerSqMeters", "pricePreReduction", "commonExpenses"].includes(key)) return euro.format(value);
    if (["sq_meters", "netSurface", "grossSurface", "lotSize"].includes(key)) return number.format(value) + " m²";
  }
  return String(value);
}

function fieldsGrid(entries, className = "detail-fields") {
  const grid = el("dl", className);
  for (const [key, value] of entries) {
    const field = el("div", "detail-field");
    const term = el("dt", "", fieldName(key));
    const text = el("dd", "", fieldValue(key, value));
    if (value && typeof value === "object") text.classList.add("structured-value");
    field.append(term, text);
    grid.append(field);
  }
  return grid;
}

function gallery(photos) {
  const panel = el("section", "photo-gallery");
  panel.setAttribute("aria-label", "Listing photos");
  const stage = el("div", "photo-stage");
  const photo = el("img", "dialog-photo");
  const error = el("span", "gallery-error", "This photo is unavailable");
  const caption = el("span", "gallery-caption");
  caption.setAttribute("aria-live", "polite");
  let index = 0;
  const previous = makeButton("Previous photo", () => select(index - 1));
  const next = makeButton("Next photo", () => select(index + 1));
  const thumbs = el("div", "gallery-thumbs");
  const controls = el("div", "gallery-controls");
  const buttons = photos.map((item, position) => {
    const button = makeButton("", () => { select(position); previewPhotos(photos, position, select); });
    button.setAttribute("aria-label", "Show photo " + (position + 1));
    const thumb = el("img");
    thumb.alt = "";
    thumb.loading = "lazy";
    thumb.src = item.thumbnail || item.url;
    button.append(thumb);
    thumbs.append(button);
    return button;
  });

  function select(position) {
    index = (position + photos.length) % photos.length;
    const entry = photos[index];
    photo.hidden = false;
    error.hidden = true;
    photo.alt = entry.caption || "Listing photo " + (index + 1);
    photo.src = entry.url;
    caption.textContent = (index + 1) + " / " + photos.length + (entry.caption ? " · " + entry.caption : "");
    buttons.forEach((button, i) => button.setAttribute("aria-pressed", String(i === index)));
  }

  photo.addEventListener("error", () => {
    photo.hidden = true;
    error.hidden = false;
  });
  panel.addEventListener("keydown", (event) => {
    if (event.key === "ArrowLeft" || event.key === "ArrowRight") {
      event.preventDefault();
      select(index + (event.key === "ArrowLeft" ? -1 : 1));
    }
  });
  const expand = makeButton("", () => previewPhotos(photos, index, select), "photo-expand");
  expand.setAttribute("aria-label", "Open full-window photo");
  expand.append(photo, el("span", "photo-expand-label", "Expand photo"));
  stage.append(expand, error);
  controls.append(previous, caption, next);
  if (photos.length === 1) previous.hidden = next.hidden = true;
  panel.append(stage, controls);
  if (photos.length > 1) panel.append(thumbs);
  select(0);
  return panel;
}

function taxZoneComparison(data) {
  const panel = el("section", "market-comparison");
  panel.append(el("h2", "", "Tax zone and declared sales"));
  if (data.status !== "available") {
    const messages = {
      location_missing: "A more precise listing location is needed for a comparison.",
      outside_coverage: "Coverage currently includes the municipalities of Athens and Glyfada.",
      location_uncertain: "The pin falls in overlapping municipalities.",
    };
    panel.append(el("p", "", messages[data.status] || "Tax zone data is unavailable."));
    return panel;
  }

  const zoneMessages = {
    approximate: "The pin is approximate, so the tax zone is uncertain.",
    ambiguous: "The pin overlaps zones or is near a street with a different rate. Confirm the address in ValueMaps.",
  };
  const zoneLabel = data.zone
    ? "Official tax zone " + data.zone.name + " · " + euro.format(data.zone.price_per_m2) + "/m²"
    : zoneMessages[data.zone_status] || "Tax zone price unavailable.";
  panel.append(el("p", "", data.municipality + " · " + zoneLabel));
  const comp = data.comparables;
  if (comp) {
    const scopes = {
      district_zone_price: "Same district and tax zone price",
      municipality_zone_price: "Same municipality and tax zone price",
      municipality: "Municipality-wide",
    };
    const metrics = [["Median declared price", euro.format(comp.median_per_m2) + "/m²"]];
    if (comp.asking_per_m2 !== null) {
      const difference = comp.asking_difference_pct;
      metrics.push(["Asking price", euro.format(comp.asking_per_m2) + "/m²"]);
      metrics.push(["Asking vs. declared median", (difference > 0 ? "+" : "") +
        (difference === 0 ? "0" : difference.toLocaleString("en", {maximumFractionDigits: 1})) + "%"]);
    }
    panel.append(fieldsGrid(metrics), el("p", "dialog-meta", scopes[comp.scope] + " · " +
      number.format(comp.count) + " full-ownership apartment transfers within 25% of the listing’s floor area · " +
      comp.first_contract + " to " + comp.last_contract));
  } else {
    const reasons = {
      unsupported_property: "Declared price comparisons currently cover apartments.",
      area_missing: "A floor area is needed for the declared price comparison.",
    };
    panel.append(el("p", "dialog-meta", reasons[data.comps_status] ||
      "Fewer than five comparable transfers were available."));
  }
  const sources = el("p", "dialog-meta");
  const maps = el("a", "", "ValueMaps");
  maps.href = "https://maps.gsis.gr/valuemaps/";
  const registry = el("a", "", "Property Transfer Values Registry");
  registry.href = "https://webapps.gsis.gr/dsae2/trxregistry/faces/pages/mainmenu/edit.xhtml";
  sources.append(maps, " · ", registry);
  panel.append(sources);
  return panel;
}

function marketComparison(saved, listing) {
  const panel = el("section", "market-comparison");
  panel.append(el("h2", "", "Comparable apartments"));
  const data = saved.benchmark;
  if (!data) {
    panel.append(el("p", "", "No size-and-floor comparison available for this listing."));
    return panel;
  }
  panel.append(el("p", "", "This ask is " + euro.format(listing.price / listing.area) +
    "/m². Comparisons use apartments from " + data.band[0] + " to under " + data.band[1] +
    " m² on the same floor (" + listing.floor + ")."));
  for (const [title, cohort] of [
    ["Other asking prices · 6 Dec 2026", data.asks],
    ["Recorded transfers · Jan–Oct 2026", data.transfers],
  ]) {
    panel.append(el("h3", "", title));
    if (!cohort) {
      panel.append(el("p", "", "Fewer than 10 comparable records."));
      continue;
    }
    const [place, count, lower, median, upper] = cohort;
    panel.append(el("p", "", place + " · " + count + " records · median " + euro.format(median) +
      "/m² · middle half " + euro.format(lower) + "–" + euro.format(upper) + "/m²"));
  }
  panel.append(el("p", "dialog-meta", "Each sample uses the narrowest available geography with at least 10 records. District matching uses exact-labelled pins. Transfers cover 100% full ownership with no recorded special condition. The two samples contain different homes."));
  return panel;
}

function comparisonExplorer(saved, listing) {
  const box = el("section", "comparison-explorer");
  const peers = saved.asking_peers;
  const groups = saved.similarity || {};
  const hasMatches = !!groups.Balanced?.atlas.length;
  function picker(label, choices) {
    const field = el("label", "peer-field", label);
    const select = el("select");
    choices.forEach(([name,value]) => select.add(new Option(name,value)));
    field.append(select);
    return [field,select];
  }
  const [modeField, mode] = picker("Compare with", [["Similar homes","similar"],["Neighbourhood sample","local"]]);
  const [focusField, focus] = picker("Match priority", Object.keys(groups).map(k => [k,k]));
  const [scopeField, scope] = picker("Search area", [["Across the atlas","atlas"],["This neighbourhood","local"]]);
  const [unitField, unit] = picker("Price measure", [["Price per m²","unit"],["Total asking price","total"]]);
  mode.value = hasMatches ? "similar" : "local";
  const controls = el("div","peer-controls");
  controls.append(modeField,unitField,focusField,scopeField);
  const body = el("div","peer-results");
  box.append(el("h2","","Compare this home"),controls,body);
  function render() {
    const similar = mode.value === "similar", perMetre = unit.value === "unit";
    focusField.hidden = scopeField.hidden = !similar;
    const matches = groups[focus.value]?.[scope.value] || [];
    const pairs = similar ? matches.map(r => [r.price,r.area]) : peers?.prices || [];
    const count = similar ? matches.length : peers?.count || 0;
    const subtitle = similar ? "Up to 30 closest matches · " + (scope.value === "local" ? listing.location : "all saved areas") :
      listing.location + " · within 25% of floor area · " + (peers?.same_floor ? "same floor" : "all floors");
    body.replaceChildren(el("p","cohort-caption",subtitle));
    if (pairs.length >= 10 && listing.price > 0) {
      const values = pairs.map(([p,a]) => perMetre ? p/a : p).sort((a,b) => a-b);
      const ask = perMetre ? listing.price/listing.area : listing.price;
      const below = values.filter(v => v <= ask).length;
      const metric = el("div","peer-metric");
      metric.append(el("strong","",Math.round(100*below/values.length)+"%"),
        el("span","",below + " of " + values.length + " peer ads ask " + euro.format(ask) + (perMetre ? "/m²" : "") + " or less"));
      const plot = cdfPlot(values,ask,perMetre);
      body.append(metric,plot);
    } else {
      body.append(el("p","",count+" eligible peers. The distribution needs ten priced peers and a priced subject."));
    }
    if (!similar) return;
    const method = el("details","match-method");
    const weights = {"Balanced":"35 / 20 / 20 / 10 / 10 / 5","Size & layout":"50 / 10 / 25 / 10 / 3 / 2","Floor profile":"25 / 35 / 10 / 5 / 15 / 10"};
    method.append(el("summary","","How matching works"),el("p","","Same property type. The smaller home must be at least 75% of the larger. Weights for area, floor, bedrooms, baths, penthouse flag and top-floor wording are " +
      (weights[focus.value] || "unavailable") + ". Unknown subject fields drop out; missing peer fields earn zero. Price is excluded. Equal scores favour the same neighbourhood, then closer size. Top-floor wording is an ad claim."));
    body.append(method);
    if (!matches.length) return;
    const list = el("ol","peer-list");
    function show(limit) {
      list.replaceChildren();
      matches.slice(0,limit).forEach(r => {
        const item = el("li");
        const link = listingLink(r, r.location || "Open listing", "peer-link");
        const attributes = [r.area + " m²",r.floor ? "floor "+r.floor : null,r.beds != null ? r.beds+" bed" : null,
          r.baths != null ? r.baths+" bath" : null,r.penthouse ? "penthouse" : null,r.top ? "top-floor wording" : null].filter(Boolean);
        item.append(link,el("strong","peer-score",r.score+"/100"),el("span","peer-facts",attributes.join(" · ")),
          el("span","peer-price", euro.format(r.price)+" · "+euro.format(r.price/r.area)+"/m²"));
        list.append(item);
      });
    }
    show(3);
    body.append(el("h3","","Closest matches"),list);
    if (matches.length > 3) {
      let expanded = false;
      const more = makeButton("Show all "+matches.length,() => {
        expanded = !expanded;
        show(expanded ? matches.length : 3);
        more.textContent = expanded ? "Show first 3" : "Show all "+matches.length;
        more.setAttribute("aria-expanded",String(expanded));
      },"peer-more");
      more.setAttribute("aria-expanded","false");
      body.append(more);
    }
  }
  controls.addEventListener("change",render);
  render();
  return box;
}

function renderAnalysis(saved, listing) {
  const panel = byId("listing-analysis");
  const search = saved.search || {}, detail = saved.detail || {};
  panel.replaceChildren(comparisonExplorer(saved,listing));
  panel.append(el("h3","","Listing history"));
  for (const entry of saved.source_history || []) {
    const row = el("p", "history-source");
    const link = el("a", "", {xe: "XE", spitogatos: "Spitogatos"}[entry.source] || entry.source);
    link.href = entry.url;
    const date = entry.published || entry.first_seen;
    const label = entry.published ? "Published" : "First seen by Atlas";
    const days = Math.floor((Date.now() - Date.parse(date)) / 86400000);
    const age = days >= 0 ? (days === 0 ? "today" : days + (days === 1 ? " day ago" : " days ago")) : "";
    row.append(link, document.createTextNode(" · " + label + " " + date + (age ? " (" + age + ")" : "")));
    panel.append(row);
  }
  const modified = (search.modified || detail.modified || "").slice(0,10);
  if (modified) panel.append(el("p","","Last recorded edit · " + modified));
  const previous = Number(search.pricePreReduction || detail.pricePreReduction);
  if (previous > listing.price && listing.price > 0 && [true,1,"1","true"].includes(search.priceReduced ?? detail.priceReduced)) {
    panel.append(el("p","","Recorded price cut · " + euro.format(previous) + " to " + euro.format(listing.price)));
  }
  panel.append(el("h3","","Prior transfer"),el("p","","Unknown. The public transfer rows lack a shared property ID or address to verify a sale of this home."));
}

function renderSavedDetails(container, saved, listing) {
  const property = {...saved.search, ...saved.detail};
  const overview = Object.fromEntries(Object.entries({
    sq_meters: listing.area,
    priceEuro: listing.price,
    pricePerSqMeters: property.pricePerSqMeters ?? (listing.area > 0 && listing.price > 0 ? listing.price / listing.area : null),
    rooms: listing.beds,
    no_of_bathrooms: listing.baths,
    floorNumber: listing.floor || property.floorNumber,
    year_of_construction: property.year_of_construction,
    renovationYear: property.renovationYear,
    energyClass: property.energyClass,
    heatingMedium: property.heatingMedium,
    heatingController: property.heatingController,
    commonExpenses: property.commonExpenses,
    streetAddress: saved.detail.streetAddress,
    firstPublishDate: property.firstPublishDate,
    pricePreReduction: property.pricePreReduction,
  }).filter(([, value]) => value != null && value !== ""));
  const sections = [];
  if (saved.market) sections.push(taxZoneComparison(saved.market));
  sections.push(marketComparison(saved, listing));
  if (saved.photos.length) sections.push(gallery(saved.photos));
  if (Object.keys(overview).length) sections.push(el("h2", "", "Property details"), fieldsGrid(Object.entries(overview)));
  if (saved.description) sections.push(el("h2", "", "Description"), el("p", "full-description", saved.description));

  if (!saved.description) sections.push(el("p", "dialog-meta", "No description in this snapshot."));

  const allFields = el("details", "saved-fields");
  allFields.append(el("summary", "", "All saved listing fields"));
  for (const [label, fields] of [
    ["Property page", saved.detail], ["Search results", saved.search], ["Collection metadata", saved.source],
  ]) {
    if (!Object.keys(fields).length) continue;
    const group = el("details", "field-group");
    const title = el("summary", "", label + " (" + Object.keys(fields).length + ")");
    group.append(title);
    group.addEventListener("toggle", () => {
      if (group.open && !group.querySelector("dl")) group.append(fieldsGrid(Object.entries(fields), "detail-fields raw-fields"));
    });
    allFields.append(group);
  }
  sections.push(allFields);
  container.replaceChildren(...sections);
}

const copyLink = byId("copy-link");
const shareText = byId("share-url");
shareText.value = new URL(window.location.pathname, window.location.origin).href;

copyLink.addEventListener("click", async () => {
  const status = byId("share-status");
  try {
    if (navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(shareText.value);
    } else {
      shareText.focus();
      shareText.select();
      shareText.setSelectionRange(0, shareText.value.length);
      if (!document.execCommand("copy")) {
        status.textContent = "Link selected. Copy it from the address field.";
        return;
      }
    }
    status.textContent = "Link copied.";
  } catch {
    shareText.focus();
    shareText.select();
    status.textContent = "Link selected. Copy it from the address field.";
  }
});

function renderListingMap(listing) {
  const canvas = byId("listing-map");
  const caption = byId("map-precision");
  if (!Number.isFinite(listing.lat) || !Number.isFinite(listing.lon)) {
    caption.textContent = "No map location in this snapshot.";
    return;
  }
  if (typeof L === "undefined") {
    caption.textContent = "The map could not be loaded.";
    return;
  }
  const zoomByPrecision = {exact: 17, approximate: 15, neighbourhood: 14, area: 13};
  const availablePrecision = Object.hasOwn(zoomByPrecision, listing.geocode) ? listing.geocode : "approximate";
  const captionLabel = precision[availablePrecision];
  const point = [listing.lat, listing.lon];
  caption.textContent = captionLabel;
  canvas.hidden = false;
  const map = L.map(canvas, {minZoom: 10, maxZoom: 19, scrollWheelZoom: false})
    .setView(point, zoomByPrecision[availablePrecision]);
  addStreetMap(map);
  L.marker(point, {
    title: captionLabel,
    icon: L.divIcon({
      className: "listing-map-icon",
      html: el("span", "listing-map-dot " + availablePrecision),
      iconSize: [24, 24],
      iconAnchor: [12, 12],
    }),
  }).addTo(map).bindPopup(el("span", "", captionLabel));
}

async function loadListing() {
  const match = window.location.pathname.match(/^\/listings\/((?:[0-9]{1,20}|[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}))\/?$/);
  const status = byId("detail-status");
  if (!match) {
    status.textContent = "This listing link is invalid.";
    return;
  }
  try {
    const response = await fetch("/api/listings/" + match[1]);
    if (response.status === 404) {
      status.textContent = "This listing is missing from the saved snapshot.";
      return;
    }
    if (!response.ok) throw Error("Details request failed");
    const saved = await response.json();
    const listing = saved.listing;
    const title = listing.title || "Home for sale";
    document.title = title + " · Athens Home Atlas";
    byId("detail-title").textContent = title;
    byId("detail-price").textContent = priceText(listing);
    byId("detail-summary").textContent = [
      listing.location, facts(listing), listing.agency,
    ].filter(Boolean).join(" · ");
    const address = saved.detail.streetAddress;
    if (address) {
      byId("detail-address").textContent = address;
      byId("detail-address").hidden = false;
    }
    const sources = byId("source-links");
    for (const [site, url] of Object.entries(listing.sources)) {
      let address;
      try { address = new URL(url); } catch { continue; }
      if (address.protocol !== "https:" || address.username || address.password) continue;
      const link = el("a", "listing-source", "View on " + site);
      link.href = url;
      link.target = "_blank";
      link.rel = "noopener noreferrer";
      sources.append(link, " ");
    }
    renderAnalysis(saved, listing);
    renderSavedDetails(byId("detail-content"), saved, listing);
    byId("listing-article").hidden = false;
    status.hidden = true;
    renderListingMap(listing);
  } catch (error) {
    console.error(error);
    status.textContent = "Could not load the saved listing. Reload to try again.";
  }
}

loadListing();
