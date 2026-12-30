"""Check integration using a deterministic clock without Home Assistant."""
from pathlib import Path
import runpy
import unittest

Meter = runpy.run_path(str(Path(__file__).parent / "custom_components/energy_analyzer/meter.py"))["Meter"]


class MeterTests(unittest.TestCase):
    def test_edges_and_ticks(self):
        meter = Meter({"watts": 1000}, 0)
        meter.update(60, "on")
        self.assertEqual(meter.power, 1000)
        meter.advance(90)
        meter.update(1860, "off")
        self.assertEqual(meter.power, 0)
        meter.advance(3660)
        self.assertAlmostEqual(meter.kwh, 0.5)

    def test_unavailable_and_restore(self):
        meter = Meter({"watts": 500}, 10, 12.5)
        meter.update(10, "True")
        meter.update(3610, "unavailable")
        self.assertIsNone(meter.power)
        meter.update(7210, None)
        meter.update(10810, "false")
        self.assertEqual(meter.power, 0)
        self.assertEqual(meter.kwh, 13)

    def test_change_rating_while_on(self):
        meter = Meter({"watts": 100}, 0)
        meter.update(0, "1")
        meter.update(3600, "1", {"watts": 200})
        meter.update(7200, "0")
        self.assertAlmostEqual(meter.kwh, 0.3)
