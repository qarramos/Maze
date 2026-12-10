/* Render TVMaze content through DOM text nodes so API-provided text stays inert. */
"use strict";

const searchForm = document.querySelector("#search-form");
const searchInput = document.querySelector("#show-query");
const searchButton = document.querySelector("#search-button");
const statusMessage = document.querySelector("#status-message");
const resultsSection = document.querySelector("#results-section");
const searchResults = document.querySelector("#search-results");
const resultsCount = document.querySelector("#results-count");
const resultsHeading = document.querySelector("#results-heading");
const resultsScanStatus = document.querySelector("#results-scan-status");
const loadMoreCatalogButton = document.querySelector("#load-more-catalog");
const detailsSection = document.querySelector("#details-section");
const CATALOG_RULES = {
  highly_rated: {
    title: "Highly rated shows",
    emptyMessage: "No highly rated shows found on the catalog pages scanned so far.",
  },
  missing_rating: {
    title: "Shows with missing ratings",
    emptyMessage: "No shows with missing ratings found on the catalog pages scanned so far.",
  },
  english_documentary: {
    title: "English-language documentaries",
    emptyMessage: "No English-language documentaries found on the catalog pages scanned so far.",
  },
};
let activeSearch;
let activeDetails;
let activeCatalogRequest;
let activeCatalogRule = null;
let nextCatalogPage = null;
let catalogMatches = [];

/**
 * Request a same-origin JSON endpoint and turn server errors into readable messages.
 */
async function fetchJson(url, signal) {
  const response = await fetch(url, { signal, headers: { Accept: "application/json" } });
  const payload = await response.json();
  if (!response.ok) {
    throw new Error(payload.error || `The request failed (${response.status}).`);
  }
  return payload;
}

/**
 * Show a concise status without interpreting its text as HTML.
 */
function setStatus(message, kind = "info") {
  statusMessage.textContent = message;
  statusMessage.dataset.kind = kind;
  statusMessage.hidden = !message;
}

/**
 * Create a text-only element with an optional CSS class.
 */
function textElement(tagName, text, className = "") {
  const element = document.createElement(tagName);
  element.textContent = text || "";
  if (className) element.className = className;
  return element;
}

/**
 * Extract readable text from TVMaze's HTML-formatted summaries without rendering markup.
 */
function summaryText(summary) {
  if (!summary) return "No summary is available for this listing.";
  return new DOMParser().parseFromString(summary, "text/html").body.textContent.trim();
}

/**
 * Format a TVMaze date as a local calendar date without timezone day shifts.
 */
function formatDate(dateString) {
  if (!dateString) return "Date not announced";
  const [year, month, day] = dateString.split("-").map(Number);
  if (!year || !month || !day) return "Date not announced";
  return new Intl.DateTimeFormat(undefined, { dateStyle: "medium" })
    .format(new Date(year, month - 1, day));
}

/**
 * Add an image with a safe fallback label when TVMaze has no artwork.
 */
function addImage(container, image, alt, fallback) {
  if (!image?.medium) {
    container.append(textElement("span", fallback, "poster-placeholder"));
    return;
  }
  const img = document.createElement("img");
  img.src = image.medium;
  img.alt = alt;
  img.loading = "lazy";
  img.referrerPolicy = "no-referrer";
  img.addEventListener("error", () => {
    container.replaceChildren(textElement("span", fallback, "poster-placeholder"));
  }, { once: true });
  container.append(img);
}

/**
 * Apply the catalog screening rules to the TVMaze fields.
 */
function getBusinessRules(show) {
  const rating = show.rating?.average;
  const hasRating = typeof rating === "number" && Number.isFinite(rating);
  const genres = Array.isArray(show.genres) ? show.genres : [];
  const isEnglish = typeof show.language === "string"
    && show.language.trim().toLowerCase() === "english";
  const isDocumentary = genres.some((genre) =>
    typeof genre === "string" && genre.trim().toLowerCase() === "documentary");

  return {
    rating,
    hasRating,
    highlyRated: hasRating && rating >= 8,
    missingRating: !hasRating,
    englishDocumentary: isEnglish && isDocumentary,
  };
}

/**
 * Add business-rule flags using text-only DOM nodes.
 */
function renderBusinessFlags(container, rules) {
  container.replaceChildren();
  if (rules.highlyRated) {
    container.append(textElement("span", "Highly rated · 8.0+", "business-flag rating-flag"));
  }
  if (rules.missingRating) {
    container.append(textElement("span", "Rating unavailable · review needed", "business-flag missing-rating-flag"));
  }
  if (rules.englishDocumentary) {
    container.append(textElement("span", "English documentary · review alert", "business-flag documentary-flag"));
  }
}

