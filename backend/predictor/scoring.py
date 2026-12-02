"""
Scoring model: ranks the crops that survived pruning and builds the 4 recommendations
(most economic, most environmental, best mix, continue the current crop) as a JSON-ready dict.

Every input can be missing (None / not answered). Then the model either
  - ESTIMATES it from something else (e.g. soil salinity from the farmer's answer), flagged as "estimated", or
  - LEAVES IT OUT of that sub-score (the other parts are averaged), and lowers the confidence.

Scores are 0-100 % (100 = best). Money is € per hectare for the coming season.
"""
import json
from pathlib import Path

from economics import _crop_rows, latest_season, margin_breakdown

PROFILES_PATH = Path(__file__).parent / "model_data/crop_profiles.json"

SEASON_TEMP_MARGIN_C = 5        # a coldest/warmest month closer than this to the absolute limit counts as risky
MARGIN_SCALE_EUR_HA = (-300, 1200)   # margin that scores 0 % .. 100 % economically
# A crop that needs twice the farmer's maximum cycle keeps 65 % of its mixed score.
CYCLE_PENALTY = 0.35
# Mixed shows the runner-up when it is this close (0-1 score) to the financial winner.
CLOSE_GAP = 0.08

# Model names in crops.json differ from the catalogue ids the seasons and the subsidy tables use.
DB_OF = {
    "durum_wheat": "wheat_durum",
    "soft_wheat": "wheat_soft",
    "common_vetch": "vetch",
    "clover": "alfalfa",
}
MODEL_OF = {db: model for model, db in DB_OF.items()}

# Farmer answers -> numbers (only used when the measured / modelled value is missing)
SALINITY_ANSWER_ECE = {"never": 1.0, "rarely": 2.0, "sometimes": 3.0, "some": 3.0, "often": 6.0, "always": 10.0}
DRAINAGE_ANSWER = {"hours": 1.0, "day": 0.9, "days": 0.5, "week": 0.2, "weeks": 0.2, "never": 0.1}       # 1 = drains well
FROST_ANSWER = {"never": 0.0, "rarely": 0.3, "sometimes": 0.6, "often": 1.0}               # 1 = frequent frost
PRIORITY_TO_PART = {"raiseIncome": "economic", "cutCosts": "economic",
                    "saveWater": "environmental", "soilHealth": "environmental", "buildSoil": "environmental",
                    "lessChemicals": "environmental",
                    "lessWork": "practical", "lessTools": "practical"}


# ------------------------------------------------------------------------------- helpers --
def mean(values, weights=None):
    """Weighted mean that skips None values (and their weights). None if nothing is left."""
    weights = weights or [1] * len(values)
    pairs = [(v, w) for v, w in zip(values, weights) if v is not None]
    total = sum(w for _, w in pairs)
    return sum(v * w for v, w in pairs) / total if total else None


def clip(x, lo=0.0, hi=1.0):
    return max(lo, min(hi, x))


def range_score(value, opt_min, opt_max, abs_min=None, abs_max=None):
    """1 inside the optimal range, falling linearly to 0 at the absolute limit
    (or at 50 % / 150 % of the optimal bound when there is no absolute limit)."""
    if value is None or opt_min is None or opt_max is None:
        return None
    if opt_min <= value <= opt_max:
        return 1.0
    if value < opt_min:
        floor = abs_min if abs_min is not None and abs_min < opt_min else opt_min * 0.5
        return clip((value - floor) / (opt_min - floor))
    ceil = abs_max if abs_max is not None and abs_max > opt_max else opt_max * 1.5
    return clip((ceil - value) / (ceil - opt_max))


def pct(x):
    return None if x is None else round(100 * x, 1)


def normalise(values):
    """{name: value} -> {name: 0..1} (best = 1). Equal values -> all 1."""
    known = {k: v for k, v in values.items() if v is not None}
    if not known:
        return dict.fromkeys(values)
    lo, hi = min(known.values()), max(known.values())
    return {k: (None if v is None else (1.0 if hi == lo else (v - lo) / (hi - lo))) for k, v in values.items()}


def db_id(name):
    """Catalogue id for a model crop name. Unknown names pass through."""
    return DB_OF.get(name, name) if name else name


