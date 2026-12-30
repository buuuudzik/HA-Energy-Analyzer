"""Energy Analyzer dashboard cards with per-user read permissions."""

import asyncio

import aiohttp
import voluptuous as vol

from homeassistant.auth.permissions.const import POLICY_READ
from homeassistant.components import websocket_api
from homeassistant.const import EVENT_HOMEASSISTANT_STOP
from homeassistant.helpers import config_validation as cv

DOMAIN = "energy_analyzer"
VERSION = "0.5.0"
CONFIG_SCHEMA = cv.empty_config_schema(DOMAIN)
VIEWS = ["today", "24h", "week", "month", "billing", "year"]


def readable(user, entities):
    """A derived value is visible only if every source entity is readable."""
    return user.is_admin or all(
        user.permissions.check_entity(entity, POLICY_READ) for entity in entities
    )


def card_view(result, user):
    if result["widgetsAdminOnly"] and not user.is_admin:
        return {"version": VERSION, "accessDenied": True, "targets": []}
    return {
        "version": VERSION,
        "connected": result["connected"],
        "currency": result["currency"],
        "targets": [
            {key: value for key, value in target.items() if key != "entities"}
            for target in result["targets"]
            if readable(user, target["entities"])
        ],
    }


def analysis_view(result, user):
    if (result["widgetsAdminOnly"] and not user.is_admin) or not readable(
        user, result["entities"]
    ):
        return {"version": VERSION, "accessDenied": True}
    return {
        key: value
        for key, value in result.items()
        if key not in ("entities", "widgetsAdminOnly")
    }


async def async_setup(hass, config):
    """Register read-only commands that run as the authenticated user."""
    session = aiohttp.ClientSession(
        connector=aiohttp.UnixConnector(
            path=hass.config.path(".energy_analyzer", "cards.sock")
        ),
        timeout=aiohttp.ClientTimeout(total=25),
    )

    async def request(method, path, payload=None):
        async with session.request(method, "http://localhost" + path, json=payload) as response:
            response.raise_for_status()
            return await response.json()

    hass.data[DOMAIN] = request
    errors = (aiohttp.ClientError, OSError, asyncio.TimeoutError, ValueError, KeyError, TypeError)

    @websocket_api.websocket_command({"type": "energy_analyzer/status"})
    @websocket_api.async_response
    async def status(_hass, connection, msg):
        try:
            result = await request("GET", "/view")
            connection.send_result(msg["id"], card_view(result, connection.user))
        except errors:
            connection.send_error(msg["id"], "energy_analyzer_unavailable", "Energy Analyzer is unavailable.")

    @websocket_api.websocket_command(
        {
            vol.Required("type"): "energy_analyzer/analysis",
            vol.Required("target"): vol.All(str, vol.Length(min=1, max=40)),
            vol.Optional("view", default="billing"): vol.In(VIEWS),
            vol.Optional("offset", default=0): vol.All(int, vol.Range(min=-600, max=600)),
        }
    )
    @websocket_api.async_response
    async def analysis(_hass, connection, msg):
        try:
            result = await request(
                "POST",
                "/analysis",
                {"target": msg["target"], "view": msg["view"], "offset": msg["offset"]},
            )
            connection.send_result(msg["id"], analysis_view(result, connection.user))
        except errors:
            connection.send_error(msg["id"], "energy_analyzer_unavailable", "Energy Analyzer is unavailable.")

    async def close(_event):
        await session.close()

    hass.bus.async_listen_once(EVENT_HOMEASSISTANT_STOP, close)
    websocket_api.async_register_command(hass, status)
    websocket_api.async_register_command(hass, analysis)
    return True


async def async_setup_entry(hass, entry):
    await hass.config_entries.async_forward_entry_setups(entry, ["sensor"])
    return True


async def async_unload_entry(hass, entry):
    return await hass.config_entries.async_unload_platforms(entry, ["sensor"])