/**
 * Render selectable show matches from a TVMaze search response.
 */
function renderSearchResults(results, { heading = "Choose a show", emptyMessage = "No TV shows matched that search. Try another title." } = {}) {
  searchResults.replaceChildren();
  resultsHeading.textContent = heading;
  resultsCount.textContent = `${results.length} ${results.length === 1 ? "match" : "matches"}`;
  resultsSection.hidden = false;

  if (!results.length) {
    searchResults.append(textElement("p", emptyMessage, "empty-note"));
    return;
  }

  for (const result of results) {
    const show = result.show || result;
    const rules = getBusinessRules(show);
    const button = document.createElement("button");
    button.type = "button";
    button.className = "result-card";
    button.setAttribute("aria-label", `View ${show.name || "untitled show"} details`);

    const imageWrap = document.createElement("span");
    imageWrap.className = "result-image";
    addImage(imageWrap, show.image, `${show.name || "Show"} poster`, (show.name || "?").slice(0, 1));

    const copy = document.createElement("span");
    copy.className = "result-copy";
    copy.append(textElement("span", show.name || "Untitled show", "result-title"));
    const year = show.premiered ? show.premiered.slice(0, 4) : "Year unknown";
    const network = show.network?.name || show.webChannel?.name || show.type || "TV show";
    copy.append(textElement("span", `${year} · ${network}`, "result-meta"));
    if (rules.hasRating) {
      copy.append(textElement("span", `★ ${rules.rating.toFixed(1)} / 10`, "result-rating"));
    }
    const businessFlags = document.createElement("span");
    businessFlags.className = "business-flags result-business-flags";
    renderBusinessFlags(businessFlags, rules);
    copy.append(businessFlags);

    button.append(imageWrap, copy);
    button.addEventListener("click", () => loadShow(show.id));
    searchResults.append(button);
  }
}

/**
 * Load one TVMaze show-index page and append shows that match the selected rule.
 */
async function loadNextCatalogPage() {
  if (!activeCatalogRule || nextCatalogPage === null || !activeCatalogRequest) return;

  const controller = activeCatalogRequest;
  const rule = activeCatalogRule;
  const page = nextCatalogPage;
  loadMoreCatalogButton.disabled = true;
  loadMoreCatalogButton.textContent = "Scanning catalog page…";
  resultsScanStatus.hidden = false;
  resultsScanStatus.textContent = `Scanning TVMaze catalog page ${page + 1}…`;
  setStatus("Loading matching shows…", "loading");

  try {
    const payload = await fetchJson(
      `/api/catalog?rule=${encodeURIComponent(rule)}&page=${page}`,
      controller.signal,
    );
    if (activeCatalogRequest !== controller || activeCatalogRule !== rule) return;

    catalogMatches.push(...payload.results);
    nextCatalogPage = payload.next_page;
    renderSearchResults(catalogMatches, {
      heading: CATALOG_RULES[rule].title,
      emptyMessage: CATALOG_RULES[rule].emptyMessage,
    });
    resultsCount.textContent = `${catalogMatches.length} ${catalogMatches.length === 1 ? "match" : "matches"}`;
    resultsScanStatus.textContent = payload.complete
      ? `Finished scanning the TVMaze catalog. ${catalogMatches.length} matching shows found.`
      : `Scanned catalog page ${page + 1}. ${catalogMatches.length} matching shows found so far.`;
    loadMoreCatalogButton.hidden = payload.complete;
    loadMoreCatalogButton.textContent = "Scan next catalog page";
    setStatus("");
  } catch (error) {
    if (error.name !== "AbortError" && activeCatalogRequest === controller) {
      resultsScanStatus.textContent = "The catalog page could not be loaded. Retry when ready.";
      loadMoreCatalogButton.hidden = false;
      loadMoreCatalogButton.textContent = "Retry catalog page";
      setStatus(error.message, "error");
    }
  } finally {
    if (activeCatalogRequest === controller) loadMoreCatalogButton.disabled = false;
  }
}

/**
 * Start a catalog scan for one of the visible business rules.
 */
async function loadCatalogRule(rule) {
  if (!Object.hasOwn(CATALOG_RULES, rule)) return;

  activeCatalogRequest?.abort();
  activeSearch?.abort();
  activeDetails?.abort();
  activeCatalogRequest = new AbortController();
  activeCatalogRule = rule;
  nextCatalogPage = 0;
  catalogMatches = [];
  detailsSection.hidden = true;
  resultsSection.hidden = false;
  searchResults.replaceChildren();
  resultsHeading.textContent = CATALOG_RULES[rule].title;
  resultsCount.textContent = "Searching catalog…";
  resultsScanStatus.hidden = false;
  resultsScanStatus.textContent = "Catalog pages are checked progressively; continue scanning to find all matches.";
  loadMoreCatalogButton.hidden = true;
  setStatus("");
  await loadNextCatalogPage();
}

