"""Birth-place lookup for chart maths, done offline so a customer's birth place never leaves our server.

`find("Mumbai, Maharashtra")` returns (name, latitude, longitude, IANA time zone) or None. Latitudes are north-positive,
longitudes east-positive. Indian cities use Asia/Kolkata, whose history includes the 1942-45 war-time offsets.
"""
from __future__ import annotations

import re

IN = "Asia/Kolkata"

# name: (lat, lon, tz)
CITIES: dict[str, tuple[float, float, str]] = {
    # Metros and state capitals
    "new delhi": (28.6139, 77.2090, IN), "delhi": (28.6517, 77.2219, IN), "mumbai": (19.0760, 72.8777, IN),
    "kolkata": (22.5726, 88.3639, IN), "chennai": (13.0827, 80.2707, IN), "bengaluru": (12.9716, 77.5946, IN),
    "hyderabad": (17.3850, 78.4867, IN), "ahmedabad": (23.0225, 72.5714, IN), "pune": (18.5204, 73.8567, IN),
    "jaipur": (26.9124, 75.7873, IN), "lucknow": (26.8467, 80.9462, IN), "patna": (25.5941, 85.1376, IN),
    "bhopal": (23.2599, 77.4126, IN), "chandigarh": (30.7333, 76.7794, IN), "thiruvananthapuram": (8.5241, 76.9366, IN),
    "bhubaneswar": (20.2961, 85.8245, IN), "raipur": (21.2514, 81.6296, IN), "ranchi": (23.3441, 85.3096, IN),
    "dehradun": (30.3165, 78.0322, IN), "shimla": (31.1048, 77.1734, IN), "srinagar": (34.0837, 74.7973, IN),
    "jammu": (32.7266, 74.8570, IN), "gandhinagar": (23.2156, 72.6369, IN), "panaji": (15.4909, 73.8278, IN),
    "guwahati": (26.1445, 91.7362, IN), "dispur": (26.1433, 91.7898, IN), "shillong": (25.5788, 91.8933, IN),
    "imphal": (24.8170, 93.9368, IN), "aizawl": (23.7271, 92.7176, IN), "kohima": (25.6751, 94.1086, IN),
    "agartala": (23.8315, 91.2868, IN), "itanagar": (27.0844, 93.6053, IN), "gangtok": (27.3389, 88.6065, IN),
    "puducherry": (11.9416, 79.8083, IN), "amaravati": (16.5062, 80.6480, IN), "port blair": (11.6234, 92.7265, IN),
    "leh": (34.1526, 77.5771, IN), "kavaratti": (10.5626, 72.6369, IN), "daman": (20.3974, 72.8328, IN),
    "silvassa": (20.2766, 73.0169, IN),
    # Uttar Pradesh, Uttarakhand
    "kanpur": (26.4499, 80.3319, IN), "varanasi": (25.3176, 82.9739, IN), "agra": (27.1767, 78.0081, IN),
    "prayagraj": (25.4358, 81.8463, IN), "meerut": (28.9845, 77.7064, IN), "ghaziabad": (28.6692, 77.4538, IN),
    "noida": (28.5355, 77.3910, IN), "greater noida": (28.4744, 77.5040, IN), "bareilly": (28.3670, 79.4304, IN),
    "aligarh": (27.8974, 78.0880, IN), "moradabad": (28.8386, 78.7733, IN), "gorakhpur": (26.7606, 83.3732, IN),
    "jhansi": (25.4484, 78.5685, IN), "mathura": (27.4924, 77.6737, IN), "vrindavan": (27.5650, 77.6593, IN),
    "ayodhya": (26.7922, 82.1998, IN), "saharanpur": (29.9680, 77.5552, IN), "muzaffarnagar": (29.4727, 77.7085, IN),
    "haridwar": (29.9457, 78.1642, IN), "rishikesh": (30.0869, 78.2676, IN), "haldwani": (29.2183, 79.5130, IN),
    "nainital": (29.3919, 79.4542, IN),
    # North-west
    "gurugram": (28.4595, 77.0266, IN), "faridabad": (28.4089, 77.3178, IN), "panipat": (29.3909, 76.9635, IN),
    "ambala": (30.3782, 76.7767, IN), "karnal": (29.6857, 76.9905, IN), "rohtak": (28.8955, 76.6066, IN),
    "hisar": (29.1492, 75.7217, IN), "amritsar": (31.6340, 74.8723, IN), "ludhiana": (30.9010, 75.8573, IN),
    "jalandhar": (31.3260, 75.5762, IN), "patiala": (30.3398, 76.3869, IN), "bathinda": (30.2110, 74.9455, IN),
    "mohali": (30.7046, 76.7179, IN), "jodhpur": (26.2389, 73.0243, IN), "udaipur": (24.5854, 73.7125, IN),
    "kota": (25.2138, 75.8648, IN), "ajmer": (26.4499, 74.6399, IN), "bikaner": (28.0229, 73.3119, IN),
    "alwar": (27.5530, 76.6346, IN), "bhilwara": (25.3407, 74.6313, IN), "sikar": (27.6094, 75.1399, IN),
    # West
    "surat": (21.1702, 72.8311, IN), "vadodara": (22.3072, 73.1812, IN), "rajkot": (22.3039, 70.8022, IN),
    "bhavnagar": (21.7645, 72.1519, IN), "jamnagar": (22.4707, 70.0577, IN), "junagadh": (21.5222, 70.4579, IN),
    "anand": (22.5645, 72.9289, IN), "bhuj": (23.2420, 69.6669, IN), "dwarka": (22.2394, 68.9678, IN),
    "nagpur": (21.1458, 79.0882, IN), "nashik": (19.9975, 73.7898, IN), "aurangabad": (19.8762, 75.3433, IN),
    "solapur": (17.6599, 75.9064, IN), "kolhapur": (16.7050, 74.2433, IN), "thane": (19.2183, 72.9781, IN),
    "navi mumbai": (19.0330, 73.0297, IN), "kalyan": (19.2403, 73.1305, IN), "amravati": (20.9374, 77.7796, IN),
    "akola": (20.7002, 77.0082, IN), "nanded": (19.1383, 77.3210, IN), "sangli": (16.8524, 74.5815, IN),
    "satara": (17.6805, 74.0183, IN), "jalgaon": (21.0077, 75.5626, IN), "latur": (18.4088, 76.5604, IN),
    "ahmednagar": (19.0952, 74.7496, IN), "shirdi": (19.7645, 74.4762, IN), "margao": (15.2832, 73.9862, IN),
    "vasco da gama": (15.3860, 73.8440, IN),
    # Central
    "indore": (22.7196, 75.8577, IN), "gwalior": (26.2183, 78.1828, IN), "jabalpur": (23.1815, 79.9864, IN),
    "ujjain": (23.1765, 75.7885, IN), "sagar": (23.8388, 78.7378, IN), "rewa": (24.5362, 81.3037, IN),
    "satna": (24.6005, 80.8322, IN), "bilaspur": (22.0797, 82.1409, IN), "durg": (21.1904, 81.2849, IN),
    "bhilai": (21.1938, 81.3509, IN),
    # East and north-east
    "jamshedpur": (22.8046, 86.2029, IN), "dhanbad": (23.7957, 86.4304, IN), "bokaro": (23.6693, 86.1511, IN),
    "gaya": (24.7914, 85.0002, IN), "bhagalpur": (25.2425, 86.9842, IN), "muzaffarpur": (26.1209, 85.3647, IN),
    "darbhanga": (26.1542, 85.8918, IN), "purnia": (25.7771, 87.4753, IN), "cuttack": (20.4625, 85.8830, IN),
    "rourkela": (22.2604, 84.8536, IN), "puri": (19.8135, 85.8312, IN), "sambalpur": (21.4669, 83.9812, IN),
    "berhampur": (19.3150, 84.7941, IN), "howrah": (22.5958, 88.2636, IN), "durgapur": (23.5204, 87.3119, IN),
    "asansol": (23.6739, 86.9524, IN), "siliguri": (26.7271, 88.3953, IN), "darjeeling": (27.0410, 88.2663, IN),
    "kharagpur": (22.3460, 87.2320, IN), "dibrugarh": (27.4728, 94.9120, IN), "silchar": (24.8333, 92.7789, IN),
    "jorhat": (26.7509, 94.2037, IN), "tezpur": (26.6528, 92.7926, IN),
    # South
    "mysuru": (12.2958, 76.6394, IN), "mangaluru": (12.9141, 74.8560, IN), "hubballi": (15.3647, 75.1240, IN),
    "dharwad": (15.4589, 75.0078, IN), "belagavi": (15.8497, 74.4977, IN), "kalaburagi": (17.3297, 76.8343, IN),
    "davanagere": (14.4644, 75.9218, IN), "ballari": (15.1394, 76.9214, IN), "shivamogga": (13.9299, 75.5681, IN),
    "tumakuru": (13.3379, 77.1173, IN), "udupi": (13.3409, 74.7421, IN), "hassan": (13.0072, 76.0962, IN),
    "visakhapatnam": (17.6868, 83.2185, IN), "vijayawada": (16.5062, 80.6480, IN), "guntur": (16.3067, 80.4365, IN),
    "nellore": (14.4426, 79.9865, IN), "tirupati": (13.6288, 79.4192, IN), "kurnool": (15.8281, 78.0373, IN),
    "kakinada": (16.9891, 82.2475, IN), "rajahmundry": (17.0005, 81.8040, IN), "anantapur": (14.6819, 77.6006, IN),
    "kadapa": (14.4673, 78.8242, IN), "warangal": (17.9689, 79.5941, IN), "karimnagar": (18.4386, 79.1288, IN),
    "nizamabad": (18.6725, 78.0941, IN), "khammam": (17.2473, 80.1514, IN), "secunderabad": (17.4399, 78.4983, IN),
    "coimbatore": (11.0168, 76.9558, IN), "madurai": (9.9252, 78.1198, IN), "tiruchirappalli": (10.7905, 78.7047, IN),
    "salem": (11.6643, 78.1460, IN), "tirunelveli": (8.7139, 77.7567, IN), "erode": (11.3410, 77.7172, IN),
    "vellore": (12.9165, 79.1325, IN), "thanjavur": (10.7870, 79.1378, IN), "tiruppur": (11.1085, 77.3411, IN),
    "kanchipuram": (12.8342, 79.7036, IN), "kumbakonam": (10.9617, 79.3881, IN), "nagercoil": (8.1833, 77.4119, IN),
    "thoothukudi": (8.7642, 78.1348, IN), "ooty": (11.4102, 76.6950, IN), "hosur": (12.7409, 77.8253, IN),
    "rameswaram": (9.2876, 79.3129, IN), "kochi": (9.9312, 76.2673, IN), "kozhikode": (11.2588, 75.7804, IN),
    "thrissur": (10.5276, 76.2144, IN), "kollam": (8.8932, 76.6141, IN), "kannur": (11.8745, 75.3704, IN),
    "alappuzha": (9.4981, 76.3388, IN), "palakkad": (10.7867, 76.6548, IN), "kottayam": (9.5916, 76.5222, IN),
    "malappuram": (11.0510, 76.0711, IN), "guruvayur": (10.5946, 76.0410, IN),
    # Neighbours and the diaspora
    "kathmandu": (27.7172, 85.3240, "Asia/Kathmandu"), "colombo": (6.9271, 79.8612, "Asia/Colombo"),
    "dhaka": (23.8103, 90.4125, "Asia/Dhaka"), "karachi": (24.8607, 67.0011, "Asia/Karachi"),
    "lahore": (31.5204, 74.3587, "Asia/Karachi"), "dubai": (25.2048, 55.2708, "Asia/Dubai"),
    "abu dhabi": (24.4539, 54.3773, "Asia/Dubai"), "sharjah": (25.3463, 55.4209, "Asia/Dubai"),
    "doha": (25.2854, 51.5310, "Asia/Qatar"), "muscat": (23.5880, 58.3829, "Asia/Muscat"),
    "riyadh": (24.7136, 46.6753, "Asia/Riyadh"), "jeddah": (21.4858, 39.1925, "Asia/Riyadh"),
    "kuwait": (29.3759, 47.9774, "Asia/Kuwait"), "manama": (26.2285, 50.5860, "Asia/Bahrain"),
    "singapore": (1.3521, 103.8198, "Asia/Singapore"), "kuala lumpur": (3.1390, 101.6869, "Asia/Kuala_Lumpur"),
    "bangkok": (13.7563, 100.5018, "Asia/Bangkok"), "hong kong": (22.3193, 114.1694, "Asia/Hong_Kong"),
    "tokyo": (35.6762, 139.6503, "Asia/Tokyo"), "london": (51.5074, -0.1278, "Europe/London"),
    "birmingham": (52.4862, -1.8904, "Europe/London"), "leicester": (52.6369, -1.1398, "Europe/London"),
    "manchester": (53.4808, -2.2426, "Europe/London"), "paris": (48.8566, 2.3522, "Europe/Paris"),
    "frankfurt": (50.1109, 8.6821, "Europe/Berlin"), "berlin": (52.5200, 13.4050, "Europe/Berlin"),
    "amsterdam": (52.3676, 4.9041, "Europe/Amsterdam"), "new york": (40.7128, -74.0060, "America/New_York"),
    "new jersey": (40.7357, -74.1724, "America/New_York"), "boston": (42.3601, -71.0589, "America/New_York"),
    "washington": (38.9072, -77.0369, "America/New_York"), "atlanta": (33.7490, -84.3880, "America/New_York"),
    "chicago": (41.8781, -87.6298, "America/Chicago"), "dallas": (32.7767, -96.7970, "America/Chicago"),
    "houston": (29.7604, -95.3698, "America/Chicago"), "san francisco": (37.7749, -122.4194, "America/Los_Angeles"),
    "san jose": (37.3382, -121.8863, "America/Los_Angeles"), "los angeles": (34.0522, -118.2437, "America/Los_Angeles"),
    "seattle": (47.6062, -122.3321, "America/Los_Angeles"), "toronto": (43.6532, -79.3832, "America/Toronto"),
    "vancouver": (49.2827, -123.1207, "America/Vancouver"), "sydney": (-33.8688, 151.2093, "Australia/Sydney"),
    "melbourne": (-37.8136, 144.9631, "Australia/Melbourne"), "auckland": (-36.8485, 174.7633, "Pacific/Auckland"),
    "nairobi": (-1.2921, 36.8219, "Africa/Nairobi"), "johannesburg": (-26.2041, 28.0473, "Africa/Johannesburg"),
    "durban": (-29.8587, 31.0218, "Africa/Johannesburg"),
}

