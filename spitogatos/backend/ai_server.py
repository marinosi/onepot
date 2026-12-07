"""Serve the AI property search API on the terminal's internal container network."""
from collections import OrderedDict
from decimal import Decimal
from functools import lru_cache
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
import json
import secrets
import threading
import time
from urllib.error import HTTPError

import psycopg

from ai_search import build_search, describe_search, run_search, translate_search
from database import connect
from notebook_query import execute as execute_notebook


SEARCH_REQUESTS = threading.BoundedSemaphore(3)
PLANS = OrderedDict()
CHATS = OrderedDict()
CONTEXT_LOCK = threading.Lock()
CONTEXT_LIMIT = 128
CHAT_LIFETIME = 7200
PLAN_LIFETIME = 600


def save_context(store, lifetime, value):
    token = secrets.token_urlsafe(24)
    with CONTEXT_LOCK:
        now = time.monotonic()
        while store and (next(iter(store.values()))[0] <= now or len(store) >= CONTEXT_LIMIT):
            store.popitem(last=False)
        store[token] = (now + lifetime, value)
    return token


def load_context(store, token):
    with CONTEXT_LOCK:
        entry = store.get(token)
        if entry and entry[0] > time.monotonic():
            return entry[1]
    return None


def encode_number(value):
    if isinstance(value, Decimal):
        return float(value)
    raise TypeError("Unsupported result type")


@lru_cache(maxsize=1)
def first_page(window):
    # The time bucket shares the first page across new arrivals for up to 60 seconds.
    with connect() as connection:
        connection.read_only = True
        connection.execute("SET LOCAL statement_timeout = '5s'")
        snapshot, rows = connection.execute("""
            SELECT (SELECT scraped_at FROM atlas.combined_snapshot),
                   COALESCE(jsonb_agg(page.data ORDER BY page.position, page.id), '[]')
            FROM (
                SELECT position, id, data - 'description' AS data
                FROM atlas.listings ORDER BY position, id LIMIT 40
            ) AS page
        """).fetchone()
    return {"scraped_at": snapshot.isoformat(), "listings": rows,
            "capabilities": {"listing_detail": True}}