/**
 * Add one labeled fact to the show profile.
 */
function addFact(container, label, value) {
  const fact = document.createElement("div");
  fact.className = "fact";
  fact.append(textElement("span", label, "fact-label"));
  fact.append(textElement("span", value || "Not listed", "fact-value"));
  container.append(fact);
}

/**
 * Render a schedule or channel field as a labeled row.
 */
function addScheduleRow(container, label, value, note = "") {
  const row = document.createElement("div");
  row.className = "schedule-row";
  row.append(textElement("span", label, "schedule-label"));
  row.append(textElement("span", value || "Not listed", "schedule-value"));
  if (note) row.append(textElement("span", note, "schedule-note"));
  container.append(row);
}

/**
 * Render the show's regular schedule, broadcast channel, and local timezone.
 */
function renderSchedule(show) {
  const container = document.querySelector("#schedule-details");
  container.replaceChildren();
  const channel = show.network || show.webChannel;
  const schedule = show.schedule || {};
  const timezone = channel?.country?.timezone || "";
  const daysAndTime = [
    ...(schedule.days || []),
    schedule.time || "",
  ].filter(Boolean).join(" · ");

  addScheduleRow(container, "Regular airtime", daysAndTime, timezone);
  addScheduleRow(container, show.network ? "Network" : "Streaming / web channel", channel?.name);
  addScheduleRow(container, "Episode runtime", show.averageRuntime || show.runtime
    ? `${show.averageRuntime || show.runtime} minutes` : "Not listed");
  if (channel?.country?.name) {
    addScheduleRow(container, "Broadcast country", channel.country.name);
  }
}

/**
 * Render the main cast with portraits and character names when available.
 */
function renderCast(cast) {
  const container = document.querySelector("#cast-list");
  const visibleCast = cast.slice(0, 12);
  container.replaceChildren();
  document.querySelector("#cast-count").textContent = cast.length
    ? `${visibleCast.length}${cast.length > visibleCast.length ? "+" : ""} shown`
    : "";

  if (!visibleCast.length) {
    container.append(textElement("p", "No cast details are listed.", "empty-note"));
    return;
  }

  for (const credit of visibleCast) {
    const person = credit.person || {};
    const character = credit.character || {};
    const member = document.createElement("div");
    member.className = "cast-member";
    const avatar = document.createElement("span");
    avatar.className = "cast-avatar";
    addImage(avatar, person.image, `${person.name || "Cast member"} portrait`, (person.name || "?").slice(0, 1));
    // The avatar is circular; reuse the safe image loader but remove poster-only fallback sizing.
    avatar.querySelector(".poster-placeholder")?.classList.replace("poster-placeholder", "avatar-placeholder");
    member.append(avatar);
    const copy = document.createElement("span");
    copy.className = "cast-copy";
    copy.append(textElement("span", person.name || "Name unavailable", "cast-name"));
    copy.append(textElement("span", character.name ? `as ${character.name}` : "Character not listed", "cast-character"));
    member.append(copy);
    container.append(member);
  }
}

/**
 * Render upcoming episodes, or the most recent episodes when none are scheduled.
 */
