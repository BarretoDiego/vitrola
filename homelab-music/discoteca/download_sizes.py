"""Sizes describe the original download, or its best available estimate."""
import math


def positive(value):
    return isinstance(value, (int, float)) and not isinstance(value, bool) and math.isfinite(value) and value > 0


def media_size(size, duration=None, bitrate=None):
    if positive(size):
        return {"sizeBytes": int(size), "sizeEstimated": False}
    if positive(duration) and positive(bitrate):
        return {"sizeBytes": round(duration * bitrate * 125), "sizeEstimated": True}
    return {"sizeBytes": None, "sizeEstimated": False}


def total_size(items):
    sizes = [item for item in items if positive(item.get("sizeBytes"))]
    return {
        "sizeBytes": sum(item["sizeBytes"] for item in sizes) if sizes else None,
        "sizeEstimated": any(item.get("sizeEstimated") for item in sizes),
        "sizedCount": len(sizes),
    }
