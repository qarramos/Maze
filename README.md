# TVMaze Show Explorer

A responsive local web app for exploring television listings from the public [TVMaze API](https://www.tvmaze.com/api). Search for a show, select the correct match, and view its summary, rating, genres, schedule, channel, cast, and episode air dates and runtimes.

> **Scope:** TVMaze's public catalog covers TV shows and episodes. This app does not search for standalone movies.

## Run locally

From PowerShell in the workspace root:

```powershell
py -m venv tvmaze\.venv
.\tvmaze\.venv\Scripts\Activate.ps1
python -m pip install -r tvmaze\requirements.txt
python -m tvmaze.app
```

Open [http://127.0.0.1:5000](http://127.0.0.1:5000) in a browser. The app binds to the local computer only; stop it with `Ctrl+C`.

## Run the tests

With the same virtual environment active and the current directory set to the workspace root:

```powershell
python -m unittest discover -s tvmaze\tests -v
```

Tests mock TVMaze responses, so they do not depend on internet access or change data on the service.

## What it shows

- Fuzzy TV show search with selectable matches for similarly named listings.
- TVMaze community rating, poster, summary, genres, status, type, premiere/end dates, language, and official site availability.
- Catalog screening flags: ratings of 8.0 or higher are marked highly rated; missing ratings are flagged for review; English-language documentaries display an in-app content-review alert.
- Clickable screening rules browse the full TVMaze show catalog in pages and display matching shows; use “Scan next catalog page” to continue finding matches.
- Regular airtime, network or streaming channel, broadcast country, and listed runtime.
- Main cast with character names and portraits when available.
- Upcoming episodes, or recent episodes when none are scheduled, including season/episode numbers, air dates, airtimes, and runtimes when listed.
- Clear empty-result, missing-show, connectivity, timeout, invalid-response, and rate-limit messages.

Some fields may be absent from TVMaze for a given listing. Episode airtimes and show schedule times are presented as published by TVMaze; the app displays the channel timezone when provided.

The screening flags are triage aids, not acquisition or scheduling decisions. Documentary matching is case-insensitive, and a missing rating is treated as unavailable rather than as a score of zero.

The catalog browser requests one TVMaze show-index page at a time (up to 250 shows per page). Continue scanning until the app reports that it has reached the end to see all matches; TVMaze may rate-limit requests, in which case the page can be retried after the indicated delay.

## Data attribution

Show information and images are provided by [TVMaze](https://www.tvmaze.com/) under [CC BY-SA](https://creativecommons.org/licenses/by-sa/4.0/). The interface links back to TVMaze and identifies it as the source.