class Handler(BaseHTTPRequestHandler):
    def setup(self):
        super().setup()
        self.connection.settimeout(10)

    def respond(self, status, payload, cache_control="no-store"):
        content = json.dumps(payload, ensure_ascii=False, default=encode_number).encode()
        self.send_response(status)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(content)))
        self.send_header("Cache-Control", cache_control)
        self.end_headers()
        try:
            self.wfile.write(content)
        except (BrokenPipeError, ConnectionResetError):
            pass

    def do_GET(self):
        if self.path != "/api/terminal/first-page":
            self.respond(404, {"error": "Unknown endpoint."})
            return
        try:
            self.respond(200, first_page(int(time.monotonic() // 60)), "public, max-age=60")
        except psycopg.Error as error:
            self.log_error("First page unavailable (%s)", error.sqlstate or type(error).__name__)
            self.respond(503, {"error": "The first page is temporarily unavailable."})

    def do_POST(self):
        if self.path not in {"/api/ai-search/chat", "/api/ai-search/prepare", "/api/ai-search/run"}:
            self.respond(404, {"error": "Unknown endpoint."})
            return
        if self.headers.get("Sec-Fetch-Site") in {"cross-site", "same-site"}:
            self.respond(403, {"error": "Open the search from the terminal."})
            return
        if self.headers.get_content_type() != "application/json":
            self.respond(415, {"error": "Expected JSON."})
            return
        try:
            length = int(self.headers.get("Content-Length", "0"))
            if not 1 <= length <= 131072:
                raise ValueError("Invalid length")
            body = json.loads(self.rfile.read(length))
            if not isinstance(body, dict):
                raise ValueError("Invalid request")
        except (ValueError, OSError):
            self.respond(400, {"error": "Invalid search request."})
            return
        if self.path.endswith("/chat"):
            self.chat(body.get("request"), body.get("conversation"), body.get("polygon"), body.get("remove_tag"))
        elif self.path.endswith("/prepare"):
            self.prepare(body.get("request"))
        else:
            self.run(body.get("plan"))

    def chat(self, request, token, polygon=None, remove=None):
        if remove is None and (not isinstance(request, str) or not 2 <= len(request.strip()) <= 1000):
            self.respond(400, {"error": "Enter a property request of 2 to 1,000 characters."})
            return
        context = (None, ())
        if token is not None:
            context = load_context(CHATS, token) if isinstance(token, str) else None
        if context is None:
            self.respond(410, {"error": "This search chat has expired. Start a new search to continue."})
            return
        if not SEARCH_REQUESTS.acquire(blocking=False):
            self.respond(429, {"error": "AI search is busy. Try again shortly."})
            return
        try:
            active, pending = context
            if remove is None:
                request = request.strip()
                plan = translate_search(request, active, pending, notebook=True)
            else:
                if not active or type(remove) is not int or not -2 <= remove < len(active["tags"]):
                    self.respond(400, {"error": "This filter is no longer active."})
                    return
                plan = dict(active, operation=None)
                if remove == -1:
                    plan.update(order="", limit=None, descending=False)
                elif remove >= 0:
                    plan["tags"] = [tag for i, tag in enumerate(active["tags"]) if i != remove]
                # -2 refreshes the query when the drawn boundary is removed.
            if plan["intent"] == "search":
                plan["where"] = " and ".join("(" + tag["expr"] + ")" for tag in plan["tags"])
                labels = [tag["label"] for tag in plan["tags"]]
                ranked = bool(plan["limit"] or plan["descending"] or plan["order"] not in ("", "price"))
                if ranked:
                    order = (plan["order"] or "price").replace("_", " ")
                    labels.append((f'First {plan["limit"]} · ' if plan["limit"] else "") +
                                  order.capitalize() + (" ↓" if plan["descending"] else " ↑"))
                if remove is not None:
                    plan["message"] = " · ".join(labels) or "Full market"
                    if not labels:
                        self.respond(200, {"intent":"full_market", "conversation":None})
                        return
            intent = plan["intent"]
            if intent == "analyse":
                if plan["operation"] is None:
                    raise ValueError("Missing notebook operation")
                pending = ({"role": "user", "content": request},
                           {"role": "assistant", "content": f"Applied {plan['operation']} to {plan['measure']}."})
                token = save_context(CHATS, CHAT_LIFETIME, (active, pending))
                self.respond(200, {"intent": intent, "operation": plan["operation"],
                                   "measure": plan["measure"], "conversation": token})
                return
            if intent == "out_of_scope":
                self.respond(200, {"intent": intent, "message": "Ask for filters on homes for sale in Athens.",
                                   "conversation": token})
                return
            if intent == "clarify":
                message = (plan["message"] or "Could you specify the property filters you want?")[:300]
                pending = pending[-2:] + (
                    {"role": "user", "content": request}, {"role": "assistant", "content": message},
                )
                token = save_context(CHATS, CHAT_LIFETIME, (active, pending))
                self.respond(200, {"intent": intent, "message": message, "conversation": token})
                return
            if intent not in ("search", "table"):
                raise ValueError("Unknown intent")
            result = execute_notebook(plan, polygon)
            if intent == "table":
                # A table is an output. The cell map still represents its last listing search.
                pending = ({"role": "user", "content": request},
                           {"role": "assistant", "content": "Last table query: " + json.dumps(plan)})
                context = (active, pending)
            else:
                context = (plan, ())
            token = save_context(CHATS, CHAT_LIFETIME, context)
            self.respond(200, {"intent": intent, "conversation": token, "filters": [plan["message"]],
                               "tags": labels if intent == "search" else [],
                               "tag_ids": ([*range(len(plan["tags"])), *([-1] if ranked else [])]
                                           if intent == "search" else []), "operation": plan["operation"], "measure": plan["measure"], **result})
        except psycopg.Error as error:
            self.log_error("Property query failed (%s)", error.sqlstate or type(error).__name__)
            self.respond(503, {"error": "The database could not complete the search. Try narrower filters."})
        except (OSError, ValueError, KeyError, TypeError) as error:
            detail = error.code if isinstance(error, HTTPError) else type(error).__name__
            self.log_error("AI search failed (%s)", detail)
            self.respond(502, {"error": "AI search could not complete the request. Try again shortly."})
        finally:
            SEARCH_REQUESTS.release()

    def prepare(self, request):
        if not isinstance(request, str) or not 2 <= len(request.strip()) <= 1000:
            self.respond(400, {"error": "Enter a property request of 2 to 1,000 characters."})
            return
        if not SEARCH_REQUESTS.acquire(blocking=False):
            self.respond(429, {"error": "AI search is busy. Try again shortly."})
            return
        try:
            plan = translate_search(request.strip())
            intent = plan.get("intent")
            if intent == "out_of_scope":
                self.respond(200, {"intent": intent, "message": "Ask for filters on homes for sale in Athens."})
                return
            if intent == "clarify":
                self.respond(200, {"intent": intent, "message": plan["message"][:300]})
                return
            if intent != "search":
                raise ValueError("Unknown intent")
            sql, parameters = build_search(plan)
            preview = sql
            for index in range(1, len(parameters) + 1):
                preview = preview.replace("%s", f"${index}", 1)
            self.respond(200, {
                "intent": intent, "plan": save_context(PLANS, PLAN_LIFETIME, (sql, parameters)),
                "sql": preview, "parameters": parameters,
            })
        except (OSError, ValueError, KeyError, TypeError) as error:
            detail = error.code if isinstance(error, HTTPError) else type(error).__name__
            self.log_error("AI translation failed (%s)", detail)
            self.respond(502, {"error": "AI search could not prepare the request. Try again shortly."})
        finally:
            SEARCH_REQUESTS.release()

    def run(self, token):
        plan = load_context(PLANS, token) if isinstance(token, str) else None
        if plan is None:
            self.respond(410, {"error": "This preview expired. Generate the query again."})
            return
        try:
            self.respond(200, run_search(*plan))
        except psycopg.Error as error:
            self.log_error("Property query failed (%s)", error.sqlstate or type(error).__name__)
            self.respond(503, {"error": "The database could not complete the search. Try narrower filters."})


if __name__ == "__main__":
    ThreadingHTTPServer(("0.0.0.0", 8080), Handler).serve_forever()