def model_id(name):
    """Model crop name for a catalogue id. Unknown names pass through."""
    return MODEL_OF.get(name, name) if name else name


def crop_keys(name):
    """Every spelling of one crop, so an exclusion stored as wheat_durum matches durum_wheat."""
    if not name:
        return set()
    text = str(name).lower()
    return {text, str(db_id(text)).lower(), str(model_id(text)).lower()}


def cycle_caution(crop, max_days):
    """The shortest cycle is past the farmer's maximum. None when it fits, or when either number is missing."""
    shortest = None if crop is None else crop.get("cycle_days_min")
    if max_days is None or shortest is None or shortest <= max_days:
        return None
    return {"shortest_days": int(shortest), "max_days": int(max_days)}


def cycle_factor(caution):
    """1 when the cycle fits. A crop that needs twice the allowed days keeps 1 - CYCLE_PENALTY."""
    if not caution or caution["max_days"] <= 0:
        return 1.0
    overrun = (caution["shortest_days"] - caution["max_days"]) / caution["max_days"]
    return 1 - CYCLE_PENALTY * min(max(overrun, 0.0), 1.0)


def find_ece(result, field=0):
    """Soil salinity ECe (dS/m) from the salinity model's result, if it reports one (any numeric key with 'ece')."""
    try:
        data = result["fields"][field]
    except (TypeError, KeyError, IndexError):
        return None
    for key, value in data.items():
        if "ece" in key.lower() and isinstance(value, (int, float)):
            return float(value)
    return None


# ----------------------------------------------------------------------- field context --
def field_context(field_info, farmer, salinity_result):
    """Everything the scoring needs about the field and farmer, with estimates for missing values.
    Each value is (value, source) with source 'measured', 'farmer', 'estimated' or None (missing)."""
    fa = farmer.get("field") or {}
    ga = farmer.get("general") or {}
    ctx = {}

    def put(key, value, source):
        ctx[key] = (value, source if value is not None else None)

    # salinity: the model's ECe > the farmer's answer (only when the model gave no result at all,
    # because a model that ran has already removed the crops that can't stand this field's salt)
    ece = find_ece(salinity_result)
    model_ran = bool(salinity_result and salinity_result.get("fields"))
    if ece is not None:
        put("ece", ece, "measured")
    elif not model_ran:
        put("ece", SALINITY_ANSWER_ECE.get(fa.get("salinity")), "farmer")
    else:
        put("ece", None, None)
    put("salinity_answer", SALINITY_ANSWER_ECE.get(fa.get("salinity")), "farmer")   # used as a risk signal
    put("salinity_model", model_ran or None, "measured")

    put("ph", field_info.get("soil_ph_0_30cm"), "measured")
    put("months", [v for k, v in sorted(field_info.items()) if k.startswith("temp_month_") and v is not None] or None,
        "measured")
    put("coldest", field_info.get("temp_coldest_month_c"), "measured")
    put("warmest", field_info.get("temp_warmest_month_c"), "measured")
    put("rain_annual", field_info.get("rain_annual_mm"), "measured")
    put("clay", field_info.get("soil_clay_pct"), "measured")

    # drainage: farmer's answer, else estimated from clay % and elevation (low, clayey fields drain slowly)
    drainage = DRAINAGE_ANSWER.get(fa.get("drainage"))
    if drainage is not None:
        put("drainage", drainage, "farmer")
    else:
        clay, elev = field_info.get("soil_clay_pct"), field_info.get("elevation_mean_m")
        est = mean([None if clay is None else clip(1 - (clay - 20) / 40),
                    None if elev is None else (0.5 if elev < 1 else 1.0)])
        put("drainage", est, "estimated")

    put("frost", FROST_ANSWER.get(fa.get("frost")), "farmer")
    put("stony", (fa.get("soilTexture") == "stony") if fa.get("soilTexture") else None, "farmer")
    put("water_shortage", fa.get("waterShortage"), "farmer")                    # 1 (none) .. 5 (severe)
    put("risk_attitude", ga.get("riskAttitude"), "farmer")                      # 1 (careful) .. 5 (bold)
    put("priorities", [p for p in ga.get("priorities") or [] if p != "none"] or None, "farmer")
    put("machinery", ga.get("machinery"), "farmer")
    put("labour", ga.get("labour"), "farmer")
    put("soil_test", None if fa.get("lastSoilTest") is None else fa["lastSoilTest"] not in ("none", "never"), "farmer")
    return ctx


