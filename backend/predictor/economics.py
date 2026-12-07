"""
Gross margin per hectare of each of the 15 crops for ONE field (chapter 6, Economics).

    GM = R_crop + R_sub - C_total                                         (6.1)

    R_crop   yield x price.
             Yield is the mean harvest this field disclosed for that crop. With none,
             it is crops.yield_kg_ha x Yc (Yc from the salinity model, 1.0 when not given).
             A disclosed harvest is not multiplied by Yc: it already happened on this field.
             Price is the mean price this field disclosed. With none, it is crops.price_eur_kg.
             A mock catalogue price is not used. A price the farmer wrote is.
             Straw income is added only when this field disclosed both a straw yield and a price.
    R_sub    coupled + decoupled + eco-scheme 31.1, from the crop_subsidies view   (6.3)
             - decoupled (basic, redistributive) is paid for every crop; the young-farmer
               payment (Π1-30) only when young_farmer=True
             - 31.1 only when the field's previous crop is one the scheme replaces
             - agri-environment (Π3-70-5.1) is left out, as in crop_economics: a voluntary
               commitment with costs of its own
    C_total  seed + fertiliser + plant protection + contract work + irrigation   (6.5)
             1. for each category, the mean of the figures this field filled in across every
                season of this crop (model_data.seasons[].costs)
             2. a category with no figure (or a crop never grown here) takes the midpoint
                of the min-max reference ranges (migration 20261045):
                  seed        mid(seed price) x mid(seeding rate)
                  fertiliser  mid(fertiliser price) x mid(fertiliser rate)
                  protection  mid(protection cost)
                Those midpoints are a cost, not a named product.
             3. contract work and irrigation have no reference range. Contract work counts
                as 0 and is marked as assumed. Irrigation is filled later from the water
                bill; if that is also missing, the profit is left empty.

All amounts are EUR per hectare per season.

A crop whose price is a placeholder (price_kind 'mock', e.g. vetch) or missing gets None:
no margin is built on a price without a source.

Usage:

    from economics import gross_margins, load_reference

    reference = load_reference()                     # Supabase (SUPABASE_URL, SUPABASE_KEY)
    seasons = model_data_row["seasons"]              # one field, from the model_data view
    margins = gross_margins(reference, seasons, yield_factors={"cotton": 0.85})
    # {"cotton": 1234.5, "maize": 987.6, ..., "vetch": None}
"""
from __future__ import annotations

import os
from typing import Any, Mapping, Sequence

# Cost categories of model_data.seasons[].costs (season_finance)
FARMER_COST_KEYS = (
    "seed_eur_ha",
    "fertilizer_eur_ha",
    "crop_protection_eur_ha",
    "contract_work_eur_ha",
    "irrigation_eur_ha",
)

YOUNG_FARMER_SCHEME = "Π1-30"
NO_REVENUE_PRICE_KINDS = {"mock"}



# ================================================================================================
#  Reference data
# ================================================================================================
def load_reference(url: str | None = None, key: str | None = None,
                   access_token: str | None = None) -> dict[str, Any]:
    """
    Read the reference tables from Supabase (PostgREST) and return them in the shape
    gross_margins() expects. url / key default to the SUPABASE_URL / SUPABASE_KEY environment
    variables (a .env file is read when python-dotenv is installed). access_token: the user's
    JWT, when the anon key alone is not allowed to read a table.
    """
    import requests

    try:
        from dotenv import load_dotenv
        load_dotenv()
    except ImportError:
        pass

    url = (url or os.environ["SUPABASE_URL"]).rstrip("/")
    key = key or os.environ["SUPABASE_SERVICE_ROLE_KEY"]
    headers = {"apikey": key, "Authorization": f"Bearer {access_token or key}"}

    def get(table: str, select: str) -> list[dict]:
        r = requests.get(f"{url}/rest/v1/{table}", params={"select": select},
                         headers=headers, timeout=30)
        r.raise_for_status()
        return r.json()

    return {
        "crops": get("crop_group_members",
                     "group_id,crops(id,name_en,genus,yield_kg_ha,price_eur_kg,price_kind)"),
        "subsidies": get("crop_subsidies",
                         "crop_id,scheme_code,scheme_kind,amount,unit,replaces_crop_ids"),
        "seed": get("crop_cost_approaches", "*"),
        "fertilizer": get("crop_fertilizer_approaches", "*"),
        "protection": get("crop_protection_approaches", "*"),
    }


def _crop_rows(reference: Mapping[str, Any]) -> list[dict]:
    """The 15 crops: either plain crop rows, or crop_group_members rows with embedded crops."""
    rows = []
    for r in reference["crops"]:
        if "crops" in r:                       # crop_group_members?select=group_id,crops(...)
            if r.get("group_id") == "crop_shift" and r["crops"]:
                rows.append(r["crops"])
        else:
            rows.append(r)
    return rows