function renderEpisodes(episodes) {
  const container = document.querySelector("#episode-list");
  const now = new Date();
  const today = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}-${String(now.getDate()).padStart(2, "0")}`;
  const ordered = [...episodes].sort((first, second) =>
    (first.airdate || "9999-99-99").localeCompare(second.airdate || "9999-99-99"));
  const upcoming = ordered.filter((episode) => episode.airdate && episode.airdate >= today);
  const selected = upcoming.length ? upcoming.slice(0, 8) : ordered.slice(-8).reverse();
  container.replaceChildren();
  document.querySelector("#episode-mode").textContent = upcoming.length ? "Upcoming" : "Latest";

  if (!selected.length) {
    container.append(textElement("p", "No episode listings are available.", "empty-note"));
    return;
  }

  for (const episode of selected) {
    const row = document.createElement("div");
    row.className = "episode-row";
    const number = episode.season && episode.number
      ? `S${String(episode.season).padStart(2, "0")} · E${String(episode.number).padStart(2, "0")}`
      : episode.type || "Special";
    row.append(textElement("span", number, "episode-number"));
    const copy = document.createElement("span");
    copy.className = "episode-copy";
    copy.append(textElement("span", episode.name || "Untitled episode", "episode-title"));
    const airtime = episode.airtime ? ` · ${episode.airtime}` : "";
    copy.append(textElement("span", `${formatDate(episode.airdate)}${airtime}`, "episode-date"));
    row.append(copy);
    row.append(textElement("span", episode.runtime ? `${episode.runtime} min` : "", "episode-runtime"));
    container.append(row);
  }
}

/**
 * Populate every show-profile section from an API detail response.
 */
function renderShowDetails(details) {
  const show = details.show;
  const rules = getBusinessRules(show);
  const title = show.name || "Untitled show";
  document.querySelector("#show-title").textContent = title;
  document.querySelector("#show-type").textContent = show.type || "TV show";
  document.querySelector("#show-status").textContent = show.status || "Status unknown";
  document.querySelector("#show-rating").textContent = rules.hasRating ? rules.rating.toFixed(1) : "—";
  document.querySelector(".rating-out-of").hidden = !rules.hasRating;
  renderBusinessFlags(document.querySelector("#show-business-flags"), rules);
  const documentaryAlert = document.querySelector("#documentary-alert");
  documentaryAlert.hidden = !rules.englishDocumentary;
  documentaryAlert.textContent = rules.englishDocumentary
    ? "Content review alert: English-language documentary. Consider it for documentary review; this flag is not an acquisition or scheduling decision."
    : "";
  document.querySelector("#show-summary").textContent = summaryText(show.summary);

  const genres = document.querySelector("#show-genres");
  genres.replaceChildren();
  for (const genre of show.genres || []) genres.append(textElement("span", genre, "genre-tag"));

  const facts = document.querySelector("#show-facts");
  facts.replaceChildren();
  addFact(facts, "Premiered", formatDate(show.premiered));
  addFact(facts, "Ended", show.ended ? formatDate(show.ended) : "Ongoing");
  addFact(facts, "Language", show.language);
  addFact(facts, "Show type", show.type);
  addFact(facts, "Official site", show.officialSite ? "Available" : "Not listed");
  addFact(facts, "TVMaze ID", String(show.id));

  const poster = document.querySelector("#show-poster");
  poster.replaceChildren();
  addImage(poster, show.image, `${title} poster`, title.slice(0, 1));
  poster.querySelector(".poster-placeholder")?.classList.replace("poster-placeholder", "show-poster-placeholder");

  const showLink = document.querySelector("#tvmaze-show-link");
  showLink.href = show.url || "https://www.tvmaze.com/";
  showLink.hidden = !show.url;

  renderSchedule(show);
  renderCast(details.cast || []);
  renderEpisodes(details.episodes || []);
  detailsSection.hidden = false;
  detailsSection.scrollIntoView({ behavior: "smooth", block: "start" });
}

/**
 * Load and display the selected show's complete profile.
 */
async function loadShow(showId) {
  activeDetails?.abort();
  activeDetails = new AbortController();
  detailsSection.hidden = true;
  setStatus("Loading show details…", "loading");

  try {
    const details = await fetchJson(`/api/shows/${encodeURIComponent(showId)}`, activeDetails.signal);
    renderShowDetails(details);
    setStatus("");
  } catch (error) {
    if (error.name !== "AbortError") setStatus(error.message, "error");
  }
}

/**
 * Search for a title, allowing a newer search to cancel an older request.
 */
searchForm.addEventListener("submit", async (event) => {
  event.preventDefault();
  const query = searchInput.value.trim();
  if (query.length < 2) {
    setStatus("Enter at least two characters to search.", "error");
    searchInput.focus();
    return;
  }

  activeSearch?.abort();
  activeCatalogRequest?.abort();
  activeCatalogRequest = null;
  activeCatalogRule = null;
  nextCatalogPage = null;
  catalogMatches = [];
  activeSearch = new AbortController();
  activeDetails?.abort();
  searchButton.disabled = true;
  resultsSection.hidden = true;
  resultsScanStatus.hidden = true;
  loadMoreCatalogButton.hidden = true;
  detailsSection.hidden = true;
  setStatus("Searching TVMaze…", "loading");

  try {
    const payload = await fetchJson(`/api/search?q=${encodeURIComponent(query)}`, activeSearch.signal);
    renderSearchResults(payload.results || []);
    setStatus(payload.results?.length ? "Select a match to view its profile." : "");
  } catch (error) {
    if (error.name !== "AbortError") setStatus(error.message, "error");
  } finally {
    searchButton.disabled = false;
  }
});

document.querySelectorAll("[data-catalog-rule]").forEach((button) => {
  button.addEventListener("click", () => loadCatalogRule(button.dataset.catalogRule));
});
loadMoreCatalogButton.addEventListener("click", loadNextCatalogPage);