# ------------------------------------------------------------------------ crop economics --
def field_economics(row, water_row, seasons, crop_db, crop_ref, rel_yield):
    """One crop's margin for the page.

    Revenue, the reference costs and the subsidy rules come from economics.margin_breakdown.
    A cost category the farmer filled in for this crop is already in that breakdown.
    Irrigation is the farmer's figure when they gave one. Otherwise it is the water bill
    calculated for this season. If neither exists, the profit is left empty: missing water
    is not free. An extra cost the farmer typed on that season is added too.

    The subsidy is the amount the rules pay for growing this crop after the field's previous
    crop. The subsidy written on an old season is what that season received, so it is not
    copied onto the next crop.
    """
    if not row:
        return None, [f"no reference data for {crop_db}"]
    # A mock or missing price must not become a profit. Yield and the subsidy still stand.
    unofficial = row.get("revenue_eur_ha") is None
    costs = dict(row["costs_eur_ha"])
    season = latest_season(seasons, crop_db, with_costs=True)
    reported = (season or {}).get("costs") or {}
    notes = []
    basis = row.get("cost_basis") or "reference"
    water_known = True
    if reported.get("irrigation_eur_ha") is None:
        calculated = (water_row or {}).get("cost_eur_ha")
        if calculated is None:
            water_known = False
        else:
            costs["irrigation_eur_ha"] = float(calculated)
            basis = "mixed"
            notes.append("irrigation is the water calculated for this season")
    latest = latest_season(seasons, crop_db)
    extra = ((latest or {}).get("costs") or {}).get("extra_eur_ha")
    if extra is None:
        extra = reported.get("extra_eur_ha")
    if extra is not None:
        costs["extra_eur_ha"] = float(extra)
    total = sum(float(v) for v in costs.values())
    revenue = None if unofficial else float(row["revenue_eur_ha"])
    subsidy = float(row.get("subsidy_eur_ha") or 0)
    yc = 1.0 if rel_yield is None else float(rel_yield)
    base_yield = None if not crop_ref or crop_ref.get("yield_kg_ha") is None else float(crop_ref["yield_kg_ha"])
    yield_kg = None if base_yield is None else round(base_yield * yc)
    price = None if unofficial or not crop_ref or crop_ref.get("price_eur_kg") is None else float(crop_ref["price_eur_kg"])
    margin = None if unofficial or not water_known or revenue is None else round(revenue + subsidy - total, 2)
    if basis == "farmer":
        notes.append("uses your costs for every category you can fill in")
    elif basis == "mixed":
        notes.append("uses your costs where you filled them in, and reference costs for the rest")
    else:
        notes.append("uses reference costs; this crop has no costs filled in on this field")
    if unofficial:
        notes.append("no official price, so the profit is not calculated")
    notes.append(f"subsidy from the rules: {round(subsidy)} €/ha")
    return {
        "yield_kg_ha": yield_kg,
        "price_eur_kg": price,
        "price_unofficial": unofficial,
        "revenue_eur_ha": None if revenue is None else round(revenue),
        "fertiliser_eur_ha": round(costs.get("fertilizer_eur_ha") or 0),
        "water_cost_eur_ha": None if not water_known else round(costs.get("irrigation_eur_ha") or 0),
        "costs_eur_ha": round(total) if water_known else None,
        "subsidy_eur_ha": round(subsidy),
        "margin_eur_ha": margin,
        "source": basis,
    }, notes


