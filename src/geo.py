"""Geohash encoding, neighbour cells and distance. No external dependencies."""
import math

_BASE32 = "0123456789bcdefghjkmnpqrstuvwxyz"
PRECISION = 5  # about 4.9 km x 4.9 km cells


def encode(lat: float, lng: float, precision: int = PRECISION) -> str:
    lat_rng, lng_rng = [-90.0, 90.0], [-180.0, 180.0]
    out, bits, bit_count, even = [], 0, 0, True
    while len(out) < precision:
        rng, val = (lng_rng, lng) if even else (lat_rng, lat)
        mid = (rng[0] + rng[1]) / 2
        if val >= mid:
            bits = (bits << 1) | 1
            rng[0] = mid
        else:
            bits <<= 1
            rng[1] = mid
        even = not even
        bit_count += 1
        if bit_count == 5:
            out.append(_BASE32[bits])
            bits, bit_count = 0, 0
    return "".join(out)


def decode(gh: str) -> tuple[float, float, float, float]:
    """Return (lat, lng, lat_err, lng_err) for the centre of a cell."""
    lat_rng, lng_rng = [-90.0, 90.0], [-180.0, 180.0]
    even = True
    for ch in gh:
        cd = _BASE32.index(ch)
        for mask in (16, 8, 4, 2, 1):
            rng = lng_rng if even else lat_rng
            mid = (rng[0] + rng[1]) / 2
            if cd & mask:
                rng[0] = mid
            else:
                rng[1] = mid
            even = not even
    lat = (lat_rng[0] + lat_rng[1]) / 2
    lng = (lng_rng[0] + lng_rng[1]) / 2
    return lat, lng, (lat_rng[1] - lat_rng[0]) / 2, (lng_rng[1] - lng_rng[0]) / 2


def neighbours(gh: str, rings: int = 1) -> list[str]:
    """The cell itself plus the cells around it: 1 ring = 9 cells, 2 rings = 25 cells.

    A 5-character cell is about 4.9 km tall and 4.3 km wide at Delhi's latitude, so one ring only
    guarantees about 4 km in every direction. Two rings guarantee more than the 8 km match radius.
    """
    lat, lng, dlat, dlng = decode(gh)
    cells = []
    for dy in range(-rings, rings + 1):
        for dx in range(-rings, rings + 1):
            cells.append(encode(lat + dy * 2 * dlat, lng + dx * 2 * dlng, len(gh)))
    return list(dict.fromkeys(cells))


def distance_km(lat1: float, lng1: float, lat2: float, lng2: float) -> float:
    r = 6371.0
    p1, p2 = math.radians(lat1), math.radians(lat2)
    dp, dl = p2 - p1, math.radians(lng2 - lng1)
    a = math.sin(dp / 2) ** 2 + math.cos(p1) * math.cos(p2) * math.sin(dl / 2) ** 2
    return 2 * r * math.asin(math.sqrt(a))