# Old names, other spellings and short forms people type.
ALIASES = {
    "bombay": "mumbai", "calcutta": "kolkata", "madras": "chennai", "bangalore": "bengaluru", "banglore": "bengaluru",
    "blr": "bengaluru", "gurgaon": "gurugram", "trivandrum": "thiruvananthapuram", "cochin": "kochi", "ernakulam": "kochi",
    "calicut": "kozhikode", "trichur": "thrissur", "quilon": "kollam", "alleppey": "alappuzha", "cannanore": "kannur",
    "poona": "pune", "baroda": "vadodara", "benares": "varanasi", "banaras": "varanasi", "kashi": "varanasi",
    "allahabad": "prayagraj", "mysore": "mysuru", "mangalore": "mangaluru", "hubli": "hubballi", "belgaum": "belagavi",
    "gulbarga": "kalaburagi", "bellary": "ballari", "shimoga": "shivamogga", "tumkur": "tumakuru", "vizag": "visakhapatnam",
    "trichy": "tiruchirappalli", "tuticorin": "thoothukudi", "pondicherry": "puducherry", "pondy": "puducherry",
    "ooty": "ooty", "udhagamandalam": "ooty", "simla": "shimla", "orissa": "bhubaneswar", "cawnpore": "kanpur",
    "faizabad": "ayodhya", "goa": "panaji", "panjim": "panaji", "chandighar": "chandigarh", "secunderbad": "secunderabad",
    "hyd": "hyderabad", "ahmadabad": "ahmedabad", "amdavad": "ahmedabad", "nasik": "nashik", "aurangabad maharashtra": "aurangabad",
    "sambhajinagar": "aurangabad", "chhatrapati sambhajinagar": "aurangabad", "dharwar": "dharwad", "rajamahendravaram": "rajahmundry",
    "rajahmundri": "rajahmundry", "cuddapah": "kadapa", "bezawada": "vijayawada", "tanjore": "thanjavur", "conjeevaram": "kanchipuram",
    "nyc": "new york", "new york city": "new york", "la": "los angeles", "sf": "san francisco", "bay area": "san francisco",
    "silicon valley": "san jose", "uk": "london", "dc": "washington", "washington dc": "washington",
}