def _by_crop(rows: Sequence[Mapping[str, Any]] | None) -> dict[str, Mapping[str, Any]]:
    return {r["crop_id"]: r for r in rows or []}


def _mid(row: Mapping[str, Any] | None, low: str, high: str) -> float | None:
    if not row or row.get(low) is None or row.get(high) is None:
        return None
    return (float(row[low]) + float(row[high])) / 2


# ================================================================================================
#  Costs
# ================================================================================================
def reference_costs(crop_id: str, reference: Mapping[str, Any]) -> dict[str, float | None]:
    """Midpoint costs (EUR/ha) of the min-max reference tables; None where there is no range."""
    seed = _by_crop(reference.get("seed")).get(crop_id)
    fert = _by_crop(reference.get("fertilizer")).get(crop_id)
    prot = _by_crop(reference.get("protection")).get(crop_id)

    seed_price = _mid(seed, "seed_price_min_eur_kg", "seed_price_max_eur_kg")
    seed_rate = _mid(seed, "seeding_rate_min_kg_ha", "seeding_rate_max_kg_ha")
    fert_price = _mid(fert, "fertilizer_price_min_eur_kg", "fertilizer_price_max_eur_kg")
    fert_rate = _mid(fert, "fertilizer_rate_min_kg_ha", "fertilizer_rate_max_kg_ha")

    return {
        "seed_eur_ha": seed_price * seed_rate if seed_price is not None and seed_rate is not None else None,
        "fertilizer_eur_ha": fert_price * fert_rate if fert_price is not None and fert_rate is not None else None,
        "crop_protection_eur_ha": _mid(prot, "protection_cost_min_eur_ha", "protection_cost_max_eur_ha"),
        "contract_work_eur_ha": None,
        "irrigation_eur_ha": None,
    }


def _season_order(season: Mapping[str, Any]) -> tuple:
    return (season.get("harvested_on") or season.get("sown_on") or "",
            season.get("season_year") or 0,
            season.get("season_id") or 0)


def started_seasons(seasons: Sequence[Mapping[str, Any]], today: str | None = None) -> list[Mapping[str, Any]]:
    """Seasons that have started. A plan with a future sowing date is not history yet."""
    from datetime import date
    day = today or date.today().isoformat()
    started = []
    for season in seasons:
        sown = season.get("sown_on")
        if sown and str(sown) > day:
            continue
        started.append(season)
    return started


def latest_season(seasons: Sequence[Mapping[str, Any]], crop_id: str | None = None,
                  with_costs: bool = False) -> Mapping[str, Any] | None:
    """The most recent season (of crop_id, if given; with at least one cost, if with_costs)."""
    found = [s for s in seasons
             if (crop_id is None or s.get("crop_id") == crop_id)
             and (not with_costs or any((s.get("costs") or {}).get(k) is not None
                                        for k in FARMER_COST_KEYS))]
    return max(found, key=_season_order) if found else None


def _numbers(values) -> list[float]:
    out = []
    for value in values:
        if isinstance(value, bool) or not isinstance(value, (int, float)):
            continue
        out.append(float(value))
    return out


def _mean(values) -> float | None:
    nums = _numbers(values)
    if not nums:
        return None
    return sum(nums) / len(nums)


def _seasons_of(seasons: Sequence[Mapping[str, Any]], crop_id: str) -> list[Mapping[str, Any]]:
    return [season for season in seasons if season.get("crop_id") == crop_id]


def _income_values(seasons: Sequence[Mapping[str, Any]], crop_id: str, key: str) -> list[float]:
    """Disclosed income figures for one crop. A season marked undisclosed is left out."""
    found = []
    for season in _seasons_of(seasons, crop_id):
        income = season.get("income") or {}
        if income.get("disclosed") is False:
            continue
        value = income.get(key)
        if isinstance(value, bool) or not isinstance(value, (int, float)) or float(value) < 0:
            continue
        found.append(float(value))
    return found


def _straw_eur_ha(seasons: Sequence[Mapping[str, Any]], crop_id: str) -> float | None:
    revenues = []
    for season in _seasons_of(seasons, crop_id):
        income = season.get("income") or {}
        if income.get("disclosed") is False:
            continue
        kg, price = income.get("straw_kg_ha"), income.get("straw_price_eur_kg")
        if isinstance(kg, bool) or isinstance(price, bool):
            continue
        if isinstance(kg, (int, float)) and isinstance(price, (int, float)) and kg >= 0 and price >= 0:
            revenues.append(float(kg) * float(price))
    return _mean(revenues)


