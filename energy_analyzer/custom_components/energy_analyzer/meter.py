"""Integrate the previous known power over elapsed monotonic time."""

class Meter:
    def __init__(self, spec, now, kwh=0.0):
        self.spec = spec
        self.last = now
        self.kwh = kwh
        self.power = None

    def advance(self, now):
        if self.power:
            self.kwh += self.power * max(0, now - self.last) / 3_600_000
        self.last = max(self.last, now)

    def update(self, now, state, spec=None):
        self.advance(now)
        if spec is not None:
            self.spec = spec
        match str(state).lower():
            case "on" | "true" | "1":
                self.power = self.spec["watts"]
            case "off" | "false" | "0":
                self.power = 0
            case _:
                self.power = None
