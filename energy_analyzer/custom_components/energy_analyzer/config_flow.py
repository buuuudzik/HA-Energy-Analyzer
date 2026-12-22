"""Single local instance, configured by the Energy Analyzer app."""

import voluptuous as vol
from homeassistant import config_entries
from . import DOMAIN


class EnergyAnalyzerFlow(config_entries.ConfigFlow, domain=DOMAIN):
    VERSION = 1

    async def async_step_user(self, user_input=None):
        await self.async_set_unique_id(DOMAIN)
        self._abort_if_unique_id_configured()
        if user_input is None:
            return self.async_show_form(step_id="user", data_schema=vol.Schema({}))
        return self.async_create_entry(title="Energy Analyzer", data={})