def _deduped(rows: Sequence[Any], name_key: str, numeric: tuple[str, ...], text: tuple[str, ...]) -> list[dict]:
    """One line per product name. Rates are the mean; a text field keeps the latest value."""
    grouped: dict[str, dict] = {}
    order: list[str] = []
    for row in rows:
        if not isinstance(row, Mapping):
            continue
        name = str(row.get(name_key) or "").strip()
        if not name:
            continue
        if name not in grouped:
            grouped[name] = {"name": name}
            order.append(name)
        bucket = grouped[name]
        for key in numeric:
            value = row.get(key)
            if isinstance(value, bool) or not isinstance(value, (int, float)):
                continue
            bucket.setdefault("_num", {}).setdefault(key, []).append(float(value))
        for key in text:
            value = row.get(key)
            if isinstance(value, str) and value:
                bucket[key] = value
    items = []
    for name in order:
        bucket = grouped[name]
        item = {"name": name}
        for key, vals in (bucket.get("_num") or {}).items():
            item[key] = round(sum(vals) / len(vals), 2)
        for key in text:
            if bucket.get(key):
                item[key] = bucket[key]
        items.append(item)
    return items


def crop_practices(crop_id: str, seasons: Sequence[Mapping[str, Any]]) -> dict[str, dict]:
    """Products this field recorded for the crop. An empty list means a typical cost and no name."""
    matching = _seasons_of(seasons, crop_id)

    def lines(key: str, name_key: str, numeric: tuple[str, ...], text: tuple[str, ...]) -> dict:
        rows: list[Any] = []
        for season in matching:
            found = season.get(key) or []
            if isinstance(found, list):
                rows.extend(found)
        items = _deduped(rows, name_key, numeric, text)
        return {"source": "farmer" if items else "reference", "items": items}

    return {
        "seed": lines("seeds", "variety_name", ("rate_kg_ha", "price_eur_kg"), ("origin",)),
        "fertilizer": lines("fertilizers", "product_name", ("rate_kg_ha", "price_eur_kg", "n_pct"), ()),
        "protection": lines("protections", "product_name", ("dose_per_ha", "price_eur_unit"),
                            ("product_type", "unit", "target")),
    }


def crop_costs(crop_id: str, seasons: Sequence[Mapping[str, Any]],
               reference: Mapping[str, Any]) -> tuple[dict[str, float], str, dict[str, Any]]:
    """
    Costs (EUR/ha) of one crop. Each category is the mean of every season of this crop where
    the farmer filled it in. A category with no figure takes the reference midpoint.
    Returns (costs, basis, meta). basis is 'farmer', 'mixed' or 'reference'.
    meta.contract_assumed_zero is true when contract work was missing and counted as 0.
    meta.farmer_keys lists the categories that came from the farmer.
    """
    ref = reference_costs(crop_id, reference)
    matching = _seasons_of(seasons, crop_id)
    costs: dict[str, float] = {}
    farmer_keys: list[str] = []
    from_reference = 0
    for key in FARMER_COST_KEYS:
        farmer_mean = _mean((season.get("costs") or {}).get(key) for season in matching)
        if farmer_mean is not None:
            costs[key] = round(farmer_mean, 2)
            farmer_keys.append(key)
        elif ref[key] is not None:
            costs[key] = ref[key]
            from_reference += 1
        else:
            costs[key] = 0.0
    basis = "farmer" if from_reference == 0 and farmer_keys else "reference" if not farmer_keys else "mixed"
    meta = {
        "contract_assumed_zero": "contract_work_eur_ha" not in farmer_keys,
        "farmer_keys": farmer_keys,
        "extra_eur_ha": _mean((season.get("costs") or {}).get("extra_eur_ha") for season in matching),
    }
    return costs, basis, meta


# ================================================================================================
#  Subsidies
# ================================================================================================
def subsidy_lines(crop_id: str, reference: Mapping[str, Any], previous_crop_id: str | None,
                  young_farmer: bool = False) -> list[dict[str, Any]]:
    """The subsidy amounts that enter the profit, each with the rule that pays it.

    kind is coupled, decoupled, eco_scheme, or replaces. A replaces line is the eco-scheme
    that pays only after one of replaces. Schemes that do not apply are left out.
    """
    lines: list[dict[str, Any]] = []
    eco: dict[str, Any] | None = None
    for s in reference.get("subsidies") or []:
        if s["crop_id"] != crop_id or s.get("amount") is None:
            continue
        if s.get("unit") not in (None, "EUR/ha"):
            continue
        amount = float(s["amount"])
        kind = s.get("scheme_kind")
        replaces = list(s.get("replaces_crop_ids") or [])
        line = {"code": s.get("scheme_code"), "kind": kind, "amount": round(amount, 2), "replaces": None}
        if replaces:
            if previous_crop_id in replaces and (eco is None or amount > float(eco["amount"])):
                eco = {**line, "kind": "replaces", "replaces": replaces}
        elif kind in ("coupled", "eco_scheme"):
            lines.append(line)
        elif kind == "decoupled":
            if s.get("scheme_code") == YOUNG_FARMER_SCHEME and not young_farmer:
                continue
            lines.append(line)
    if eco:
        lines.append(eco)
    return lines


