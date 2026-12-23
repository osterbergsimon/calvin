"""Secret config values: which keys are secret, and keeping them server-side.

Secret values are never sent to the frontend. Responses carry ``""`` for a
secret plus a ``has_value`` flag, and an update that sends a secret back empty,
null or in the legacy ``x***y`` masked form keeps the stored value
(audit S4, calvin-ua2).
"""

import json
import re
from typing import Any

# Always secret, whatever a schema says: a schema can add secrets, not remove these.
SECRET_KEY_NAMES = frozenset(
    {
        "email_password",
        "password",
        "api_key",
        "api_token",
        "secret",
        "token",
        "access_token",
        "refresh_token",
        "client_secret",
        "ical_url",
    }
)

# Fields naming where a secret is sent. A stored secret is only reused while
# these are unchanged, else one request could make Calvin send it to any host.
_ENDPOINT_KEY_RE = re.compile(r"(url|uri|host|server|endpoint|domain|port)", re.IGNORECASE)

# The old masking produced "***" or first char + "***" + last char.
_MASKED_RE = re.compile(r"^.?\*{3}.?$", re.DOTALL)


def is_secret_name(key: str) -> bool:
    """True if a config key has a well-known secret name (case-insensitive)."""
    return key.lower() in SECRET_KEY_NAMES


def is_secret_field(schema_entry: Any) -> bool:
    """True if a config schema entry declares a password/secret field."""
    if not isinstance(schema_entry, dict):
        return False
    ui = schema_entry.get("ui")
    return schema_entry.get("type") == "password" or (
        isinstance(ui, dict) and ui.get("component") == "password"
    )


def secret_keys(schema: dict[str, Any] | None, config: dict[str, Any] | None = None) -> set[str]:
    """
    Secret keys for a config: schema ``password`` fields, plus every schema or
    config key whose name is a well-known secret name, whatever its type.
    """
    schema = schema or {}
    keys = {key for key, entry in schema.items() if is_secret_field(entry)}
    keys.update(key for key in (*schema, *(config or {})) if is_secret_name(key))
    return keys


def undeclared_secret_keys(schema: dict[str, Any] | None) -> list[str]:
    """Schema keys with a well-known secret name but no password type."""
    return sorted(
        key
        for key, entry in (schema or {}).items()
        if is_secret_name(key) and not is_secret_field(entry)
    )


def _type_schema(type_id: str) -> dict[str, Any]:
    from app.plugins.loader import plugin_loader

    cls = plugin_loader.get_plugin_class(type_id)
    metadata = getattr(cls, "metadata", None)
    schema: dict[str, Any] = {}
    if metadata is not None:
        schema.update(getattr(metadata, "common_config_schema", None) or {})
        schema.update(getattr(metadata, "instance_config_schema", None) or {})
    return schema


def secret_keys_for_type(type_id: str, config: dict[str, Any] | None = None) -> set[str]:
    """Secret keys for a plugin type's instance and common config."""
    return secret_keys(_type_schema(type_id), config)


def endpoint_keys(schema: dict[str, Any] | None, config: dict[str, Any] | None = None) -> set[str]:
    """
    Keys that say where a secret goes: url/host/server/port-like names, url-typed
    fields, and any field a plugin marks ``"ui": {"endpoint": true}``.
    """
    keys = {key for key in (config or {}) if _ENDPOINT_KEY_RE.search(key)}
    for key, entry in (schema or {}).items():
        if not isinstance(entry, dict):
            continue
        ui = entry.get("ui")
        ui = ui if isinstance(ui, dict) else {}
        validation = ui.get("validation")
        validation = validation if isinstance(validation, dict) else {}
        if (
            _ENDPOINT_KEY_RE.search(key)
            or "url" in (entry.get("type"), validation.get("type"))
            or ui.get("endpoint") is True
        ):
            keys.add(key)
    return keys


def endpoint_keys_for_type(type_id: str, config: dict[str, Any] | None = None) -> set[str]:
    """Endpoint keys for a plugin type's instance and common config."""
    return endpoint_keys(_type_schema(type_id), config)


def declared_keys_for_type(type_id: str) -> set[str]:
    """Config keys the plugin type's current schema declares."""
    return set(_type_schema(type_id))


class SecretEndpointChangedError(ValueError):
    """A stored secret is only used for the endpoint it was stored for."""


def _normalized(type_id: str, config: dict[str, Any]) -> dict[str, Any]:
    """The config as the plugin type reads it, with its defaults for blank fields."""
    from app.plugins.loader import plugin_loader

    cls = plugin_loader.get_plugin_class(type_id)
    if cls is None:
        return config
    try:
        return cls.normalize_config(dict(config))
    except Exception:
        return config  # compared as it is written, which only finds more changes


