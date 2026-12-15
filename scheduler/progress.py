"""
progress.py — live progress for the web app's progress bar.

The backend sets ABASYN_PROGRESS=1 when it wants progress; then every report goes
to stderr as one line  "@@PROGRESS <0-99> <stage text>"  which the backend strips
from the log and shows on the page. Without the variable nothing is printed, so
running a script by hand (or inside the exam engine) is unchanged.

  report(pct, stage)              a fixed point
  Ticker(a, b, stage, seconds)    a long step whose length is not known in advance
                                  (e.g. the CP-SAT solve): moves smoothly from a towards
                                  b — fast at first, slower later — and never passes b
"""
import math
import os
import sys
import threading
import time

ENABLED = os.environ.get("ABASYN_PROGRESS") == "1"
_max = 0
_lock = threading.Lock()


def report(pct, stage=""):
    global _max
    if not ENABLED:
        return
    with _lock:
        p = max(0, min(99, int(pct)))
        if p < _max:            # the bar never moves backwards
            p = _max
        _max = p
        try:
            print(f"@@PROGRESS {p} {str(stage).strip()}", file=sys.stderr, flush=True)
        except Exception:
            pass


class Ticker:
    def __init__(self, a, b, stage, seconds):
        self.a, self.b, self.stage = float(a), float(b), stage
        self.seconds = max(5.0, float(seconds or 60))
        self._stop = threading.Event()
        self._t = None

    def start(self):
        report(self.a, self.stage)
        if ENABLED:
            self._t = threading.Thread(target=self._run, daemon=True)
            self._t.start()
        return self

    def _run(self):
        t0 = time.time()
        while not self._stop.wait(2.0):
            f = (time.time() - t0) / self.seconds
            report(self.a + (self.b - self.a) * (1 - math.exp(-2.2 * f)), self.stage)

    def stop(self, stage=None):
        self._stop.set()
        report(self.b, stage or self.stage)
