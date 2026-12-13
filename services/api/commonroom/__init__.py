"""Compatibility shim: the project was renamed CommonRoom -> Hearthroom.

Already-applied Alembic migrations (0001_initial) and CI import
``commonroom.*``; alias every submodule to ``hearthroom.*`` so those
keep working without editing applied migrations.
"""
import importlib
import sys

_SUBMODULES = [
    "chatgpt_subscription", "config", "db", "limits",
    "mailer", "main", "models", "schemas", "security",
]

for _name in _SUBMODULES:
    try:
        sys.modules[f"{__name__}.{_name}"] = importlib.import_module(f"hearthroom.{_name}")
    except ModuleNotFoundError:
        pass
