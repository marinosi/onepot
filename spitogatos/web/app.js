"use strict";

const pageSize = 24;
const map = L.map("map", {minZoom: 7, maxZoom: 19}).setView([37.97, 23.75], 10);
addStreetMap(map);
const clusters = L.markerClusterGroup({
  maxClusterRadius: 47,
  showCoverageOnHover: false,
  spiderfyOnMaxZoom: true,
  iconCreateFunction(cluster) {
    const total = cluster.getChildCount();
    const size = total >= 100 ? 46 : 39;
    const label = el("span", "cluster", number.format(total));
    label.style.width = label.style.height = size + "px";
    return L.divIcon({html: label, className: "", iconSize: [size, size]});
  },
}).addTo(map);

let listings = [];
let chatRows = null;
let markers = new Map();
let filtered = [];
let visible = [];
let pageIndex = 0;
let activeId;
let loaded = false;
const form = byId("filters");
const cards = byId("cards");

const greekLetters = Object.fromEntries([...("αβγδεζηθικλμνξοπρστυφχψω")].map(
  (letter, i) => [letter, "a v g d e z i th i k l m n x o p r s t y f ch ps o".split(" ")[i]]
));

function normalize(value) {
  return value.toLowerCase().normalize("NFD").replace(/\p{Diacritic}/gu, "")
    .replace(/ς/g, "σ").replace(/[^\p{L}\p{N}]+/gu, " ").trim();
}

function romanize(text) {
  return text.replace(/ου/g, "ou").replace(/ει/g, "ei").replace(/αι/g, "ai")
    .replace(/[α-ω]/g, c => greekLetters[c] || c);
}

function image(listing, className) {
  if (!listing.images.length) return el("div", className + " no-image", "Photo unavailable");
  const photo = el("img", className);
  photo.alt = "";
  photo.loading = "lazy";
  photo.addEventListener("error", () => photo.replaceWith(el("div", className + " no-image", "Photo unavailable")));
  photo.src = listing.images[0];
  return photo;
}

function markerFor(listing) {
  const key = listing.price >= 1000 ? "€" + number.format(Math.round(listing.price / 1000)) + "k" : "€";
  const badge = el("span", "pin " + listing.geocode, key);
  const pin = L.marker([listing.lat, listing.lon], {
    title: [priceText(listing), listing.location, precision[listing.geocode]].filter(Boolean).join(" · "),
    icon: L.divIcon({html: badge, className: "", iconSize: [null, 26], iconAnchor: [24, 13]}),
  });
  pin.bindPopup(() => {
    const popup = el("div", "map-popup");
    popup.append(
      el("strong", "", priceText(listing)),
      el("span", "", listing.title || "Home for sale"),
      el("span", "", listing.location || "Attica"),
      el("span", "", precision[listing.geocode]),
      listingLink(listing, "View listing", "popup-listing"),
    );
    return popup;
  });
  pin.on("popupopen", () => {
    activeId = listing.id;
    cards.querySelector(".active")?.classList.remove("active");
    [...cards.children].find((card) => card.dataset.id === activeId)?.classList.add("active");
  });
  return pin;
}

function focusListing(listing) {
  byId("map").scrollIntoView({block: "nearest"});
  const marker = markers.get(listing.id);
  if (!marker) return;
  if (!map.getBounds().contains(marker.getLatLng())) map.panTo(marker.getLatLng(), {animate: false});
  clusters.zoomToShowLayer(marker, () => marker.openPopup());
}

function makeCard(listing) {
  const card = el("article", "card" + (activeId === listing.id ? " active" : ""));
  card.dataset.id = listing.id;
  const content = el("div", "card-content");
  const actions = el("div", "card-actions");
  const deskLink = el("a", "", "Inspect in terminal");
  deskLink.href = "/terminal.html?listing=" + encodeURIComponent(listing.id);
  actions.append(makeButton("Show on map", () => focusListing(listing)), deskLink);
  if (listing.geocode !== "exact") actions.append(el("span", "map-label", precision[listing.geocode]));
  content.append(
    el("div", "card-price", priceText(listing)),
    listingLink(listing, listing.title || "Home for sale", "card-title"),
    el("p", "card-location", listing.location || "Attica"),
    ...(listing.streetAddress ? [el("p", "card-location", listing.streetAddress)] : []),
    el("p", "card-facts", facts(listing)), actions,
  );
  const cover = listing.images.length ? makeButton("", () => previewPhotos(
    listing.images.map(url => ({url})), 0, null, async signal => {
      const response = await fetch("/api/listings/" + encodeURIComponent(listing.id) + "/photos", {signal});
      return response.ok ? await response.json() : [];
    }
  ), "card-cover") : listingLink(listing, "", "card-cover");
  cover.setAttribute("aria-label", (listing.images.length ? "Preview photos: " : "Open listing: ") + (listing.title || "Home for sale"));
  cover.append(image(listing, "card-image"));
  card.append(cover, content);
  if (!markers.has(listing.id)) actions.querySelector("button").disabled = true;
  return card;
}

