"""Compile notebook expressions to parameterized, read-only listing queries."""
import ast
import math
from functools import lru_cache

from database import connect

DATA = "l.data"
DETAIL = "d.data->'detail'"
FLOOR = """CASE
 WHEN l.data->>'floor' IN ('G','Ισόγ.') THEN 0
 WHEN l.data->>'floor' IN ('UG','Υπερυψ.','Ημιώρ.') THEN 0.5
 WHEN l.data->>'floor' IN ('LG','Ημιυπ.') THEN -0.5
 WHEN l.data->>'floor' = 'Υπόγ.' THEN -1
 WHEN l.data->>'floor' ~ '^-?[0-9]+( *(st|nd|rd|th|ος))?$'
 THEN substring(l.data->>'floor' from '^-?[0-9]+')::numeric END"""
BUILT = r"""coalesce(substring(d.data->'detail'->>'year_of_construction' from '^([12][0-9]{3})$'),
 substring(l.data->>'description' from '(?i)(?:built|constructed|κατασκευής)\s*(?:in|το|του)?\s*[:,-]?\s*((?:18|19|20)[0-9]{2})\M'))::integer"""
FIELDS = {"id": "l.id", "floor_level": FLOOR, "built_year": BUILT,
          "building_age": f"(extract(year from current_date) - ({BUILT}))",
          "penthouse": r"""(d.data->'detail'->>'penthouse' IN ('1','true') OR
           concat_ws(' ',l.data->>'title',l.data->>'description') ~* '\mpenthouse\M|ρετιρέ')"""}
for name in ("price", "area", "beds", "baths", "lat", "lon"):
    FIELDS[name] = f"(l.data->>'{name}')::numeric"
for name in ("location", "title", "description", "floor", "agency"):
    FIELDS[name] = f"(l.data->>'{name}')"
FIELDS["price_per_m2"] = f"({FIELDS['price']} / nullif({FIELDS['area']},0))"
BIN = {ast.Add: "+", ast.Sub: "-", ast.Mult: "*", ast.Div: "/"}
CMP = {ast.Eq: "=", ast.NotEq: "<>", ast.Gt: ">", ast.GtE: ">=", ast.Lt: "<", ast.LtE: "<="}
METRICS = {"sum", "avg", "min", "max", "median", "count", "count_distinct"}


@lru_cache(maxsize=1)
def detail_keys(hour):
    with connect() as db:
        rows = db.execute("""SELECT DISTINCT jsonb_object_keys(data->'detail')
          FROM (SELECT data FROM atlas.listing_details LIMIT 1000) s""").fetchall()
    return sorted(key for key, in rows)


class Expression:
    def __init__(self):
        self.params = []
        self.details = False

    def parse(self, source):
        if not source or len(source) > 1800:
            raise ValueError("Invalid expression length")
        try:
            return self.visit(ast.parse(source, mode="eval").body)
        except SyntaxError as exc:
            raise ValueError("Invalid expression") from exc

    def visit(self, n):
        if isinstance(n, ast.Name) and n.id in FIELDS:
            self.details |= n.id in {"penthouse", "building_age", "built_year"}
            return FIELDS[n.id]
        if isinstance(n, ast.Constant) and type(n.value) in (str, bool, float, int):
            self.params.append(n.value)
            return "%s"
        if isinstance(n, ast.Subscript) and isinstance(n.value, ast.Name) and n.value.id in ("detail","listing"):
            if not isinstance(n.slice, ast.Constant) or not isinstance(n.slice.value,str):
                raise ValueError("Expected a property key")
            self.details |= n.value.id == "detail"
            self.params.append(n.slice.value)
            return f"({DETAIL if n.value.id == 'detail' else DATA}->>%s)"
        if isinstance(n, ast.BoolOp):
            op = " AND " if isinstance(n.op, ast.And) else " OR "
            return "(" + op.join(self.visit(v) for v in n.values) + ")"
        if isinstance(n, ast.UnaryOp) and isinstance(n.op,(ast.USub,ast.Not)):
            return "(" + ("-" if isinstance(n.op,ast.USub) else "NOT ") + self.visit(n.operand) + ")"
        if isinstance(n, ast.BinOp) and type(n.op) in BIN:
            left, right = self.visit(n.left), self.visit(n.right)
            if isinstance(n.op, ast.Div):
                right = f"nullif({right},0)"
            return f"({left} {BIN[type(n.op)]} {right})"
        if isinstance(n, ast.Compare) and len(n.ops)==1 and type(n.ops[0]) in CMP:
            return f"({self.visit(n.left)} {CMP[type(n.ops[0])]} {self.visit(n.comparators[0])})"
        if isinstance(n, ast.Call) and isinstance(n.func,ast.Name) and not n.keywords:
            name = n.func.id
            if name == "contains" and len(n.args)==2:
                return f"(strpos(lower({self.visit(n.args[0])}),lower({self.visit(n.args[1])})) > 0)"
            if len(n.args)==1:
                arg = self.visit(n.args[0])
                if name == "number":
                    # substring returns NULL for unknown and nonnumeric source values.
                    return f"substring(trim({arg}) from '^[+-]?[0-9]+[.]?[0-9]*$')::numeric"
                if name == "known":
                    return f"({arg} IS NOT NULL)"
                if name == "enabled":
                    return f"(lower({arg}) IN ('true','1','yes'))"
        raise ValueError("Unsupported expression")