def changed_addresses(type_id: str, before: dict[str, Any], after: dict[str, Any]) -> list[str]:
    """The fields in which two configs name different addresses, as the plugin reads them."""

    def text(value: Any) -> str:
        return "" if value is None else str(value).strip()

    old, new = _normalized(type_id, before), _normalized(type_id, after)
    return sorted(
        key
        for key in endpoint_keys_for_type(type_id, {**before, **after})
        if text(old.get(key)) != text(new.get(key))
    )


def same_settings(type_id: str, before: dict[str, Any], after: dict[str, Any]) -> bool:
    """Whether the plugin reads the same settings from both configs.

    So ``"3"`` is the integer 3, and a default is the same written out or left out.
    The edit form puts the instance's state in its config as ``enabled``, which is
    a setting only where the plugin declares it.
    """

    def read(config: dict[str, Any]) -> str:
        settings = _normalized(type_id, config)
        if "enabled" not in declared_keys_for_type(type_id):
            settings = {key: value for key, value in settings.items() if key != "enabled"}
        # As JSON, where True is not 1
        return json.dumps(settings, sort_keys=True, default=str)

    return read(before) == read(after)


def require_same_address(
    type_id: str, before: dict[str, Any], after: dict[str, Any], kept: list[str]
) -> None:
    """Refuse to use the stored secrets ``kept`` for another address than their own.

    Raises:
        SecretEndpointChangedError: naming the secret and endpoint keys involved
    """
    changed = changed_addresses(type_id, before, after) if kept else []
    if changed:
        raise SecretEndpointChangedError(
            f"Re-enter {', '.join(kept)}: the stored value is not reused when "
            f"{', '.join(changed)} changes"
        )


def kept_secrets(incoming: dict[str, Any], stored: dict[str, Any], keys: set[str]) -> list[str]:
    """The stored secrets a request does not replace: absent, blank or masked in it."""
    return sorted(
        key
        for key in keys
        if stored.get(key) and (key not in incoming or is_unchanged_secret(incoming[key]))
    )


def merge_settings(
    type_id: str, stored: dict[str, Any], incoming: dict[str, Any]
) -> dict[str, Any]:
    """A stored config with the settings a request carries put in.

    A blank, null or masked secret counts as not carried.

    Raises:
        SecretEndpointChangedError: The request changes the address of a secret it does
            not carry.
    """
    keys = secret_keys_for_type(type_id, {**stored, **incoming})
    merged = {**stored, **drop_unchanged_secrets(incoming, keys)}
    require_same_address(type_id, stored, merged, kept_secrets(incoming, stored, keys))
    return merged


def carried_settings(
    type_id: str, sent: dict[str, Any], accepted: dict[str, Any], new: dict[str, Any]
) -> set[str]:
    """The settings a save is answerable for: those its request carries.

    A secret and its address belong together, so that neither is ever undone or
    tried without the other: a new secret comes with the address it was entered
    for, and an address other than the ``accepted`` one with all secrets.
    """
    secrets = secret_keys_for_type(type_id, {**new, **sent})
    addresses = endpoint_keys_for_type(type_id, {**new, **sent})
    carried = set(drop_unchanged_secrets(sent, secrets))
    if carried & (secrets | addresses) and changed_addresses(type_id, accepted, new):
        return carried | secrets | addresses
    if carried & secrets:
        return carried | addresses
    return carried


def is_unchanged_secret(value: Any) -> bool:
    """True for a value that means "keep the stored secret"."""
    if value is None:
        return True
    if not isinstance(value, str):
        return False
    return value.strip() == "" or bool(_MASKED_RE.match(value))


def redact_secrets(
    config: dict[str, Any], keys: set[str]
) -> tuple[dict[str, Any], dict[str, bool]]:
    """
    Blank the secret values in a config for a response.

    Returns:
        (config with secrets set to ``""``, ``{secret_key: has_value}``)
    """
    redacted = dict(config)
    has_value: dict[str, bool] = {}
    for key in keys:
        if key in redacted:
            has_value[key] = not is_unchanged_secret(redacted[key])
            redacted[key] = ""
    return redacted, has_value


def drop_unchanged_secrets(incoming: dict[str, Any], keys: set[str]) -> dict[str, Any]:
    """Remove secrets sent back empty, null or masked so they don't overwrite."""
    return {
        key: value
        for key, value in incoming.items()
        if not (key in keys and is_unchanged_secret(value))
    }


def keep_stored_secrets(
    incoming: dict[str, Any], stored: dict[str, Any], keys: set[str]
) -> dict[str, Any]:
    """Fill secrets sent back empty, null or masked from the stored config."""
    merged = dict(incoming)
    for key in keys:
        if key in merged and is_unchanged_secret(merged[key]) and key in stored:
            merged[key] = stored[key]
    return merged