def _clean(s: str) -> str:
    return re.sub(r"\s+", " ", re.sub(r"[^a-z ]", " ", s.lower())).strip()


def _lookup(part: str) -> tuple[str, tuple[float, float, str]] | None:
    key = _clean(part)
    key = ALIASES.get(key, key)
    if key in CITIES:
        return key, CITIES[key]
    for suffix in (" city", " district", " dist"):  # "Pune city", "Thane district"
        if key.endswith(suffix) and key[: -len(suffix)] in CITIES:
            return key[: -len(suffix)], CITIES[key[: -len(suffix)]]
    return None


def find(place: str | None) -> tuple[str, float, float, str] | None:
    """Match a free-text birth place ("Andheri, Mumbai, Maharashtra", "Bombay", "19.07, 72.88") to coordinates."""
    if not place or not place.strip():
        return None
    m = re.fullmatch(r"\s*(-?\d{1,2}(?:\.\d+)?)\s*[, ]\s*(-?\d{1,3}(?:\.\d+)?)\s*", place)
    if m:  # raw coordinates; assume Indian time
        lat, lon = float(m[1]), float(m[2])
        if -90 <= lat <= 90 and -180 <= lon <= 180:
            return f"{lat:.2f}, {lon:.2f}", lat, lon, IN
    parts = [p for p in re.split(r"[,/;\-]| near | dist ", place, flags=re.I) if p.strip()]
    candidates = [place] + parts
    # also every single word, so "Mumbai Maharashtra" without a comma still matches
    candidates += [w for p in parts for w in p.split()]
    for c in candidates:
        hit = _lookup(c)
        if hit:
            name, (lat, lon, tz) = hit
            return name.title(), lat, lon, tz
    return None