# ----------------------------------------------------------------------- score one crop --
def assess(name, crop, profile, ctx, water_row, farmer, previous):
    """All sub-scores (0..1) of one crop, plus the reasons behind them as short comments."""
    v = {k: val for k, (val, _) in ctx.items()}
    comments, warnings = [], []
    profile = profile or {}

    # --- growing conditions -> relative yield
    temp = mean([range_score(t, crop.get("temp_opt_min"), crop.get("temp_opt_max"), crop.get("temp_min"),
                             crop.get("temp_max")) for t in v["months"]]) if v["months"] else None
    ph = range_score(v["ph"], crop.get("pc_opt_min"), crop.get("pc_opt_max"), crop.get("pH_min"), crop.get("pH_max"))
    rain = range_score(v["rain_annual"], crop.get("annual_rain_opt_min"), crop.get("annual_rain_opt_max"))
    drainage = None if v["drainage"] is None else (1.0 if profile.get("waterlogging_tolerant") else v["drainage"])
    soil = None
    if v["stony"] is not None or v["clay"] is not None:            # stony or heavy clay soil hurts root crops
        soil = 0.5 if profile.get("root_crop") and (v["stony"] or (v["clay"] or 0) > 40) else 1.0

    salinity = None                                                 # Maas-Hoffman: 100 - b (ECe - a)
    if v["ece"] is not None and crop.get("ECe_full_yield") is not None:
        salinity = clip((100 - crop["ECe_slope"] * max(0.0, v["ece"] - crop["ECe_full_yield"])) / 100)

    climate = mean([temp, ph, rain, drainage, soil], [0.35, 0.25, 0.1, 0.15, 0.15])
    rel_yield = (salinity if salinity is not None else 1.0) * (0.5 + 0.5 * climate if climate is not None else 1.0)

    if temp is not None:
        comments.append(f"temperature {'fits the optimal range' if temp > 0.95 else f'is {pct(temp):.0f}% of optimal'}"
                        f" ({crop['temp_opt_min']}-{crop['temp_opt_max']} °C)")
    if ph is not None and ph < 1:
        comments.append(f"soil pH {v['ph']} is outside the optimal {crop['pc_opt_min']}-{crop['pc_opt_max']}")
    if salinity is not None:
        comments.append(f"salinity ECe {v['ece']} dS/m -> about {pct(salinity):.0f}% of full yield"
                        + (" (estimated from your answer)" if ctx["ece"][1] == "farmer" else ""))
    if drainage is not None and drainage < 0.7:
        warnings.append("slow drainage: risk of waterlogging")

    # --- water
    w = water_row or {}
    irrigation_share = (w["net_mm"] / w["etc_mm"]) if w.get("net_mm") is not None and w.get("etc_mm") else None
    if w.get("net_mm") is not None:
        comments.append("rain covers the crop's water need" if w["net_mm"] < 10 else
                        f"needs about {w['gross_m3_ha']} m3/ha of irrigation ({100 * irrigation_share:.0f}% of its water)")

    # --- rotation (with last season's crop)
    last_family = (farmer.get("_profiles", {}).get(previous) or {}).get("family")
    if previous is None:
        rotation = None
    elif name == previous:
        rotation = 0.0
        warnings.append("same crop as last season: higher pest / disease and soil-fatigue risk")
    elif last_family and profile.get("family") == last_family:
        rotation = 0.4
        comments.append(f"same crop family as last season's {previous}")
    else:
        rotation = 1.0
        comments.append(f"good rotation after {previous}")
    if profile.get("family") == "legume":
        comments.append("legume: fixes its own nitrogen and leaves some for the next crop")

    # --- risk (0 = safe .. 1 = risky)
    margins = []
    if v["coldest"] is not None and crop.get("temp_min") is not None:
        margins.append(clip(1 - (v["coldest"] - crop["temp_min"]) / SEASON_TEMP_MARGIN_C))
    if v["warmest"] is not None and crop.get("temp_max") is not None:
        margins.append(clip(1 - (crop["temp_max"] - v["warmest"]) / SEASON_TEMP_MARGIN_C))
    temp_risk = max(margins) if margins else None
    if temp_risk and temp_risk > 0.5:
        warnings.append("monthly temperatures come close to the crop's absolute limit")
    frost_risk = None if v["frost"] is None else v["frost"] * (1.0 if (crop.get("temp_min") or 0) >= 8 else 0.3)
    water_risk = None
    if v["water_shortage"] is not None and irrigation_share is not None:
        water_risk = clip((v["water_shortage"] - 1) / 4) * irrigation_share
        if water_risk > 0.3:
            warnings.append("depends on irrigation, and you reported water shortages")
    salt_risk = None if salinity is None else 1 - salinity
    if v["salinity_answer"] is not None and crop.get("ECe_full_yield") is not None:
        # farmer reports salty patches: riskier for salt-sensitive crops (low ECe at full yield)
        answer_risk = clip(v["salinity_answer"] / 10) * clip(1 - crop["ECe_full_yield"] / 10)
        salt_risk = answer_risk if salt_risk is None else max(salt_risk, answer_risk)
        if answer_risk > 0.25:
            warnings.append(f"you report salinity '{farmer['field'].get('salinity')}', and this crop is salt-sensitive"
                            f" (full yield only up to ECe {crop['ECe_full_yield']} dS/m)")
    risk = mean([temp_risk, frost_risk, water_risk, salt_risk])

    # --- environment
    n = profile.get("n_kg_ha")
    environment = {
        "water": None if irrigation_share is None else 1 - irrigation_share,
        "nitrogen": None if n is None else clip(1 - n / 250),
        "rotation": rotation,
    }

    # --- practicality (work and machinery)
    work = None if profile.get("work") is None else 1 - (profile["work"] - 1) / 2
    machinery = None
    if profile.get("special_machinery") is not None:
        machinery = 0.4 if profile["special_machinery"] else 1.0
        if profile["special_machinery"]:
            comments.append("needs a special harvester (own or contractor)")

    return {"rel_yield": rel_yield, "climate": climate, "salinity": salinity, "risk": risk,
            "environment": environment, "work": work, "machinery": machinery,
            "comments": comments, "warnings": warnings}


