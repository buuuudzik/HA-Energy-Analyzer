"""Exercise the permission boundary without a running Home Assistant."""
import ast
from pathlib import Path
from types import SimpleNamespace
import unittest

source = Path(__file__).parent / "custom_components/energy_analyzer/__init__.py"
module = ast.parse(source.read_text())
module.body = [
    node for node in module.body
    if (isinstance(node, ast.FunctionDef) and node.name in ("readable", "card_view", "analysis_view"))
    or (isinstance(node, ast.Assign) and any(getattr(t, "id", "") == "VERSION" for t in node.targets))
]
POLICY_READ = "read"
exec(compile(module, str(source), "exec"), globals())


def user(admin=False, hidden=()):
    return SimpleNamespace(is_admin=admin, permissions=SimpleNamespace(
        check_entity=lambda entity, policy: policy == "read" and entity not in hidden))


class Permissions(unittest.TestCase):
    def view(self, admin_only=False):
        row = dict(id="house", name="House", kwh=10, entities=["sensor.house"])
        return dict(connected=True, currency="PLN", widgetsAdminOnly=admin_only, targets=[
            row, dict(row, id="sum", entities=["sensor.house", "sensor.private"])])

    def test_overview_hides_targets_with_unreadable_sources(self):
        result = card_view(self.view(), user(hidden={"sensor.private"}))
        self.assertEqual(result["targets"], [dict(id="house", name="House", kwh=10)])
        self.assertEqual(result["currency"], "PLN")
        self.assertEqual(len(card_view(self.view(), user(admin=True))["targets"]), 2)

    def test_admin_only_cards(self):
        self.assertTrue(card_view(self.view(True), user())["accessDenied"])
        self.assertEqual(card_view(self.view(True), user())["targets"], [])
        self.assertEqual(len(card_view(self.view(True), user(admin=True))["targets"]), 2)

    def test_analysis_requires_every_source(self):
        result = dict(target=dict(id="sum"), totals=dict(kwh=1), entities=["sensor.a", "sensor.b"],
                      widgetsAdminOnly=False)
        self.assertTrue(analysis_view(result, user(hidden={"sensor.b"}))["accessDenied"])
        allowed = analysis_view(result, user())
        self.assertNotIn("entities", allowed)
        self.assertNotIn("widgetsAdminOnly", allowed)
        self.assertEqual(allowed["totals"], dict(kwh=1))
        result["widgetsAdminOnly"] = True
        self.assertTrue(analysis_view(result, user())["accessDenied"])
        self.assertIn("totals", analysis_view(result, user(admin=True)))


if __name__ == "__main__":
    unittest.main()
