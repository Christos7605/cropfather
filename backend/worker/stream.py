"""Stream a worker subprocess and record the step it is on.

Scripts print `@step <id>` or `@step <id>|<detail>`. Those lines are stored on
prediction_runs.progress and printed here. Every other line is passed through,
so a traceback shows up while the job is still running.
"""

import os
import re
import subprocess
import sys
import threading

ERROR_CHARS = 2000

# Shown in the terminal. The page translates the same ids.
LABELS = {
    "ndvi.prepare": "Preparing the vegetation check",
    "ndvi.catalog": "Opening the satellite catalogue",
    "ndvi.search": "Searching for a clear satellite date",
    "ndvi.scene": "Checking a satellite image",
    "ndvi.measure": "Measuring vegetation",
    "predict.prepare": "Preparing the prediction",
    "predict.saved": "Using field data already collected",
    "predict.elevation": "Collecting elevation",
    "predict.soil": "Collecting soil data",
    "predict.soil_ph": "Collecting soil pH",
    "predict.rain": "Collecting rain data",
    "predict.rain_annual": "Collecting annual rain",
    "predict.temperature": "Collecting temperature",
    "predict.evapotranspiration": "Collecting evapotranspiration",
    "predict.months": "Collecting monthly temperatures",
    "predict.coast": "Measuring distance to the sea",
    "predict.earth": "Reading Earth Engine soil, terrain and climate",
    "predict.salinity": "Estimating salinity",
    "predict.water": "Calculating water use",
    "predict.pruning": "Removing crops that cannot grow here",
    "predict.economics": "Pricing each crop from your costs and the subsidy rules",
    "predict.scoring": "Choosing the four recommendations",
    "salinity.elevation": "Collecting elevation for salinity",
    "salinity.soil": "Collecting soil data for salinity",
    "salinity.rain": "Collecting rain data for salinity",
    "salinity.temperature": "Collecting temperature for salinity",
    "salinity.evapotranspiration": "Collecting evapotranspiration for salinity",
    "salinity.salt_indexes": "Collecting satellite salinity indexes",
}

# One row is enough: the date changes many times while the same check runs.
HOLD_IDS = {"ndvi.scene"}

_RESET = "\033[0m"
_PAINT = {
    "step": "\033[1;36m",
    "section": "\033[1;34m",
    "script": "\033[36m",
    "detail": "\033[2m",
    "warn": "\033[33m",
    "error": "\033[31m",
    "ok": "\033[1;32m",
    "bad": "\033[1;31m",
}
_PREFIX = {
    "step": "▸ ",
    "section": "  ",
    "script": "  ",
    "detail": "    ",
    "warn": "  ! ",
    "error": "  ",
    "ok": "▸ ",
    "bad": "▸ ",
}


def _color_on():
    if os.environ.get("NO_COLOR"):
        return False
    if not sys.stdout.isatty():
        return False
    if os.name == "nt":
        try:
            import ctypes
            handle = ctypes.windll.kernel32.GetStdHandle(-11)
            mode = ctypes.c_uint()
            if not ctypes.windll.kernel32.GetConsoleMode(handle, ctypes.byref(mode)):
                return False
            ctypes.windll.kernel32.SetConsoleMode(handle, mode.value | 0x0004)
        except (AttributeError, OSError):
            return False
    return True


_COLOR = _color_on()


def show(kind, text):
    """One log line. Steps, sections and details share the same indent and colour."""
    body = str(text).strip()
    if not body:
        return
    prefix = _PREFIX.get(kind, "  ")
    paint = _PAINT.get(kind, "")
    if _COLOR and paint:
        print(f"{paint}{prefix}{body}{_RESET}", flush=True)
    else:
        print(f"{prefix}{body}", flush=True)


def show_raw(text):
    """Turn the scripts' own banners into the same log style."""
    line = str(text).strip()
    if not line or set(line) <= set("=-"):
        return
    titled = re.fullmatch(r"[-=]{3,}\s*(.+?)\s*[-=]{3,}", line)
    if titled and titled.group(1).strip("-="):
        show("section", titled.group(1).strip())
        return
    script = re.match(r">>\s*([^:\s]+)\s*:", line)
    if script:
        show("script", script.group(1))
        return
    if line.startswith("!!"):
        show("warn", line[2:].strip() or line)
        return
    if line.startswith("Traceback") or line.startswith('File "') or re.match(r"^\w*(Error|Exception)\b", line):
        show("error", line)
        return
    show("detail", line)


def outcome(ok, text):
    show("ok" if ok else "bad", text)


class Completed:
    def __init__(self, returncode, output):
        self.returncode = returncode
        self.stdout = output
        self.stderr = ""


class StepLog:
    """done + current, written as prediction_runs.progress."""

    def __init__(self, rest, run_id):
        self.rest = rest
        self.run_id = run_id
        self.done = []
        self.current = None
        self._warned = False

    def push(self, raw):
        step_id, _, detail = str(raw).strip().partition("|")
        step_id = step_id.strip()
        detail = detail.strip() or None
        if not step_id:
            return
        if self.current and self.current["id"] == step_id and self.current.get("detail") == detail:
            return
        if self.current and not (step_id in HOLD_IDS and self.current["id"] == step_id):
            self.done.append(self.current)
        if len(self.done) > 60:
            self.done = self.done[-60:]
        self.current = {"id": step_id, "detail": detail}
        self._print(step_id, detail)
        self._save()

    def _print(self, step_id, detail):
        label = LABELS.get(step_id, step_id)
        if detail == "saved":
            label += " — already saved"
        elif detail and detail.endswith(" saved"):
            label += f" — {detail[:-6]} (already saved)"
        elif detail:
            label += " — " + detail
        show("step", label)

    def _save(self):
        try:
            self.rest.request(
                "PATCH",
                "prediction_runs",
                {"id": "eq." + self.run_id},
                {"progress": {"done": self.done, "current": self.current}},
            )
        except Exception as err:
            if not self._warned:
                self._warned = True
                show("warn", f"progress not stored ({err}). The terminal log continues.")
        else:
            self._warned = False


def run_logged(cmd, cwd, timeout, on_step):
    """Run cmd, print its output as it arrives, and return Completed or None on timeout."""
    env = {**os.environ, "PYTHONUNBUFFERED": "1", "PYTHONIOENCODING": "utf-8"}
    proc = subprocess.Popen(
        cmd,
        cwd=str(cwd),
        stdout=subprocess.PIPE,
        stderr=subprocess.STDOUT,
        stdin=subprocess.DEVNULL,
        text=True,
        encoding="utf-8",
        errors="replace",
        env=env,
        bufsize=1,
    )
    lines = []

    def reader():
        try:
            for line in proc.stdout:
                lines.append(line)
                if len(lines) > 800:
                    del lines[:400]
                text = line.rstrip("\r\n")
                if text.startswith("@step "):
                    on_step(text[6:])
                else:
                    show_raw(text)
        except Exception as err:
            show("warn", f"log read failed: {err}")

    thread = threading.Thread(target=reader, name="worker-log", daemon=True)
    thread.start()
    try:
        proc.wait(timeout=timeout)
    except subprocess.TimeoutExpired:
        proc.kill()
        proc.wait()
        thread.join(timeout=5)
        return None
    thread.join(timeout=5)
    return Completed(proc.returncode, "".join(lines))
