"""Google Business falso en memoria para los tests (nunca sale a la red).

`FakeGbp().install(monkeypatch)` sustituye `gbp_service._transport`. Responde al
canje y refresco de tokens, a la lista de cuentas y fichas, a las cifras diarias
(`fetchMultiDailyMetricsTimeSeries`) y a las búsquedas mensuales.
"""
from __future__ import annotations

import base64
import json
from datetime import date, timedelta

import httpx

from backend.services import gbp_service


class FakeGbp:
    def __init__(self):
        # location_name → {"title", "website", "account"}
        self.locations: dict[str, dict] = {}
        # location_name → {día: {métrica de la API: valor}}
        self.daily: dict[str, dict[date, dict[str, int]]] = {}
        # (location_name, mes día 1) → [(keyword, value | None, threshold | None)]
        self.keywords: dict[tuple[str, date], list[tuple[str, int | None, int | None]]] = {}
        self.refresh_status = 200
        self.token_scope = f"{gbp_service.SCOPE} openid email"
        self.token_email = "fichas@example.com"
        self.daily_status = 200
        self.requests: list[httpx.Request] = []

    def install(self, monkeypatch) -> FakeGbp:
        monkeypatch.setattr(gbp_service, "_transport", lambda: httpx.MockTransport(self.handle))
        gbp_service.clear_locations_cache()
        return self

    def add_location(self, location_id: int, title: str, website: str | None = None,
                     account: str = "accounts/1") -> str:
        name = f"locations/{location_id}"
        self.locations[name] = {"title": title, "website": website, "account": account}
        return name

    def fill_daily(self, location: str, start: date, end: date, **values) -> None:
        """Cada día de [start, end] con esos valores por métrica de la API."""
        day = start
        while day <= end:
            self.daily.setdefault(location, {})[day] = dict(values)
            day += timedelta(days=1)

    def daily_calls(self) -> list[httpx.Request]:
        return [r for r in self.requests if "fetchMultiDailyMetricsTimeSeries" in r.url.path]

    def handle(self, request: httpx.Request) -> httpx.Response:
        self.requests.append(request)
        path = request.url.path
        if request.url.host == "oauth2.googleapis.com":
            body = dict(httpx.QueryParams(request.content.decode()))
            if body.get("grant_type") == "authorization_code":
                return httpx.Response(200, json={
                    "access_token": "at", "refresh_token": "rt-nuevo", "scope": self.token_scope,
                    "id_token": "x." + base64.urlsafe_b64encode(
                        json.dumps({"email": self.token_email}).encode()).decode().rstrip("=") + ".y"})
            if self.refresh_status != 200:
                return httpx.Response(self.refresh_status, json={"error": "invalid_grant"})
            return httpx.Response(200, json={"access_token": "at", "expires_in": 3600})
        if request.headers.get("Authorization") != "Bearer at":
            return httpx.Response(401)
        if path == "/v1/accounts":
            accounts = sorted({loc["account"] for loc in self.locations.values()})
            return httpx.Response(200, json={"accounts": [{"name": a, "accountName": a} for a in accounts]})
        if path.endswith("/locations") and path.startswith("/v1/accounts/"):
            account = path[len("/v1/"):-len("/locations")]
            return httpx.Response(200, json={"locations": [
                {"name": name, "title": loc["title"], "websiteUri": loc["website"],
                 "storefrontAddress": {"addressLines": ["Calle 1"], "locality": "Toledo"}}
                for name, loc in self.locations.items() if loc["account"] == account
            ]})
        if path.endswith(":fetchMultiDailyMetricsTimeSeries"):
            if self.daily_status != 200:
                return httpx.Response(self.daily_status, text="PERMISSION_DENIED")
            location = path[len("/v1/"):-len(":fetchMultiDailyMetricsTimeSeries")]
            p = request.url.params
            start = date(int(p["dailyRange.startDate.year"]), int(p["dailyRange.startDate.month"]),
                         int(p["dailyRange.startDate.day"]))
            end = date(int(p["dailyRange.endDate.year"]), int(p["dailyRange.endDate.month"]),
                       int(p["dailyRange.endDate.day"]))
            series = []
            for metric in p.get_list("dailyMetrics"):
                values = []
                day = start
                while day <= end:
                    point = {"date": {"year": day.year, "month": day.month, "day": day.day}}
                    value = self.daily.get(location, {}).get(day, {}).get(metric)
                    if value:  # Google omite `value` cuando es 0 o aún no hay dato
                        point["value"] = str(value)
                    values.append(point)
                    day += timedelta(days=1)
                series.append({"dailyMetric": metric, "timeSeries": {"datedValues": values}})
            return httpx.Response(200, json={"multiDailyMetricTimeSeries": [{"dailyMetricTimeSeries": series}]})
        if path.endswith("/searchkeywords/impressions/monthly"):
            location = path[len("/v1/"):-len("/searchkeywords/impressions/monthly")]
            p = request.url.params
            month = date(int(p["monthlyRange.startMonth.year"]), int(p["monthlyRange.startMonth.month"]), 1)
            rows = []
            for keyword, value, threshold in self.keywords.get((location, month), []):
                insight = {"value": str(value)} if value is not None else {"threshold": str(threshold)}
                rows.append({"searchKeyword": keyword, "insightsValue": insight})
            return httpx.Response(200, json={"searchKeywordsCounts": rows} if rows else {})
        return httpx.Response(404)