function render() {
  const total = visible.length;
  const pages = Math.max(1, Math.ceil(total / pageSize));
  pageIndex = Math.min(pageIndex, pages - 1);
  const start = pageIndex * pageSize;
  const showing = visible.slice(start, start + pageSize);
  cards.replaceChildren(...(total ? showing.map(makeCard) : [el("p", "empty", "No homes match these filters. Try widening your search.")]));
  byId("count").textContent = number.format(total) + (total === 1 ? " home" : " homes") + (byId("bounds").checked ? " in this view" : "");
  const pager = document.querySelector(".pager");
  pager.hidden = pages < 2;
  byId("page").textContent = "Page " + number.format(pageIndex + 1) + " of " + number.format(pages);
  byId("prev").disabled = pageIndex === 0;
  byId("next").disabled = pageIndex === pages - 1;
}

function showResults(resetPage) {
  if (!loaded && !chatRows) return;
  if (resetPage) pageIndex = 0;
  const sort = byId("sort").value;
  const bounds = map.getBounds();
  visible = byId("bounds").checked ? filtered.filter((listing) => markers.has(listing.id) && bounds.contains([listing.lat, listing.lon])) : [...filtered];
  if (sort === "low") visible.sort((a, b) => (a.price || Infinity) - (b.price || Infinity));
  if (sort === "high") visible.sort((a, b) => (b.price || 0) - (a.price || 0));
  if (sort === "area") visible.sort((a, b) => (b.area || 0) - (a.area || 0));
  render();
}

function applyFilters() {
  if (!loaded && !chatRows) return;
  const query = normalize(byId("listing-query").value.trim()).split(/\s+/).filter(Boolean);
  const maxPrice = byId("price").valueAsNumber;
  const minArea = byId("size").valueAsNumber;
  const beds = Number(byId("beds").value);
  filtered = (chatRows ?? listings).filter((listing) => (
    query.every((part) => listing.searchText.includes(part) || listing.romanText.includes(romanize(part))) &&
    (!Number.isFinite(maxPrice) || (listing.price > 0 && listing.price <= maxPrice)) &&
    (!Number.isFinite(minArea) || (listing.area != null && listing.area >= minArea)) &&
    (!beds || listing.beds >= beds)
  ));
  clusters.clearLayers();
  const pins = filtered.map((listing) => markers.get(listing.id)).filter(Boolean);
  clusters.addLayers(pins);
  byId("fit-map").disabled = pins.length === 0;
  showResults(true);
}

let placeRequest = 0;
let placeMarker;
const placeResults = byId("place-results");

function focusPlace(place, scroll) {
  if (placeMarker) placeMarker.remove();
  const point = [place.lat, place.lon];
  placeMarker = L.circleMarker(point, {radius: 9, color: "#fff", weight: 3, fillColor: "#ab4729", fillOpacity: 1})
    .addTo(map).bindPopup(el("strong", "", place.label));
  map.setView(point, place.kind === "place" ? 15 : 17, {animate: false});
  placeMarker.openPopup();
  byId("bounds").checked = true;
  applyFilters();
  if (scroll) byId("map").scrollIntoView({block: "nearest"});
}

let placeTimer;
let placeAbort;
const placeInput = byId("query");

function cancelPlaceSearch() {
  clearTimeout(placeTimer);
  placeRequest++;
  placeAbort?.abort();
}

function schedulePlaceSearch(event) {
  cancelPlaceSearch();
  placeResults.hidden = true;
  if (placeMarker) placeMarker.remove();
  if (!event.isComposing && placeInput.value.trim().length >= 3) {
    placeTimer = setTimeout(() => findPlace(false), 550);
  }
}

placeInput.addEventListener("input", schedulePlaceSearch);
placeInput.addEventListener("compositionend", schedulePlaceSearch);

