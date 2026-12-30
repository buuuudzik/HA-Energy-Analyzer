"""One device per fixed load. The app supplies definitions, Core owns readings."""

import asyncio
from datetime import timedelta
from time import monotonic

import aiohttp
from homeassistant.components.sensor import SensorDeviceClass, SensorEntity, SensorStateClass
from homeassistant.const import EVENT_HOMEASSISTANT_STOP, UnitOfEnergy, UnitOfPower
from homeassistant.core import callback
from homeassistant.helpers import device_registry as dr, entity_registry as er
from homeassistant.helpers.event import async_track_state_change_event, async_track_time_interval
from homeassistant.helpers.storage import Store

from . import DOMAIN
from .meter import Meter


class Reading(SensorEntity):
    _attr_should_poll = False
    _attr_has_entity_name = True
    active = False

    def __init__(self, meter, kind):
        self.meter = meter
        self.energy = kind == "energy"
        key = meter.spec["key"]
        self._attr_unique_id = f"virtual_{key}_{kind}"
        self.entity_id = f"sensor.energy_analyzer_{key}_{kind}"
        self._attr_device_info = dr.DeviceInfo(
            identifiers={(DOMAIN, f"virtual_{key}")}, name=meter.spec["name"],
            manufacturer="Energy Analyzer", model="Virtual meter",
        )
        if self.energy:
            self._attr_device_class = SensorDeviceClass.ENERGY
            self._attr_native_unit_of_measurement = UnitOfEnergy.KILO_WATT_HOUR
            self._attr_state_class = SensorStateClass.TOTAL_INCREASING
            self._attr_suggested_display_precision = 4
        else:
            self._attr_device_class = SensorDeviceClass.POWER
            self._attr_native_unit_of_measurement = UnitOfPower.WATT
            self._attr_state_class = SensorStateClass.MEASUREMENT

    @property
    def available(self):
        return self.energy or self.meter.power is not None

    @property
    def native_value(self):
        return round(self.meter.kwh, 9) if self.energy else self.meter.power

    async def async_added_to_hass(self):
        self.active = True

    async def async_will_remove_from_hass(self):
        self.active = False


async def async_setup_entry(hass, entry, async_add_entities):
    store = Store(hass, 1, f"{DOMAIN}.meters")
    saved = await store.async_load() or {}
    meters = {}
    readings = {}
    listeners = {}
    devices = dr.async_get(hass)
    registry = er.async_get(hass)
    stopped = False
    syncing = False
    last_specs = None

    @callback
    def snapshot():
        return {key: {"spec": m.spec, "kwh": m.kwh} for key, m in meters.items()}

    def publish(key):
        for sensor in readings[key]:
            if sensor.active:
                sensor.async_write_ha_state()

    def listen(key, meter):
        @callback
        def changed(event):
            if meters.get(key) is not meter or event.data["entity_id"] != meter.spec["source"]:
                return
            state = event.data["new_state"]
            meter.update(monotonic(), state.state if state else None)
            publish(key)
            store.async_delay_save(snapshot, 2)

        return async_track_state_change_event(hass, [meter.spec["source"]], changed)

    def reconcile(specs):
        wanted = {s["key"]: s for s in specs}
        for key in meters.keys() - wanted.keys():
            listeners.pop(key)()
            readings.pop(key)
            meters.pop(key)
        # Also remove devices deleted while Core was offline.
        valid = {f"virtual_{key}_{kind}" for key in wanted for kind in ("energy", "power")}
        for row in er.async_entries_for_config_entry(registry, entry.entry_id):
            if row.platform == DOMAIN and row.unique_id.startswith("virtual_") and row.unique_id not in valid:
                registry.async_remove(row.entity_id)
        owners = {(DOMAIN, f"virtual_{key}") for key in wanted}
        for device in dr.async_entries_for_config_entry(devices, entry.entry_id):
            if not owners.intersection(device.identifiers):
                devices.async_update_device(device.id, remove_config_entry_id=entry.entry_id)

        for key, spec in wanted.items():
            meter = meters.get(key)
            if meter and meter.spec == spec:
                continue
            state = hass.states.get(spec["source"])
            now = monotonic()
            if meter is None:
                meter = meters[key] = Meter(spec, now, saved.get(key, {}).get("kwh", 0))
                readings[key] = [Reading(meter, kind) for kind in ("power", "energy")]
                async_add_entities(readings[key])
            else:
                listeners[key]()
                device = devices.async_get_device(identifiers={(DOMAIN, f"virtual_{key}")})
                if device and device.name != spec["name"]:
                    devices.async_update_device(device.id, name=spec["name"])
            meter.update(now, state.state if state else None, spec)
            listeners[key] = listen(key, meter)
            publish(key)

    async def sync(_now=None):
        nonlocal syncing, last_specs
        if syncing or stopped:
            return
        syncing = True
        try:
            async with asyncio.timeout(4):
                specs = await hass.data[DOMAIN]("GET", "/meters")
            if not stopped and specs != last_specs:
                reconcile(specs)
                last_specs = specs
                saved.clear()
                store.async_delay_save(snapshot, 1)
        except (aiohttp.ClientError, OSError, TimeoutError, ValueError):
            # Keep tracking the last definitions during app restarts.
            pass
        finally:
            syncing = False
    last_specs = None

    @callback
    def tick(_now):
        now = monotonic()
        for key, meter in meters.items():
            meter.advance(now)
            publish(key)
        if meters:
            store.async_delay_save(snapshot, 1)

    @callback
    def stop(_event=None):
        nonlocal stopped
        if stopped:
            return
        stopped = True
        for cancel in listeners.values():
            cancel()
        for meter in meters.values():
            meter.advance(monotonic())
        store.async_delay_save(snapshot, 0)

    await sync()
    if last_specs is None:
        reconcile([row["spec"] for row in saved.values()])
    entry.async_on_unload(async_track_time_interval(hass, sync, timedelta(seconds=10)))
    entry.async_on_unload(async_track_time_interval(hass, tick, timedelta(seconds=30)))
    entry.async_on_unload(hass.bus.async_listen_once(EVENT_HOMEASSISTANT_STOP, stop))
    entry.async_on_unload(stop)