# --------------------------------------------------------------------- the four cards --
NOTICE_TEXT = {
    "only_one": "Only one crop can grow here this season, so this card has no separate choice.",
    "no_paying": "Every crop that can grow here loses money, so there is no environmental choice that pays.",
    "all_lose": "Every crop that can grow here loses money. This is the smallest loss.",
    "only_paying": "The only crop here that does not lose money.",
    "close_second": "Close to the financial choice, and better once the other goals are weighed.",
    "not_in_list": "The previous crop is not in the recommendation list.",
    "no_history": "No crop history.",
}


def choose_cards(candidates, rows):
    """Financial is the highest margin. Environmental is the best land score among crops that do not
    lose money. Mixed is the weighted score, or the runner-up when that score ties the financial
    winner and another crop is close. One survivor does not fill the other two cards."""
    def margin(name):
        return (rows[name]["economics"] or {}).get("margin_eur_ha")

    def score(name, key):
        value = rows[name][key]
        return value if value is not None else -1

    if not candidates:
        return {"economic": None, "environmental": None, "mix": None,
                "economic_notice": None, "environmental_notice": "only_one", "mix_notice": "only_one"}

    known = [margin(name) for name in candidates if margin(name) is not None]
    economic = max(
        candidates,
        key=lambda name: (margin(name) is not None, margin(name) if margin(name) is not None else score(name, "economic")),
    )
    economic_notice = "all_lose" if known and max(known) < 0 else None
    if len(candidates) == 1:
        return {"economic": economic, "environmental": None, "mix": None,
                "economic_notice": economic_notice, "environmental_notice": "only_one", "mix_notice": "only_one"}

    paying = [name for name in candidates if margin(name) is not None and margin(name) >= 0]
    if paying:
        environmental = max(paying, key=lambda name: score(name, "environmental"))
        environmental_notice = "only_paying" if len(paying) == 1 else None
    else:
        environmental, environmental_notice = None, "no_paying"

    mix = max(candidates, key=lambda name: score(name, "overall"))
    mix_notice = None
    if mix == economic:
        second = max((name for name in candidates if name != mix), key=lambda name: score(name, "overall"))
        winner = rows[mix]["overall"] or 0
        runner = rows[second]["overall"] or 0
        if winner - runner <= CLOSE_GAP:
            mix, mix_notice = second, "close_second"
    return {"economic": economic, "environmental": environmental, "mix": mix,
            "economic_notice": economic_notice, "environmental_notice": environmental_notice,
            "mix_notice": mix_notice}