async function findPlace(scroll = true) {
  cancelPlaceSearch();
  placeAbort = new AbortController();
  const query = byId("query").value.trim();
  const request = ++placeRequest;
  placeResults.hidden = false;
  if (query.length < 2) {
    placeResults.textContent = "Enter a street address or place.";
    byId("query").focus();
    return;
  }
  placeResults.textContent = "Finding address…";
  try {
    const response = await fetch("/api/places?q=" + encodeURIComponent(query), {signal: placeAbort.signal});
    if (!response.ok) throw Error();
    const places = await response.json();
    if (request !== placeRequest) return;
    if (!places.length) {
      placeResults.textContent = "No map match. Try the street name and municipality.";
      return;
    }
    const select = (index) => {
      const place = places[index];
      focusPlace(place, scroll);
      placeResults.replaceChildren(el("span", "", "Map " + place.kind + " match · " + place.label));
      if (places.length > 1) {
        const choices = el("select");
        choices.setAttribute("aria-label", "Choose address match");
        places.forEach((p,i) => choices.add(new Option(p.label, i)));
        choices.value = String(index);
        choices.addEventListener("change", () => select(Number(choices.value)));
        placeResults.append(choices);
      }
    };
    select(0);
  } catch {
    if (request === placeRequest) placeResults.textContent = "Address lookup is unavailable. Try again.";
  }
}

form.addEventListener("submit", (event) => {
  event.preventDefault();
  if (event.submitter === byId("find-place") && (byId("query").value.trim() || document.activeElement === byId("query"))) findPlace();
  else applyFilters();
});
form.addEventListener("keydown", (event) => {
  if (event.key === "Enter" && event.target.tagName === "INPUT" && event.target.id !== "query") {
    event.preventDefault();
    form.requestSubmit(byId("apply-filters"));
  }
});
form.addEventListener("reset", () => {
  cancelPlaceSearch();
  placeResults.hidden = true;
  if (placeMarker) placeMarker.remove();
  setTimeout(() => {
    byId("bounds").checked = false;
    byId("sort").value = "source";
    applyFilters();
  }, 0);
});
byId("fit-map").addEventListener("click", () => {
  const bounds = clusters.getBounds();
  if (bounds.isValid()) map.fitBounds(bounds, {padding: [26, 26], maxZoom: 15});
});
byId("sort").addEventListener("change", () => showResults(true));
byId("bounds").addEventListener("change", () => showResults(true));
map.on("moveend", () => {
  if (byId("bounds").checked) showResults(true);
});
for (const [id, direction] of [["prev", -1], ["next", 1]]) {
  byId(id).addEventListener("click", () => {
    pageIndex += direction;
    render();
    document.querySelector(".results-head").scrollIntoView({block: "nearest"});
  });
}

function searchableListing(listing) {
  const searchText = normalize([listing.title, listing.location, listing.streetAddress].filter(Boolean).join(" "));
  return {...listing, images:listing.images || [], searchText, romanText:romanize(searchText)};
}

function applyChatRows(rows) {
  const records = new Map((rows || []).map(row=>[row.id,row]));
  for(const listing of listings){
    if(records.has(listing.id))records.set(listing.id,listing);
  }
  chatRows = rows && [...records.values()].map(r=>r.searchText!==undefined?r:searchableListing(r));
  for(const r of chatRows || []){
    if(!markers.has(r.id) && Number.isFinite(r.lat) && Number.isFinite(r.lon))markers.set(r.id,markerFor(r));
  }
  applyFilters();
}

fetch("/listings.json").then((response) => {
  if (!response.ok) throw Error("Could not fetch listings");
  return response.json();
}).then((data) => {
  listings = data.listings.map(searchableListing);
  markers = new Map(listings.filter((listing) => Number.isFinite(listing.lat) && Number.isFinite(listing.lon)).map((listing) => [listing.id, markerFor(listing)]));
  const timestamp = new Date(data.scraped_at);
  if (!Number.isNaN(timestamp.getTime())) {
    byId("snapshot").textContent = "Snapshot · " + new Intl.DateTimeFormat("en-GB", {
      day: "numeric", month: "short", year: "numeric", timeZone: "Europe/London",
    }).format(timestamp);
  }
  loaded = true;
  if(chatRows)applyChatRows(chatRows);else applyFilters();
}).catch((error) => {
  console.error(error);
  if(!chatRows)byId("count").textContent = "Listings could be loaded. Reload to try again.";
});
