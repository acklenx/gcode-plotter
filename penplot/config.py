"""Configuration: defaults overlaid with an optional TOML file."""
import copy
import os
import tomllib

DEFAULTS = {
    "x": {"pins": [17, 27, 22, 23], "invert": False},
    "y": {"pins": [5, 6, 13, 19], "invert": False},
    "pen": {"pin": 18, "up": 80, "down": 95, "driver": "auto"},
    "motion": {
        "steps_per_mm": 100.0,
        "max_speed": 800.0,
        "start_speed": 200.0,
        "accel": 1000.0,
        "idle_release": 5.0,
    },
}

DEFAULT_PATH = os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))), "plotter.toml")


def _truthy(v):
    if isinstance(v, str):
        return v.strip().lower() in ("yes", "true", "on", "1")
    return bool(v)


def load(path=None):
    """Return the config dict. A missing default file just yields defaults."""
    cfg = copy.deepcopy(DEFAULTS)
    explicit = path is not None
    path = path or DEFAULT_PATH
    if os.path.exists(path):
        with open(path, "rb") as f:
            user = tomllib.load(f)
        for section, values in user.items():
            if section not in cfg:
                raise ValueError(f"{path}: unknown section [{section}]")
            for key, value in values.items():
                if key not in cfg[section]:
                    raise ValueError(f"{path}: unknown option {section}.{key}")
                cfg[section][key] = value
    elif explicit:
        raise FileNotFoundError(path)
    validate(cfg)
    return cfg


def validate(cfg):
    for axis in ("x", "y"):
        pins = cfg[axis]["pins"]
        if len(pins) != 4:
            raise ValueError(f"[{axis}] pins needs exactly 4 GPIO numbers")
        cfg[axis]["invert"] = _truthy(cfg[axis]["invert"])
    used = cfg["x"]["pins"] + cfg["y"]["pins"] + [cfg["pen"]["pin"]]
    if len(set(used)) != len(used):
        raise ValueError("the same GPIO is assigned twice")
    if cfg["pen"]["driver"] not in ("auto", "pwm", "lgpio"):
        raise ValueError("pen.driver must be auto, pwm or lgpio")
    m = cfg["motion"]
    for key in ("steps_per_mm", "max_speed", "start_speed", "accel"):
        if m[key] <= 0:
            raise ValueError(f"motion.{key} must be positive")
