/* Render TVMaze content through DOM text nodes so API-provided text stays inert. */
"use strict";

const searchForm = document.querySelector("#search-form");
const searchInput = document.querySelector("#show-query");
const searchButton = document.querySelector("#search-button");
const statusMessage = document.querySelector("#status-message");
const resultsSection = document.querySelector("#results-section");
const searchResults = document.querySelector("#search-results");
const resultsCount = document.querySelector("#results-count");
const detailsSection = document.querySelector("#details-section");
let activeSearch;
let activeDetails;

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
 * Render selectable show matches from a TVMaze search response.
 */
function renderSearchResults(results) {
  searchResults.replaceChildren();
  resultsCount.textContent = `${results.length} ${results.length === 1 ? "match" : "matches"}`;
  resultsSection.hidden = false;

  if (!results.length) {
    searchResults.append(textElement("p", "No TV shows matched that search. Try another title.", "empty-note"));
    return;
  }

  for (const result of results) {
    const show = result.show;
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
    if (show.rating?.average != null) {
      copy.append(textElement("span", `★ ${show.rating.average.toFixed(1)} / 10`, "result-rating"));
    }

    button.append(imageWrap, copy);
    button.addEventListener("click", () => loadShow(show.id));
    searchResults.append(button);
  }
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
  const title = show.name || "Untitled show";
  document.querySelector("#show-title").textContent = title;
  document.querySelector("#show-type").textContent = show.type || "TV show";
  document.querySelector("#show-status").textContent = show.status || "Status unknown";
  document.querySelector("#show-rating").textContent = show.rating?.average == null
    ? "—" : show.rating.average.toFixed(1);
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
  activeSearch = new AbortController();
  activeDetails?.abort();
  searchButton.disabled = true;
  resultsSection.hidden = true;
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
