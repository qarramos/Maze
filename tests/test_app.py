"""Focused tests for the Flask routes and TVMaze client error handling."""

import json
import unittest
from unittest.mock import MagicMock, patch
from urllib.error import HTTPError
from urllib.parse import parse_qs, urlparse

from tvmaze.app import app
from tvmaze.tvmaze_client import (
    TVMazeError,
    TVMazeNotFoundError,
    TVMazeRateLimitError,
    get_show_details,
    get_show_index_page,
    search_shows,
)


def mock_json_response(payload):
    """Build a context-manager response compatible with urllib's urlopen."""
    response = MagicMock()
    response.read.return_value = json.dumps(payload).encode("utf-8")
    response.__enter__.return_value = response
    return response


class TVMazeRoutesTests(unittest.TestCase):
    """Verify input validation and user-facing API responses."""

    def setUp(self):
        """Create an isolated Flask test client for each test."""
        app.config["TESTING"] = True
        self.client = app.test_client()

    def test_homepage_renders_search_interface(self):
        """The homepage serves search, clickable catalog rules, and attribution."""
        response = self.client.get("/")

        self.assertEqual(response.status_code, 200)
        self.assertIn(b"Search television shows", response.data)
        self.assertIn(b'data-catalog-rule="highly_rated"', response.data)
        self.assertIn(b'data-catalog-rule="missing_rating"', response.data)
        self.assertIn(b'data-catalog-rule="english_documentary"', response.data)
        self.assertIn(b'id="load-more-catalog"', response.data)
        self.assertIn(b"TVMaze", response.data)

    @patch("tvmaze.app.search_shows")
    def test_blank_search_returns_empty_results_without_api_call(self, search_mock):
        """An empty query should not make a TVMaze request."""
        response = self.client.get("/api/search")

        self.assertEqual(response.status_code, 200)
        self.assertEqual(response.get_json(), {"results": []})
        search_mock.assert_not_called()

    @patch("tvmaze.app.search_shows", return_value=[{"show": {"id": 7, "name": "Example"}}])
    def test_search_returns_matches(self, search_mock):
        """Valid search terms are forwarded and wrapped in the route response."""
        response = self.client.get("/api/search?q=Example")

        self.assertEqual(response.status_code, 200)
        self.assertEqual(response.get_json()["results"][0]["show"]["name"], "Example")
        search_mock.assert_called_once_with("Example")

    @patch(
        "tvmaze.app.get_show_index_page",
        return_value=[
            {"id": 1, "name": "Highly rated", "rating": {"average": 8.0}},
            {"id": 2, "name": "Unrated", "rating": {"average": None}},
            {"id": 3, "name": "English documentary", "language": "English", "genres": ["Documentary"]},
            {"id": 4, "name": "Other language doc", "language": "French", "genres": ["Documentary"]},
            {"id": 5, "name": "Low rating", "rating": {"average": 7.9}},
        ],
    )
    def test_catalog_rules_filter_index_page(self, index_mock):
        """Each catalog rule returns matching shows and advances the page cursor."""
        for rule, expected in (
            ("highly_rated", ["Highly rated"]),
            ("missing_rating", ["Unrated", "English documentary", "Other language doc"]),
            ("english_documentary", ["English documentary"]),
        ):
            with self.subTest(rule=rule):
                response = self.client.get(f"/api/catalog?rule={rule}&page=0")

                self.assertEqual(response.status_code, 200)
                self.assertEqual(
                    [show["name"] for show in response.get_json()["results"]],
                    expected,
                )
                self.assertEqual(response.get_json()["next_page"], 1)
                self.assertFalse(response.get_json()["complete"])
                self.assertEqual(response.get_json()["scanned"], 5)

        self.assertEqual(index_mock.call_count, 3)
        index_mock.assert_called_with(0)

    @patch(
        "tvmaze.app.get_show_index_page",
        side_effect=TVMazeNotFoundError("TVMaze could not find that show."),
    )
    def test_catalog_end_of_index_returns_complete_response(self, index_mock):
        """TVMaze's 404 at the end of the show index ends catalog scanning."""
        response = self.client.get("/api/catalog?rule=highly_rated&page=12")

        self.assertEqual(response.status_code, 200)
        self.assertEqual(
            response.get_json(),
            {"results": [], "next_page": None, "complete": True, "scanned": 0},
        )
        index_mock.assert_called_once_with(12)

    @patch(
        "tvmaze.app.get_show_index_page",
        side_effect=TVMazeRateLimitError("Please retry shortly."),
    )
    def test_catalog_rate_limit_returns_retryable_status(self, _index_mock):
        """An index-page rate limit exposes retry guidance to the client."""
        response = self.client.get("/api/catalog?rule=highly_rated&page=0")

        self.assertEqual(response.status_code, 503)
        self.assertEqual(response.headers["Retry-After"], "5")
        self.assertIn("retry", response.get_json()["error"].lower())

    @patch("tvmaze.app.get_show_index_page")
    def test_catalog_rejects_unknown_rules_and_invalid_pages(self, index_mock):
        """Invalid catalog filters and page numbers are rejected before fetching."""
        for query in ("rule=unknown", "rule=highly_rated&page=-1", "rule=highly_rated&page=nope"):
            with self.subTest(query=query):
                response = self.client.get(f"/api/catalog?{query}")
                self.assertEqual(response.status_code, 400)

        index_mock.assert_not_called()

    @patch("tvmaze.app.search_shows", side_effect=TVMazeRateLimitError("Please retry shortly."))
    def test_rate_limit_returns_retryable_status(self, _search_mock):
        """An upstream 429 is exposed as a retryable service response."""
        response = self.client.get("/api/search?q=Example")

        self.assertEqual(response.status_code, 503)
        self.assertEqual(response.headers["Retry-After"], "5")
        self.assertIn("retry", response.get_json()["error"].lower())

    @patch("tvmaze.app.get_show_details", return_value={"show": {"id": 7}, "cast": [], "episodes": []})
    def test_show_details_returns_profile(self, _details_mock):
        """A valid show ID returns its assembled detail payload."""
        response = self.client.get("/api/shows/7")

        self.assertEqual(response.status_code, 200)
        self.assertEqual(response.get_json()["show"]["id"], 7)

    @patch(
        "tvmaze.app.get_show_details",
        side_effect=TVMazeNotFoundError("TVMaze could not find that show."),
    )
    def test_missing_show_returns_not_found(self, _details_mock):
        """An unknown show is returned as a clear 404 response."""
        response = self.client.get("/api/shows/999")

        self.assertEqual(response.status_code, 404)
        self.assertEqual(response.get_json()["error"], "TVMaze could not find that show.")

    @patch("tvmaze.app.search_shows")
    def test_too_short_search_query_is_rejected(self, search_mock):
        """Short terms receive a validation error before any upstream request."""
        response = self.client.get("/api/search?q=x")

        self.assertEqual(response.status_code, 400)
        search_mock.assert_not_called()


