"""Flask web application for searching TVMaze shows and their details."""

from flask import Flask, jsonify, render_template, request

from .tvmaze_client import (
    TVMazeError,
    TVMazeNotFoundError,
    TVMazeRateLimitError,
    get_show_details,
    search_shows,
)

app = Flask(__name__)
app.json.sort_keys = False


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
