"""Small, explicit-error client for the public TVMaze API."""

import json
from urllib.error import HTTPError, URLError
from urllib.parse import urlencode
from urllib.request import Request, urlopen

API_BASE_URL = "https://api.tvmaze.com"
REQUEST_TIMEOUT_SECONDS = 12
USER_AGENT = "tvmaze-show-explorer/1.0"


class TVMazeError(RuntimeError):
    """Represent a failed or invalid response from TVMaze."""


class TVMazeNotFoundError(TVMazeError):
    """Represent a TVMaze resource that does not exist."""


class TVMazeRateLimitError(TVMazeError):
    """Represent a TVMaze rate limit response that callers can retry later."""


def _get_json(path, params=None):
    """Fetch one JSON resource and translate expected network/API errors."""
    query = urlencode(params or {}, doseq=True)
    url = f"{API_BASE_URL}/{path}"
    if query:
        url = f"{url}?{query}"
    request = Request(url, headers={"Accept": "application/json", "User-Agent": USER_AGENT})

    try:
        with urlopen(request, timeout=REQUEST_TIMEOUT_SECONDS) as response:
            return json.loads(response.read().decode("utf-8"))
    except HTTPError as error:
        if error.code == 404:
            raise TVMazeNotFoundError("TVMaze could not find that show.") from error
        if error.code == 429:
            raise TVMazeRateLimitError(
                "TVMaze is rate-limiting requests. Please wait a few seconds and try again."
            ) from error
        raise TVMazeError(f"TVMaze returned an HTTP {error.code} response.") from error
    except URLError as error:
        raise TVMazeError(f"Could not connect to TVMaze: {error.reason}") from error
    except TimeoutError as error:
        raise TVMazeError("The request to TVMaze timed out. Please try again.") from error
    except (UnicodeDecodeError, json.JSONDecodeError) as error:
        raise TVMazeError("TVMaze returned an invalid response.") from error


def search_shows(query):
    """Return TVMaze show-search results for a non-empty query."""
    results = _get_json("search/shows", {"q": query})
    if not isinstance(results, list):
        raise TVMazeError("TVMaze returned an unexpected search response.")
    return results


def get_show_index_page(page):
    """Return one page from TVMaze's paginated show index."""
    if isinstance(page, bool) or not isinstance(page, int) or page < 0:
        raise ValueError("Show index pages must be non-negative integers.")

    shows = _get_json("shows", {"page": page})
    if not isinstance(shows, list) or any(not isinstance(show, dict) for show in shows):
        raise TVMazeError("TVMaze returned an unexpected show index response.")
    return shows


def get_show_details(show_id):
    """Return show details with cast and episodes embedded in one response."""
    details = _get_json(
        f"shows/{show_id}",
        {"embed[]": ["episodes", "cast"]},
    )
    if not isinstance(details, dict):
        raise TVMazeError("TVMaze returned an unexpected show response.")

    embedded = details.get("_embedded")
    if not isinstance(embedded, dict):
        raise TVMazeError("TVMaze returned show details without cast and episode data.")
    cast = embedded.get("cast")
    episodes = embedded.get("episodes")
    if not isinstance(cast, list) or not isinstance(episodes, list):
        raise TVMazeError("TVMaze returned incomplete cast or episode data.")

    return {"show": details, "cast": cast, "episodes": episodes}