class TVMazeClientTests(unittest.TestCase):
    """Verify API parameters, embedded data, and upstream error translation."""

    @patch("tvmaze.tvmaze_client.urlopen")
    def test_search_uses_encoded_query_and_returns_empty_list(self, urlopen_mock):
        """An empty TVMaze search response remains a successful empty result."""
        urlopen_mock.return_value = mock_json_response([])

        results = search_shows("No matching title")

        self.assertEqual(results, [])
        request = urlopen_mock.call_args.args[0]
        self.assertEqual(parse_qs(urlparse(request.full_url).query), {"q": ["No matching title"]})

    @patch("tvmaze.tvmaze_client.urlopen")
    def test_show_index_requests_one_page(self, urlopen_mock):
        """The catalog client requests and validates a single paginated index page."""
        urlopen_mock.return_value = mock_json_response([{"id": 250, "name": "Example"}])

        shows = get_show_index_page(1)

        self.assertEqual(shows, [{"id": 250, "name": "Example"}])
        request = urlopen_mock.call_args.args[0]
        self.assertEqual(parse_qs(urlparse(request.full_url).query), {"page": ["1"]})

    @patch("tvmaze.tvmaze_client.urlopen")
    def test_show_index_rejects_invalid_page(self, urlopen_mock):
        """Negative index pages are rejected before an API request is made."""
        with self.assertRaises(ValueError):
            get_show_index_page(-1)

        urlopen_mock.assert_not_called()

    @patch("tvmaze.tvmaze_client.urlopen")
    def test_details_request_embeds_cast_and_episodes(self, urlopen_mock):
        """The detail request uses TVMaze's documented multiple-embed syntax."""
        payload = {
            "id": 7,
            "_embedded": {"cast": [{"person": {"name": "Actor"}}], "episodes": [{"name": "Pilot"}]},
        }
        urlopen_mock.return_value = mock_json_response(payload)

        details = get_show_details(7)

        request = urlopen_mock.call_args.args[0]
        query = parse_qs(urlparse(request.full_url).query)
        self.assertEqual(query, {"embed[]": ["episodes", "cast"]})
        self.assertEqual(details["show"]["id"], 7)
        self.assertEqual(details["cast"][0]["person"]["name"], "Actor")
        self.assertEqual(details["episodes"][0]["name"], "Pilot")

    @patch("tvmaze.tvmaze_client.urlopen")
    def test_rate_limit_is_reported_as_retryable(self, urlopen_mock):
        """TVMaze HTTP 429 responses become a dedicated rate-limit error."""
        urlopen_mock.side_effect = HTTPError(
            "https://api.tvmaze.com/search/shows?q=Example",
            429,
            "Too Many Requests",
            None,
            None,
        )

        with self.assertRaises(TVMazeRateLimitError):
            search_shows("Example")

    @patch("tvmaze.tvmaze_client.urlopen")
    def test_invalid_json_is_reported_explicitly(self, urlopen_mock):
        """Malformed JSON does not get converted to a success-shaped response."""
        response = mock_json_response([])
        response.read.return_value = b"not-json"
        urlopen_mock.return_value = response

        with self.assertRaisesRegex(TVMazeError, "invalid response"):
            search_shows("Example")


if __name__ == "__main__":
    unittest.main()
