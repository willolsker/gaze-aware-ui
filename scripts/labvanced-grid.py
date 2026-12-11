"""Emit visible grid trials from the published paired webcam/EyeLink exports."""
import csv
import io
import json
import math
import sys
import zipfile
from collections import defaultdict
from pathlib import Path


def trial_key(row):
    return row["Block_Nr"], row["Task_Name"], row["Trial_Nr"], row["Trial_Id"]


def number(row, key):
    value = float(row[key] or "nan")
    return value if math.isfinite(value) else None


root = Path(sys.argv[1])
files = sorted((root / "Downsampled_Concat_Data").glob("*.csv"))
if not files:
    sys.exit("The Labvanced Downsampled_Concat_Data directory contains no paired CSV exports.")

with zipfile.ZipFile(root / "Labvanced_All_Session/Labvanced_All_Session.zip") as archive:
    for path in files:
        with path.open(newline="") as source:
            rows = [r for r in csv.DictReader(source) if r["Task_Name"] == "large_grid"]
        sessions = {r["Rec_Session_Id"] for r in rows}
        if len(sessions) != 1:
            raise ValueError(f"Expected one grid session in {path.name}")
        session = sessions.pop()
        prefix = f"Session_{session}/"
        with io.TextIOWrapper(archive.open(prefix + "sessions.csv"), encoding="utf-16-le") as source:
            meta = next(csv.DictReader(source))
        with io.TextIOWrapper(archive.open(prefix + "trials.csv"), encoding="utf-16-le") as source:
            trials = {trial_key(r): r for r in csv.DictReader(source) if r["Task_Name"] == "large_grid"}
        visits = defaultdict(dict)
        for row in rows:
            key = trial_key(row)
            trial = trials[key]
            age = float(row["timestamp"]) - float(trial["StartFrame"])
            if not 0 <= age < float(trial["target_visibility_afterTime"]):
                continue
            ex, ey = number(row, "X_el"), number(row, "Y_el")
            reference = None if ex is None or ey is None else math.hypot(
                ex - float(trial["targetX"]), ey - float(trial["targetY"]))
            visits[key][age] = [age, number(row, "X_lb"), number(row, "Y_lb"), number(row, "c"), reference]
        for samples in visits.values():
            print(json.dumps({"session": session, "width": int(meta["Window_Width_In_Pixels"]),
                              "height": int(meta["Window_Height_In_Pixels"]),
                              "rows": [samples[t] for t in sorted(samples)]}, allow_nan=False))