def execute(plan, polygon=None):
    expr = Expression()
    table = plan["intent"] == "table"
    columns, selections = [], []
    groups = plan["groups"] if table else []
    for group in groups:
        columns.append(group["label"])
        selections.append(expr.parse(group["expr"]))
    if table:
        for metric in plan["metrics"]:
            fn = metric["fn"]
            if fn not in METRICS:
                raise ValueError("Unknown aggregate")
            arg = expr.parse(metric["expr"]) if metric["expr"] else "*"
            if arg == "*" and fn != "count":
                raise ValueError("Missing aggregate field")
            if fn == "median":
                selections.append(f"percentile_cont(0.5) within group (order by {arg})")
            elif fn == "count_distinct":
                selections.append(f"count(distinct {arg})")
            else:
                selections.append(f"{fn}({arg})")
            columns.append(metric["label"])
        if not selections:
            raise ValueError("Missing output columns")
    else:
        selections = ["l.data - 'description' - 'images'"]
    predicate = expr.parse(plan["where"] or "True")
    if polygon:
        if not isinstance(polygon, list) or not 3 <= len(polygon) <= 2048:
            raise ValueError("Invalid drawn area")
        points = []
        for pair in polygon:
            if not isinstance(pair, list) or len(pair) != 2 or not all(
                type(v) in (float, int) and math.isfinite(v) for v in pair
            ):
                raise ValueError("Invalid map coordinate")
            lat, lon = pair
            points.append(f"({lat},{lon})")
        predicate += " AND point((l.data->>'lat')::float8,(l.data->>'lon')::float8) <@ %s::polygon"
        expr.params.append("(" + ",".join(points) + ")")
    order = ""
    if table and plan["order"]:
        index = columns.index(plan["order"]) + 1
        order = str(index)
    elif not table:
        order = expr.parse(plan["order"] or "price")
    if order:
        order = " ORDER BY " + order + (" DESC" if plan["descending"] else " ASC") + " NULLS LAST"
        if not table:
            order += ", l.id"
    join = " LEFT JOIN atlas.combined_details d ON d.id=l.id" if expr.details else ""
    grouping = " GROUP BY " + ",".join(str(i+1) for i in range(len(groups))) if groups else ""
    limit = max(1,min(200,plan["limit"] or 200))
    sql = f"SELECT {', '.join(selections)} FROM atlas.combined_listings l{join} WHERE {predicate}{grouping}{order} LIMIT {limit+1}"
    with connect() as db:
        db.read_only = True
        db.execute("SET LOCAL statement_timeout = '25s'")
        rows = db.execute(sql,expr.params).fetchall()
        if not table and rows:
            ids = [row[0]["id"] for row in rows[:limit]]
            facts = db.execute(f"""
                SELECT l.id, {BUILT}, {FIELDS["penthouse"]}, extract(year from current_date)::int
                FROM atlas.combined_listings l LEFT JOIN atlas.combined_details d ON d.id=l.id
                WHERE l.id = ANY(%s)
            """, (ids,)).fetchall()
            evidence = {key: (year, penthouse, now) for key, year, penthouse, now in facts}
            for listing, in rows[:limit]:
                year, penthouse, now = evidence.get(listing["id"], (None, None, None))
                listing.update(built_year=year, advertised_penthouse=penthouse,
                               building_age=now-year if year and year <= now else None)
    truncated = len(rows)>limit
    if table:
        return dict(columns=columns, rows=rows[:limit], truncated=truncated)
    return dict(listings=[r[0] for r in rows[:limit]], truncated=truncated)
