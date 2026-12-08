"""Normal organizer operations against an isolated synthetic Docker rehearsal."""
import json
import os
import ssl
import sys
import urllib.request
from datetime import date, timedelta

origin = os.environ["SITE_ORIGIN"]
tls = ssl.create_default_context(cafile=os.environ["RESTORE_CA"])
event_id = "docker-restore-fixture"
title = "Проверочный концерт Docker"
booking_id = "docker-restore-booking"
seat = "P-1-2"


def request(path, method="GET", body=None, cookie=None):
    headers = {"Origin": origin}
    if body is not None:
        headers["Content-Type"] = "application/json"
    if cookie:
        headers["Cookie"] = cookie
    req = urllib.request.Request(origin + path, method=method, headers=headers,
                                 data=None if body is None else json.dumps(body).encode())
    with urllib.request.urlopen(req, context=tls, timeout=8) as response:
        return json.load(response), response.headers


_, headers = request("/api/login", "POST", {"password": os.environ["ADMIN_PASSWORD"]})
cookie = headers["Set-Cookie"].split(";", 1)[0]
assert "; Secure" in headers["Set-Cookie"]
state, _ = request("/api/admin/state", cookie=cookie)

if sys.argv[1:] == ["seed"]:
    venue = {"id": "docker-restore-hall", "name": "Проверочный зал", "address": "",
             "sections": [{"key": "P", "name": "Партер", "rows": 1, "width": 4, "aisle": False}]}
    published = {"id": event_id, "title": title, "date": (date.today() + timedelta(days=30)).isoformat(),
                 "time": "17:00", "venue": venue, "theme": {}, "contacts": {}}
    workspace = {"activeEventId": event_id, "venues": [venue],
                 "events": [dict(published, venueId=venue["id"], published=published)]}
    request("/api/admin/workspace", "PUT", {"workspace": workspace, "revision": state["revision"]}, cookie)
    layout = json.dumps([venue["id"], [["P", "Партер", [1, 4, False]]]],
                        ensure_ascii=False, separators=(",", ":"))
    booked, _ = request("/api/bookings", "POST", {"eventId": event_id, "layout": layout,
                         "ticket": {"id": booking_id, "guest": "Проверочный зритель",
                                    "places": [{"id": seat}]}}, cookie)
    assert booked["result"] == "saved", booked
elif sys.argv[1:] == ["verify"]:
    event = next(evt for evt in state["workspace"]["events"] if evt["id"] == event_id)
    assert event["title"] == title and event["published"]["title"] == title
    marker, _ = request("/server-mode.json")
    assert marker == {"server": True}
else:
    raise SystemExit("Expected seed or verify")

seats, _ = request("/api/public/seats?event=" + event_id)
reservations = seats["reservations"]
assert len(reservations) == 1 and reservations[0]["id"] == booking_id
assert [place["id"] for place in reservations[0]["places"]] == [seat]
print(f"Docker rehearsal: {sys.argv[1]} checks passed.")
