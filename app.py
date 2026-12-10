"""Flask web application for searching TVMaze shows and their details."""

import math

from flask import Flask, jsonify, render_template, request

from .tvmaze_client import (
    TVMazeError,
    TVMazeNotFoundError,
    TVMazeRateLimitError,
    get_show_details,
    get_show_index_page,
    search_shows,
)

CATALOG_RULES = {"highly_rated", "missing_rating", "english_documentary"}

app = Flask(__name__)
app.json.sort_keys = False


def _matches_catalog_rule(show, rule):
    """Return whether a TVMaze show matches one supported screening rule."""
    if rule == "highly_rated":
        rating_data = show.get("rating")
        rating = rating_data.get("average") if isinstance(rating_data, dict) else None
        return (
            isinstance(rating, (int, float))
            and not isinstance(rating, bool)
            and math.isfinite(rating)
            and rating >= 8
        )

    if rule == "missing_rating":
        rating_data = show.get("rating")
        rating = rating_data.get("average") if isinstance(rating_data, dict) else None
        return not (
            isinstance(rating, (int, float))
            and not isinstance(rating, bool)
            and math.isfinite(rating)
        )

    language = show.get("language")
    genres = show.get("genres")
    return (
        isinstance(language, str)
        and language.strip().casefold() == "english"
        and isinstance(genres, list)
        and any(
            isinstance(genre, str) and genre.strip().casefold() == "documentary"
            for genre in genres
        )
    )


@app.get("/")
def home():
    """Render the show search page."""
    return render_template("index.html")


@app.get("/api/search")
def search():
    """Search TVMaze for shows, validating the query before making a request."""
    query = request.args.get("q", "").strip()
    if not query:
        return jsonify(results=[])
    if len(query) < 2:
        return jsonify(error="Enter at least two characters to search."), 400
    if len(query) > 100:
        return jsonify(error="Search terms must be 100 characters or fewer."), 400

    try:
        results = search_shows(query)
    except TVMazeRateLimitError as error:
        return jsonify(error=str(error)), 503, {"Retry-After": "5"}
    except TVMazeError as error:
        return jsonify(error=str(error)), 502
    return jsonify(results=results)


@app.get("/api/catalog")
def catalog():
    """Return matches from one page of TVMaze's show index."""
    rule = request.args.get("rule", "").strip()
    if rule not in CATALOG_RULES:
        return jsonify(error="Choose a supported catalog rule."), 400

    try:
        page = int(request.args.get("page", "0"))
    except ValueError:
        return jsonify(error="Catalog page must be a non-negative integer."), 400
    if page < 0:
        return jsonify(error="Catalog page must be a non-negative integer."), 400

    try:
        shows = get_show_index_page(page)
    except TVMazeNotFoundError:
        return jsonify(results=[], next_page=None, complete=True, scanned=0)
    except TVMazeRateLimitError as error:
        return jsonify(error=str(error)), 503, {"Retry-After": "5"}
    except TVMazeError as error:
        return jsonify(error=str(error)), 502

    results = [show for show in shows if _matches_catalog_rule(show, rule)]
    return jsonify(results=results, next_page=page + 1, complete=False, scanned=len(shows))


@app.get("/api/shows/<int:show_id>")
def show_details(show_id):
    """Return a show's main information, cast, and episode list."""
    if show_id < 1:
        return jsonify(error="Show IDs must be positive."), 400

    try:
        details = get_show_details(show_id)
    except TVMazeNotFoundError as error:
        return jsonify(error=str(error)), 404
    except TVMazeRateLimitError as error:
        return jsonify(error=str(error)), 503, {"Retry-After": "5"}
    except TVMazeError as error:
        return jsonify(error=str(error)), 502
    return jsonify(details)


if __name__ == "__main__":
    app.run(host="127.0.0.1", port=5000)