# --------------------------------------------------------------------- the whole model --
def build_recommendations(pruned_crops, all_crops, field_info, farmer, water, water_price, salinity_result,
                          removed, field, profiles_path=PROFILES_PATH, reference=None, removed_codes=None):
    """Score the pruned crops (+ the current crop) and return the recommendations as a dict."""
    if reference is None:
        raise RuntimeError("The crop prices and subsidies were not loaded.")
    profiles = {k: v for k, v in json.loads(Path(profiles_path).read_text(encoding="utf-8")).items()
                if not k.startswith("_")}
    farmer = {**farmer, "_profiles": profiles}
    ctx = field_context(field_info, farmer, salinity_result)
    v = {k: val for k, (val, _) in ctx.items()}
    removed_codes = removed_codes or {}
    seasons = farmer.get("seasons") or []

    history = sorted(seasons, key=lambda s: (s.get("season_year") or 0, s.get("sown_on") or ""))
    last_db = history[-1]["crop_id"] if history else None
    current = model_id(last_db) if last_db else None
    current_known = current in all_crops

    # weights of the three parts, shifted by the farmer's priorities
    weights = {"economic": 1.0, "environmental": 1.0, "practical": 0.5}
    for p in v["priorities"] or []:
        if p in PRIORITY_TO_PART:
            weights[PRIORITY_TO_PART[p]] += 0.5
    env_w = {"water": 1.0 + (0.5 * (v["water_shortage"] - 1) / 4 if v["water_shortage"] else 0)
             + (0.5 if "saveWater" in (v["priorities"] or []) else 0),
             "nitrogen": 1.0, "rotation": 0.8}
    risk_weight = 0.4 - 0.1 * ((v["risk_attitude"] or 3) - 1)          # careful farmers weigh risk more
    risk_weight = clip(risk_weight, 0.0, 0.4)
    if v["machinery"] in ("none", "rent", "contractor"):
        weights["practical"] += 0.25

    # assess every candidate (pruned crops + the current crop, under its model name)
    previous = current if current_known else None
    names = list(pruned_crops) + ([current] if current_known and current not in pruned_crops else [])
    rows = {}
    for name in names:
        a = assess(name, all_crops[name], profiles.get(name), ctx, water.get(name), farmer, previous)
        a["environmental"] = mean(list(a["environment"].values()), [env_w[k] for k in a["environment"]])
        a["practical"] = mean([a["work"], a["machinery"]])
        rows[name] = a

    catalogue = {crop["id"]: crop for crop in _crop_rows(reference)}
    factors = {db_id(name): rows[name]["rel_yield"] if rows[name]["rel_yield"] is not None else 1.0 for name in names}
    breakdown = margin_breakdown(reference, seasons, factors, young_farmer=False)
    for name, row in rows.items():
        econ, notes = field_economics(
            breakdown.get(db_id(name)), water.get(name), seasons, db_id(name), catalogue.get(db_id(name)), row["rel_yield"],
        )
        row["comments"] += notes
        row["economics"] = econ

    # economic score: margin on a fixed € scale, lowered by risk.
    # The cycle caution lowers the mixed score only. It does not change the margin.
    max_days = farmer.get("max_days")
    for name, row in rows.items():
        money = (row["economics"] or {}).get("margin_eur_ha")
        lo, hi = MARGIN_SCALE_EUR_HA
        base = clip((money - lo) / (hi - lo)) if money is not None else row["rel_yield"]
        row["economic"] = None if base is None else base * (1 - risk_weight * (row["risk"] or 0))
        row["overall"] = mean([row["economic"], row["environmental"], row["practical"]],
                              [weights["economic"], weights["environmental"], weights["practical"]])
        caution = cycle_caution(all_crops.get(name), max_days)
        row["cycle"] = caution
        if caution and row["overall"] is not None:
            row["overall"] *= cycle_factor(caution)
            row["warnings"].append(
                f"shortest cycle {caution['shortest_days']} days is past the {caution['max_days']} days allowed"
            )

    # confidence: share of the field inputs that were measured or answered (estimates count half)
    used = ["salinity_model", "ph", "months", "rain_annual", "drainage", "frost", "water_shortage"]
    confidence = mean([1.0 if ctx[k][1] in ("measured", "farmer") else 0.5 if ctx[k][1] == "estimated" else 0.0
                       for k in used])
    if ctx["ph"][1] == "measured" and not v["soil_test"]:
        confidence -= 0.05                                               # pH from a map, no soil test

    candidates = [name for name in pruned_crops if name in rows]
    choice = choose_cards(candidates, rows)

    def option(kind, name, title, why, notice=None):
        if name is None:
            text = NOTICE_TEXT.get(notice, "no crop passed the pruning")
            return {"type": kind, "title": title, "crop": None, "why": why, "notice": notice, "comment": text}
        scored = rows[name]
        same = [key for key, chosen in choice.items() if chosen == name and key != kind and not key.endswith("_notice")]
        out = {
            "type": kind, "title": title, "crop": name, "why": why,
            "scores_pct": {"overall": pct(scored["overall"]), "economic": pct(scored["economic"]),
                           "environmental": pct(scored["environmental"]), "practical": pct(scored["practical"]),
                           "expected_yield_of_potential": pct(scored["rel_yield"]), "risk": pct(scored["risk"])},
            "economics_eur_ha": scored["economics"],
            "water": {key: (water.get(name) or {}).get(key) for key in ("etc_mm", "eff_rain_mm", "net_mm", "gross_m3_ha",
                                                                         "cost_eur_ha")},
            "nitrogen_kg_ha": (profiles.get(name) or {}).get("n_kg_ha"),
            "comments": scored["comments"], "warnings": list(scored["warnings"]),
        }
        if scored.get("cycle"):
            out["cycle"] = scored["cycle"]
        if notice:
            out["notice"] = notice
            out["comment"] = NOTICE_TEXT.get(notice, "")
        if same:
            out["also_best_for"] = same
        codes = removed_codes.get(name) or []
        if name in removed:
            out["removed_codes"] = codes
            out["warnings"] = [f"would be removed by pruning: {'; '.join(removed[name])}"] + out["warnings"]
        return out

    options = [
        option("economic", choice["economic"], "Most economically beneficial",
               "highest expected margin per hectare, including the subsidies this field can claim",
               choice["economic_notice"]),
        option("environmental", choice["environmental"], "Most environmentally beneficial",
               "least irrigation and nitrogen, and the best rotation, among crops that do not lose money",
               choice["environmental_notice"]),
        option("mix", choice["mix"], "Best mix of both",
               "best weighted balance of economics, environment and practicality, with a long cycle marked down",
               choice["mix_notice"]),
    ]
    if current_known and current in rows:
        options.append(option("current", current, "Continue the current crop",
                              f"what you grew last season ({history[-1].get('season_year')})"))
    else:
        notice = "no_history" if last_db is None else "not_in_list"
        options.append({"type": "current", "title": "Continue the current crop", "crop": last_db,
                        "notice": notice, "comment": NOTICE_TEXT[notice]})

    return {
        "field": {"centre": [field_info.get("centre_lat"), field_info.get("centre_lon")], "run_date": field["end"],
                  "coming_season": field["season"], "climate_window": field_info.get("climate_window"),
                  "climate_years": field_info.get("climate_years")},
        "confidence_pct": pct(clip(confidence or 0)),
        "inputs": {k: {"value": val, "source": src or "missing"} for k, (val, src) in ctx.items()},
        "weights": {"parts": weights, "environment": env_w, "risk_weight": round(risk_weight, 2),
                    "water_price_eur_m3": round(water_price, 3)},
        "options": options,
        "ranking": [{"crop": n, "overall_pct": pct(rows[n]["overall"]), "economic_pct": pct(rows[n]["economic"]),
                     "environmental_pct": pct(rows[n]["environmental"]),
                     "margin_eur_ha": (rows[n]["economics"] or {}).get("margin_eur_ha")}
                    for n in sorted(candidates, key=lambda n: rows[n]["overall"] or 0, reverse=True)],
        "removed_by_pruning": removed,
        "notes": ["Yield and price are the reference figures. Your own cost is used for each category you filled in.",
                  "The subsidy is what the rules pay for this crop after the previous one, not the subsidy written on an old season.",
                  "Irrigation uses your figure when you gave one, otherwise the water calculated for this season.",
                  "A crop longer than your maximum cycle is marked down on the mixed score. It is not removed.",
                  "Scores compare the crops with each other; they are not absolute grades."],
    }