def crop_subsidy(crop_id: str, reference: Mapping[str, Any], previous_crop_id: str | None,
                 young_farmer: bool = False) -> float:
    """Coupled + decoupled + 31.1 (EUR/ha) for one crop on this field."""
    return sum(float(line["amount"]) for line in subsidy_lines(crop_id, reference, previous_crop_id, young_farmer))


# ================================================================================================
#  Gross margin
# ================================================================================================
def margin_breakdown(reference: Mapping[str, Any], seasons: Sequence[Mapping[str, Any]] = (),
                     yield_factors: Mapping[str, float] | None = None,
                     young_farmer: bool = False) -> dict[str, dict[str, Any]]:
    """Revenue, subsidies, costs and margin of every crop, for checking the numbers."""
    seasons = started_seasons(seasons)
    previous = latest_season(seasons)
    previous_crop_id = previous.get("crop_id") if previous else None
    yield_factors = yield_factors or {}

    out = {}
    for crop in _crop_rows(reference):
        crop_id = crop["id"]
        yc = float(yield_factors.get(crop_id, 1.0))
        costs, basis, meta = crop_costs(crop_id, seasons, reference)
        subsidy = crop_subsidy(crop_id, reference, previous_crop_id, young_farmer)
        lines = subsidy_lines(crop_id, reference, previous_crop_id, young_farmer)
        farmer_yield = _mean(_income_values(seasons, crop_id, "yield_kg_ha"))
        farmer_price = _mean(_income_values(seasons, crop_id, "price_eur_kg"))
        catalogue_yield = crop.get("yield_kg_ha")
        catalogue_price = crop.get("price_eur_kg")
        mock = crop.get("price_kind") in NO_REVENUE_PRICE_KINDS

        if farmer_yield is not None:
            yld, yield_source = farmer_yield, "farmer"
        elif isinstance(catalogue_yield, (int, float)) and not isinstance(catalogue_yield, bool):
            yld, yield_source = float(catalogue_yield) * yc, "reference"
        else:
            yld, yield_source = None, None

        if farmer_price is not None:
            price, price_source, unofficial = farmer_price, "farmer", False
        elif isinstance(catalogue_price, (int, float)) and not isinstance(catalogue_price, bool) and not mock:
            price, price_source, unofficial = float(catalogue_price), "reference", False
        else:
            price, price_source, unofficial = None, None, True

        straw = _straw_eur_ha(seasons, crop_id)
        if unofficial or yld is None or price is None:
            revenue, margin, straw_used = None, None, None
        else:
            straw_used = 0.0 if straw is None else straw
            revenue = yld * price + straw_used
            margin = revenue + subsidy - sum(costs.values())

        out[crop_id] = {
            "revenue_eur_ha": revenue,
            "subsidy_eur_ha": subsidy,
            "subsidy_lines": lines,
            "costs_eur_ha": costs,
            "cost_total_eur_ha": sum(costs.values()),
            "cost_basis": basis,
            "margin_eur_ha": None if margin is None else round(margin, 2),
            "yield_kg_ha": None if yld is None else round(yld),
            "yield_source": yield_source,
            "price_eur_kg": None if price is None else round(price, 4),
            "price_source": price_source,
            "price_unofficial": unofficial,
            "straw_eur_ha": None if straw_used is None else round(straw_used),
            "contract_assumed_zero": meta["contract_assumed_zero"],
            "farmer_keys": meta["farmer_keys"],
            "extra_eur_ha": meta["extra_eur_ha"],
            "practices": crop_practices(crop_id, seasons),
        }
    return out


def gross_margins(reference: Mapping[str, Any], seasons: Sequence[Mapping[str, Any]] = (),
                  yield_factors: Mapping[str, float] | None = None,
                  young_farmer: bool = False) -> dict[str, float | None]:
    """
    {crop_id: gross margin in EUR/ha} for the 15 crops on one field.

    reference      load_reference() output
    seasons        the field's seasons (model_data.seasons): crop_id, dates, costs
    yield_factors  {crop_id: Yc} from the salinity model; 1.0 for a crop not given
    young_farmer   add the young-farmer payment (Π1-30)
    """
    return {crop_id: row["margin_eur_ha"]
            for crop_id, row in margin_breakdown(reference, seasons, yield_factors,
                                                 young_farmer).items()}


if __name__ == "__main__":
    import json
    import sys

    seasons = json.load(open(sys.argv[1], encoding="utf-8")) if len(sys.argv) > 1 else []
    if isinstance(seasons, dict):
        seasons = seasons.get("seasons", [])
    print(json.dumps(gross_margins(load_reference(), seasons), ensure_ascii=False, indent=2))
