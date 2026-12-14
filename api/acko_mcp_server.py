#!/usr/bin/env python3
"""
ACKO Image Generator — MCP Server
Runs as a local tool server for Claude Code.
Pure stdlib, Python 3.9+. No external packages required.

Protocol: JSON-RPC 2.0 over stdin/stdout (MCP spec 2024-11-05)
"""
import sys
import os
import json
import random
import urllib.request
import urllib.error
import time
import base64

# ── CONFIG ────────────────────────────────────────────────────────────────────
# Only used when this file is run standalone (see ACKO_MCP_TOKEN relay mode at
# the bottom) — the deployed /mcp endpoint in main.py always passes its own
# already-.env-loaded key explicitly instead of relying on this module-level read.
MAGNIFIC_KEY      = os.environ.get("MAGNIFIC_KEY", "")
MAGNIFIC_URL      = "https://api.magnific.com/v1/ai/text-to-image"
NANO_BANANA_URL   = "https://api.magnific.com/v1/ai/text-to-image/nano-banana-pro-flash"
POLL_INTERVAL     = 2        # seconds between polls for Nano Banana
POLL_MAX          = 60       # max polls (~2 min)

# ── PROMPT BUILDER ────────────────────────────────────────────────────────────
MOOD_MAP = {
    "pre-purchase":   "calm and quietly focused, slightly weighing something — natural, unforced expression",
    "active-life":    "easy and self-sufficient, going about their day — a small natural smile",
    "care":           "composed, warm and trusting — natural and at ease",
    "reassurance":    "settled and gently relieved — composed look of someone whose problem is already sorted",
    "internal-brand": "warm and professionally confident, at ease in their environment",
}

# Mirrors generate.html's SETTINGS object exactly (the web app's version was
# already fixed to avoid forcing an unrelated backdrop into every scene, e.g.
# a "health" product tag no longer forces a hospital ward onto a scene that's
# actually set on a football turf — see PROPS_RULE/BACKGROUND_RULE below).
# Each scene entry carries "match" keywords — if the caller's own scene text
# names a specific location (e.g. "show room", "car wash"), that backdrop is
# used instead of a random one (see pick_scene). Random picking only kicks in
# when nothing in the scene text points to a specific one of these, so an
# unspecified scene still gets variety, but an explicit one is never
# overridden/contradicted (the original bug: "car delivery from car show
# room" kept landing on a car SERVICE CENTRE backdrop since scene picking was
# pure random, ignoring the scene text entirely). Kept in sync: any change to
# one setting's scene/props list should be mirrored in generate.html's copy
# of the same entry, and vice versa.
SETTING_MAP = {
    "motor": {
        "scenes": [
            {"text": "a clean, uncluttered modern Indian car service centre — one plain wall, a single tidy tool rack, minimal and calm",
             "match": ["service centre", "service center", "servicing", "mechanic", "workshop", "repair shop"]},
            {"text": "a quiet residential street beside a parked car — tidy pavement, a single gate or compound wall softly blurred behind",
             "match": ["residential street", "parked outside", "outside the house", "on the street"]},
            {"text": "an open-air car wash bay — wet pavement, a coiled hose to one side, minimal clutter",
             "match": ["car wash", "wash bay", "washing the car", "washing his car", "washing her car"]},
            {"text": "a modern car dealership showroom floor — one clean glass wall, soft reflections, minimal signage",
             "match": ["showroom", "show room", "dealership", "car delivery", "new car delivery", "delivery day",
                       "picking up the car", "picking up his car", "picking up her car", "picking up their car"]},
            {"text": "a home driveway or covered parking area — plain wall, a single visible pillar, uncluttered",
             "match": ["driveway", "parking area", "home garage", "home parking"]},
        ],
        "props": "if the scene involves a vehicle or mechanic, a plain dark navy work uniform and a single compact Indian hatchback with a state number plate are appropriate",
        "light": "bright even daylight from a large open shutter — soft natural fill, clean neutral whites",
    },
    "health": {
        "scenes": [
            {"text": "a clean, modern Indian clinic — a plain beige wall and minimal furnishings, a single small green plant",
             "match": ["clinic", "doctor visit", "doctor's office"]},
            {"text": "a hospital corridor with soft daylight from a side window, plain walls, minimal signage",
             "match": ["hospital", "hospital corridor", "hospital ward", "admitted"]},
            {"text": "a pharmacy counter, clean shelving softly blurred behind, minimal clutter",
             "match": ["pharmacy", "chemist", "medicine store", "medical store"]},
            {"text": "a home bedroom during recovery — plain wall, a single bedside table, uncluttered",
             "match": ["recovering at home", "bed rest", "recovery at home", "convalescing", "resting at home"]},
            {"text": "a doctor's private consultation room — one bookshelf softly blurred, minimal and calm",
             "match": ["consultation", "doctor's room", "checkup", "check-up", "appointment with"]},
        ],
        "props": "if the scene involves a doctor or consultation, a white coat and stethoscope are appropriate",
        "light": "soft diffused window light with gentle neutral overhead fill — bright and clean",
    },
    "travel": {
        "scenes": [
            {"text": "a calm, modern Indian airport interior — clean floor and large windows, minimal and uncrowded",
             "match": ["airport"]},
            {"text": "a quiet hotel room balcony, soft cityscape blurred behind, minimal furniture",
             "match": ["hotel", "hotel room", "hotel balcony"]},
            {"text": "a train platform with a single bench, clean and uncrowded, soft depth blur",
             "match": ["train", "railway station", "platform"]},
            {"text": "the back seat of a car mid road-trip, a window view softly blurred outside, minimal interior",
             "match": ["road trip", "road-trip", "car ride", "driving to"]},
            {"text": "a boarding gate seating area — clean flooring, large windows, uncrowded",
             "match": ["boarding gate", "boarding pass", "departure gate", "waiting for the flight"]},
        ],
        "props": "if the scene involves travel, a single cabin suitcase or boarding pass is appropriate",
        "light": "soft afternoon daylight through large windows — bright, airy, mostly neutral tone",
    },
    "home": {
        "scenes": [
            {"text": "a warm, tidy Indian family home — a wooden table and a single small potted plant, uncluttered",
             "match": ["dining table", "family home", "dinner table"]},
            {"text": "a home kitchen counter, plain tiled backdrop, minimal utensils in soft focus",
             "match": ["kitchen", "cooking"]},
            {"text": "a balcony or terrace with a single chair, plants softly blurred, uncluttered",
             "match": ["balcony", "terrace"]},
            {"text": "a living room sofa corner, one lamp, plain wall, minimal decor",
             "match": ["living room", "sofa", "couch"]},
            {"text": "a home study desk, one bookshelf softly blurred, minimal and tidy",
             "match": ["study desk", "work from home", "home office", "at his desk", "at her desk"]},
        ],
        "props": "if the scene calls for it, a cup of chai or a tablet is appropriate",
        "light": "soft diffused window light — bright, mostly neutral domestic fill",
    },
    "general": {
        "scenes": [
            {"text": "a real, contemporary Indian home interior — clean, uncluttered, plain wall",
             "match": ["at home", "home interior"]},
            {"text": "a quiet Indian office desk, minimal decor, soft window light blurred behind",
             "match": ["office", "workplace", "at work"]},
            {"text": "a quiet street corner, clean pavement, a single building wall softly blurred",
             "match": ["street corner", "sidewalk", "pavement"]},
            {"text": "a park bench under a tree, soft foliage blurred behind, minimal and calm",
             "match": ["park bench", "in the park", "garden"]},
            {"text": "a café table by a window, minimal decor, a soft street view blurred outside",
             "match": ["café", "cafe", "coffee shop", "restaurant"]},
        ],
        "props": "",
        "light": "bright clean natural light — mostly neutral, not dramatic",
    },
}

# Same discipline rules as generate.html's BACKGROUND_RULE/PROPS_RULE — without
# these, a product tag's setting/props get force-injected regardless of what
# the scene text actually describes (the original bug: tagging a football-turf
# scene as product="health" appended a full hospital-ward-and-doctor backdrop
# on top of the user's own setting instead of deferring to it).
BACKGROUND_RULE = (
    "Keep the background minimal, clean and uncluttered — softly blurred, with only the few "
    "elements the context genuinely needs. No crowds, no rush, no busy scenery, no extra "
    "people, props or activity competing for attention."
)
# Global scene-composition and human-behaviour rules — mirror generate.html's
# FIDELITY_RULE / COMPOSITION_RULE / HUMAN_BEHAVIOUR_RULE so API/MCP images
# follow the same rules as the web app, whatever the product category.
FIDELITY_RULE = (
    "Show exactly what the scene describes — subject, action, location, weather, time of day, "
    "objects; never swap the setting, change who does what, or add main characters it does not "
    "mention. Fill anything left open with the most natural fit."
)
COMPOSITION_RULE = (
    "The subject the scene names is the clear focal point — sharpest focus, best light, strongest "
    "position. Add background people only where the place would really have them: a few in public "
    "or busy places (streets, hospitals, airports, malls, cafes, offices, parks), going about their "
    "own business at varied depths, smaller and softly blurred, never competing with the subject; "
    "one or two in semi-public places; none in private or isolated places or product shots. No "
    "crowds unless asked, no filler people, no busy place left oddly empty."
)
HUMAN_BEHAVIOUR_RULE = (
    "Everyone looks like a real person caught mid-moment, not posing: relaxed, "
    "situation-appropriate expressions, no forced smiles or blank stares. Gaze follows the "
    "activity — the person they talk to, the road ahead, the task in hand — never the camera "
    "unless the scene is a portrait or asks for it, and background people never look at it. "
    "Relaxed, believable posture and hands; every background person different and doing something "
    "plausible, no repeated faces or poses."
)
PROPS_RULE = (
    "Only include props, accessories or objects that the scene description explicitly calls "
    "for. Do not add a phone, bag, tablet, or any other item by default — empty hands are "
    "correct whenever the scene does not need an object."
)
# Mirrors generate.html's PHOTO_REALISM_RULE_PEOPLE — pushes away from the
# "AI-generated" look (waxy/plastic skin, perfect symmetry, flat rendered
# bokeh) toward genuine photography, added after real reference photos showed
# the qualities (skin pores, catchlights, natural bokeh) the tool's output was
# missing.
PHOTO_REALISM_RULE = (
    "A genuine unretouched camera photograph, not CGI: natural optical bokeh, faint vignette, "
    "real catchlights in the eyes, visible skin pores, natural asymmetry, real fabric texture and "
    "creases; not airbrushed, waxy or doll-like."
)

# Added after a real generation produced a third leg on a cross-legged seated
# child — overlapping/bent-limb poses (sitting cross-legged, kneeling, one
# knee drawn up) are exactly where models most often add a spare limb.
ANATOMY_RULE = (
    "Correct anatomy for every person: two arms, two legs, five fingers per hand, no extra, "
    "duplicated or fused limbs even in seated, cross-legged, kneeling or overlapping poses; no "
    "distorted faces or melted features."
)

# Mirrors generate.html's PHOTO_REALISM_RULE_OBJECT — same anti-"AI-generated"
# intent as PHOTO_REALISM_RULE above, but without the people-specific language
# (catchlights, skin pores) that doesn't apply to a no_characters still life.
PHOTO_REALISM_RULE_OBJECT = (
    "This must read as a genuine unretouched photograph captured on a real camera, not CGI or "
    "a digital render — natural optical bokeh with soft round highlights, a faint natural "
    "vignette, real material texture, wear and imperfections. Not illustrated, not airbrushed, "
    "not uncannily clean or perfect."
)

# Mirrors generate.html's CAMERA_ANGLES.
CAMERA_ANGLES = {
    "": "eye-level angle",
    "eye-level": "eye-level angle",
    "low-angle": "low-angle shot looking up at the subject",
    "high-angle": "high-angle shot looking down at the subject",
    "birds-eye": "bird's-eye top-down view",
    "worms-eye": "worm's-eye view from ground level looking up",
    "over-shoulder": "over-the-shoulder framing",
    "close-up": "close-up framing",
    "extreme-close-up": "extreme close-up framing",
    "medium-shot": "medium shot framing",
    "wide-shot": "wide establishing shot",
    "dutch-angle": "subtle Dutch tilted angle",
    "pov": "first-person point-of-view framing",
    "three-quarter": "three-quarter view",
    "profile": "profile, side-on view",
    "front-on": "front-on, straight-on framing",
    "aerial-drone": "aerial drone shot from above",
    "macro": "macro close-up shot",
}

NEGATIVE_PROMPT = (
    "posed, stiff, looking at camera, stock photo smile, "
    "plastic skin, airbrushed complexion, heavy makeup, "
    "acne, pimples, blemishes, skin breakouts, spots on face, blotchy skin, "
    "skin discoloration, scars on face, waxy skin, glassy skin, doll-like face, "
    "uncanny valley, video game character, unnatural facial symmetry, "
    "synthetic skin texture, rendered look, flat lighting, no skin pores, overly perfect skin, "
    "melted hands, extra fingers, wrong finger count, distorted face, "
    "extra limbs, extra legs, extra arms, three legs, fused legs, "
    "malformed limbs, wrong number of legs, disconnected limbs, "
    "Western setting, left-hand drive car, foreign architecture, "
    "dark moody tones, hard shadows, neon colours, oversaturated HDR, "
    "mascot, cartoon, 3D render, CGI, illustration, "
    "visible brand logos, competitor names, text overlay on scene, "
    "fear, panic, blood, gore, distress, plain white background, nsfw"
)

MAGNIFIC_SIZES = {
    "16:9": "widescreen_16_9", "4:5": "social_post_4_5", "9:16": "social_story_9_16",
    "1:1": "square_1_1", "4:3": "classic_4_3", "3:4": "traditional_3_4", "3:2": "standard_3_2",
}


def pick_scene(s, scene_text):
    scenes = s["scenes"]
    text = (scene_text or "").lower()
    for entry in scenes:
        if any(k in text for k in entry["match"]):
            return entry["text"]
    # No random backdrop: it used to override the user's own setting (a
    # rainy-road scene landing in a showroom). The scene decides.
    return ""


def build_prompt(scene, moment, product, skin_tone="", region="", age="", life_stage="",
                  camera_angle="", no_characters=False):
    s        = SETTING_MAP.get(product, SETTING_MAP["general"])
    scene_pick = pick_scene(s, scene)
    cam = CAMERA_ANGLES.get(camera_angle, CAMERA_ANGLES[""])

    if no_characters:
        return " ".join(p for p in [
            f"Cinematic photorealistic still-life photograph, 16:9 widescreen, {cam}, "
            "shot on 50mm lens at f/2.8, shallow depth of field.",
            f"The scene, depicted exactly as written: {scene}." if scene else "An object, product or environment relevant to the ACKO brand context.",
            f"Setting: {scene_pick}." if scene_pick else "",
            FIDELITY_RULE,
            BACKGROUND_RULE,
            PROPS_RULE + (f" ({s['props']}.)" if s["props"] else ""),
            f"{s['light']}. Clean neutral whites, natural honest tones — bright modern commercial "
            "photography, never dark, moody or oversaturated.",
            "No characters — no people, no human figures, no hands, no faces anywhere in the "
            "frame. Object, product or environment only, with room to breathe.",
            "Soft diffused natural light, mostly neutral true-to-life color, only a subtle "
            "20-30% touch of warmth — not golden hour, not amber or orange, no heavy color "
            "cast, gentle film grain.",
            PHOTO_REALISM_RULE_OBJECT,
        ] if p)

    mood = MOOD_MAP.get(moment, MOOD_MAP["care"])
    subject = " ".join(filter(None, [
        skin_tone + "," if skin_tone else "",
        region or "Indian",
        "person",
        f", {age}" if age else "",
        f", {life_stage}" if life_stage else "",
    ]))
    return " ".join(p for p in [
        f"Cinematic photorealistic lifestyle photograph, 16:9 widescreen, {cam}, "
        "shot on 50mm prime lens at f/2.8 to f/4, shallow depth of field.",
        (f"The scene, depicted exactly as written: {scene}. People shown are {region or 'Indian'}"
         + (f", {skin_tone}" if skin_tone else "")
         + (f"; the main subject is {', '.join(x for x in [age, life_stage] if x)}" if (age or life_stage) else "")
         + "."
         if scene else f"A {subject} in an authentic, contemporary Indian setting."),
        f"Setting: {scene_pick}." if scene_pick else "",
        FIDELITY_RULE,
        COMPOSITION_RULE,
        HUMAN_BEHAVIOUR_RULE,
        PROPS_RULE + (f" ({s['props']}.)" if s["props"] else ""),
        f"Main subject's mood, where it fits the scene: {mood}.",
        f"{s['light']}. Natural, healthy skin tones, slight warm grade, subtle film grain — "
        "never dark or moody. Middle-class Indian aesthetic, modern and understated, no heavy makeup.",
        PHOTO_REALISM_RULE,
        ANATOMY_RULE,
    ] if p)


# ── HTTP HELPERS ──────────────────────────────────────────────────────────────
def http_post(url, payload, headers):
    data = json.dumps(payload).encode()
    req  = urllib.request.Request(url, data=data, headers=headers, method="POST")
    with urllib.request.urlopen(req, timeout=30) as r:
        return json.loads(r.read())


def http_get(url, headers):
    req = urllib.request.Request(url, headers=headers, method="GET")
    with urllib.request.urlopen(req, timeout=30) as r:
        return json.loads(r.read())


def fetch_image_as_base64(url):
    req = urllib.request.Request(url, method="GET")
    with urllib.request.urlopen(req, timeout=30) as r:
        return base64.b64encode(r.read()).decode()


# ── MAGNIFIC (sync, returns base64) ───────────────────────────────────────────
def generate_magnific(prompt, ratio, guidance=1.2, seed=None, api_key=None):
    body = {
        "prompt":          prompt,
        "negative_prompt": NEGATIVE_PROMPT,
        "guidance_scale":  guidance,
        "num_images":      1,
        "filter_nsfw":     True,
        "image":           {"size": MAGNIFIC_SIZES.get(ratio, "widescreen_16_9")},
    }
    if seed is not None:
        body["seed"] = seed

    headers = {
        "Content-Type":        "application/json",
        "x-magnific-api-key":  api_key or MAGNIFIC_KEY,
    }
    data = http_post(MAGNIFIC_URL, body, headers)
    images = data.get("data") or []
    if not images:
        raise RuntimeError("No image returned from Magnific.")
    return images[0]["base64"], data.get("meta", {})


# ── NANO BANANA 2 via Magnific (async, returns URL) ───────────────────────────
def start_nano_banana(prompt, ratio, resolution="2K", api_key=None):
    """Submits the generation job and returns immediately with a task_id —
    does not wait for completion. Use check_nano_banana(task_id) to poll.
    Split out from the old blocking generate_nano_banana() because a single
    Vercel function invocation can run for at most ~10 seconds (Hobby plan),
    far less than the 30-90s Nano Banana can take — job creation alone is
    fast and fits comfortably within that limit."""
    headers = {
        "Content-Type":       "application/json",
        "x-magnific-api-key": api_key or MAGNIFIC_KEY,
    }
    body = {
        "prompt":                 prompt,
        "aspect_ratio":           ratio,
        "resolution":             resolution,
        "use_google_search_tool": False,
    }
    created = http_post(NANO_BANANA_URL, body, headers)
    task_id = (created.get("data") or {}).get("task_id")
    if not task_id:
        raise RuntimeError("No task_id returned from Nano Banana.")
    return task_id


def check_nano_banana(task_id, api_key=None):
    """One fast status check (not a blocking loop) — returns ("pending", None)
    while still running, ("completed", base64_png) once done, or raises on
    failure. Callers (the /mcp check tool, or generate_nano_banana below) are
    responsible for calling this repeatedly, spaced out over time."""
    headers = {
        "Content-Type":       "application/json",
        "x-magnific-api-key": api_key or MAGNIFIC_KEY,
    }
    poll_url = f"{NANO_BANANA_URL}/{task_id}"
    result = http_get(poll_url, headers)
    status = (result.get("data") or {}).get("status")
    if status == "COMPLETED":
        urls = (result.get("data") or {}).get("generated") or []
        if not urls:
            raise RuntimeError("Completed but no image URLs returned.")
        b64 = fetch_image_as_base64(urls[0])
        return "completed", b64
    if status == "FAILED":
        raise RuntimeError("Nano Banana generation failed.")
    return "pending", None


def generate_nano_banana(prompt, ratio, resolution="2K", api_key=None):
    """Blocking convenience wrapper (job creation + in-process polling loop)
    kept for the synchronous generate_acko_image tool and any MCP client
    without its own polling loop (e.g. Claude Desktop/Cursor calling this
    file locally, not through Vercel's 10s-capped function). Blocks inline
    for up to ~2 minutes — fine for a long-lived process, NOT safe to call
    from a single Vercel request, which is why the Figma plugin uses
    start_nano_banana()/check_nano_banana() instead (see main.py's
    start_acko_nano_banana_generation / check_acko_nano_banana_generation
    tools)."""
    task_id = start_nano_banana(prompt, ratio, resolution, api_key=api_key)
    for _ in range(POLL_MAX):
        time.sleep(POLL_INTERVAL)
        status, b64 = check_nano_banana(task_id, api_key=api_key)
        if status == "completed":
            return b64, {}
    raise RuntimeError("Timed out waiting for Nano Banana 2.")


# ── TOOL DEFINITION ───────────────────────────────────────────────────────────
TOOL = {
    "name":        "generate_acko_image",
    "description": (
        "Generate an ACKO brand-compliant image via Magnific. "
        "Automatically builds the correct ACKO prompt style (Indian commercial photography, "
        "warm light, candid, real settings) from a plain-language scene description. "
        "Use this whenever a user asks to generate, create, or produce an image for ACKO. "
        "nano_banana_2 takes roughly 30-90 seconds — say so before calling it."
    ),
    "inputSchema": {
        "type":     "object",
        "required": ["scene"],
        "properties": {
            "scene": {
                "type":        "string",
                "description": "Plain-language description of the scene to generate. "
                               "E.g. 'A woman photographing the dent on her car on a residential street'",
            },
            "model": {
                "type":        "string",
                "enum":        ["magnific", "nano_banana_2"],
                "default":     "magnific",
                "description": "magnific = fast (few seconds), high-fidelity. "
                               "nano_banana_2 = Google Gemini Flash, slower (~30-90s), call it knowing it will block for a while.",
            },
            "resolution": {
                "type":        "string",
                "enum":        ["1K", "2K", "4K"],
                "default":     "2K",
                "description": "nano_banana_2 only — output resolution.",
            },
            "moment": {
                "type":        "string",
                "enum":        ["pre-purchase", "active-life", "care", "reassurance", "internal-brand"],
                "default":     "care",
                "description": "Insurance moment — sets mood and expression",
            },
            "product": {
                "type":        "string",
                "enum":        ["motor", "health", "travel", "home", "general"],
                "default":     "general",
                "description": (
                    "Which ACKO insurance vertical's standard backdrop to use. "
                    "IMPORTANT: this REPLACES the location/setting with that vertical's fixed "
                    "backdrop (e.g. 'health' sets the scene in a clinic, 'motor' a car service "
                    "area, 'travel' an airport, 'home' a family dining table) — even though "
                    "matching props (a doctor's coat, a mechanic's uniform, a suitcase) are only "
                    "added when the scene text itself calls for them, the location itself still "
                    "changes. Only choose a specific vertical when the scene is actually set "
                    "there (e.g. a hospital visit, a car service). Do NOT choose 'health' just "
                    "because the scene mentions an injury/wound/illness — a kid checking a "
                    "scraped knee on a football turf is NOT a hospital scene. If the scene "
                    "already fully describes its own setting (a turf, a street, an office, "
                    "anywhere not matching one of these four verticals), use 'general' so that "
                    "setting is respected instead of overridden."
                ),
            },
            "ratio": {
                "type":        "string",
                "enum":        ["16:9", "4:5", "9:16", "1:1", "4:3", "3:4", "3:2"],
                "default":     "16:9",
                "description": "Output aspect ratio",
            },
            "skin_tone": {
                "type":        "string",
                "enum":        ["", "fair-skinned", "wheatish-skinned", "medium brown-skinned", "dark brown-skinned"],
                "default":     "",
                "description": "Skin tone specification for diversity",
            },
            "region": {
                "type":        "string",
                "enum":        ["", "North Indian", "South Indian", "East Indian", "West Indian", "Northeast Indian"],
                "default":     "",
                "description": "Regional background for diversity",
            },
            "age": {
                "type":        "string",
                "enum":        ["", "mid-twenties", "early thirties", "mid-forties", "late fifties", "elderly, sixties+"],
                "default":     "",
                "description": "Age range",
            },
            "guidance": {
                "type":        "number",
                "default":     1.2,
                "description": "Guidance scale 0.8–1.5",
            },
            "life_stage": {
                "type": "string",
                "enum": ["", "young professional", "newly married couple", "parent with young child",
                         "middle-aged homeowner", "senior citizen"],
                "default": "",
                "description": "Life stage for diversity",
            },
            "camera_angle": {
                "type": "string",
                "enum": list(CAMERA_ANGLES.keys()),
                "default": "",
                "description": "Camera framing/angle. Empty or 'eye-level' is the default.",
            },
            "no_characters": {
                "type": "boolean",
                "default": False,
                "description": "Exclude all people — generate an object, product or "
                               "environment-only still life instead of a lifestyle photo "
                               "with a person. When true, skin_tone/region/age/life_stage/"
                               "moment are ignored.",
            },
            "prompt_override": {
                "type": "string",
                "description": "If provided, used verbatim as the final prompt instead of building "
                               "one from scene/moment/product/etc — e.g. a user-edited prompt from "
                               "build_acko_prompt.",
            },
        },
    },
}


TOOL_BUILD_PROMPT = {
    "name":        "build_acko_prompt",
    "description": (
        "Build (but do not generate) the full ACKO brand-compliant prompt for a scene — "
        "the same prompt generate_acko_image / start_acko_nano_banana_generation would use. "
        "Free, instant, no image is generated. Useful to preview or let a user edit the exact "
        "prompt before generating — pass the (possibly edited) result back as 'prompt_override'."
    ),
    "inputSchema": {
        "type":       "object",
        "required":   ["scene"],
        "properties": {
            "scene":      {"type": "string", "description": "Plain-language scene description."},
            "moment":     TOOL["inputSchema"]["properties"]["moment"],
            "product":    TOOL["inputSchema"]["properties"]["product"],
            "skin_tone":  TOOL["inputSchema"]["properties"]["skin_tone"],
            "region":     TOOL["inputSchema"]["properties"]["region"],
            "age":        TOOL["inputSchema"]["properties"]["age"],
            "life_stage": TOOL["inputSchema"]["properties"]["life_stage"],
            "camera_angle":  TOOL["inputSchema"]["properties"]["camera_angle"],
            "no_characters": TOOL["inputSchema"]["properties"]["no_characters"],
        },
    },
}


# ── Async Nano Banana 2 tool pair ──────────────────────────────────────────
# A single Vercel function invocation is capped at ~10 seconds (Hobby plan),
# but Nano Banana 2 itself can take 30-90s. generate_acko_image's
# model="nano_banana_2" path still blocks inline for any client willing to
# hold the connection open that long (e.g. Claude Desktop), but a browser-side
# caller like the Figma plugin needs to poll instead — these two tools expose
# that as start-then-check so no single request ever runs longer than a job
# submission or one status check.
_NANO_BANANA_SHARED_PROPERTIES = {
    "ratio": {
        "type":        "string",
        "enum":        ["16:9", "4:5", "9:16", "1:1", "4:3", "3:4", "3:2"],
        "default":     "16:9",
        "description": "Output aspect ratio",
    },
    "resolution": {
        "type":        "string",
        "enum":        ["1K", "2K", "4K"],
        "default":     "2K",
        "description": "Output resolution.",
    },
    "moment": {
        "type":        "string",
        "enum":        ["pre-purchase", "active-life", "care", "reassurance", "internal-brand"],
        "default":     "care",
        "description": "Insurance moment — sets mood and expression",
    },
    "product": {
        "type":        "string",
        "enum":        ["motor", "health", "travel", "home", "general"],
        "default":     "general",
        "description": "Which ACKO insurance vertical's standard backdrop to use.",
    },
}

TOOL_START_NANO_BANANA = {
    "name":        "start_acko_nano_banana_generation",
    "description": (
        "Start an ACKO brand-compliant image generation using Nano Banana 2. "
        "Returns a task_id immediately WITHOUT waiting for the image — call "
        "check_acko_nano_banana_generation with that task_id (and the same "
        "scene/ratio/moment/product you passed here) every few seconds until "
        "it reports status 'completed' or 'failed'. Generation typically "
        "takes 30-90 seconds. Use this instead of generate_acko_image's "
        "nano_banana_2 option when the caller can't hold a single request "
        "open that long (e.g. a browser)."
    ),
    "inputSchema": {
        "type":       "object",
        "required":   ["scene"],
        "properties": {
            "scene": {
                "type":        "string",
                "description": "Plain-language description of the scene to generate.",
            },
            **_NANO_BANANA_SHARED_PROPERTIES,
            "skin_tone":  TOOL["inputSchema"]["properties"]["skin_tone"],
            "region":     TOOL["inputSchema"]["properties"]["region"],
            "age":        TOOL["inputSchema"]["properties"]["age"],
            "life_stage": TOOL["inputSchema"]["properties"]["life_stage"],
            "camera_angle":    TOOL["inputSchema"]["properties"]["camera_angle"],
            "no_characters":   TOOL["inputSchema"]["properties"]["no_characters"],
            "prompt_override": TOOL["inputSchema"]["properties"]["prompt_override"],
        },
    },
}

TOOL_CHECK_NANO_BANANA = {
    "name":        "check_acko_nano_banana_generation",
    "description": (
        "Check the status of a Nano Banana 2 generation started with "
        "start_acko_nano_banana_generation. Pass back the same scene/ratio/"
        "moment/product AND the exact 'prompt' value returned by that start "
        "call (not rebuilt — the backdrop can be picked randomly, so "
        "rebuilding it here could record a different prompt than what was "
        "actually generated) — needed to save the finished image to the "
        "gallery once it's done. Keep calling this every few seconds while "
        "status is 'pending'."
    ),
    "inputSchema": {
        "type":       "object",
        "required":   ["task_id", "scene"],
        "properties": {
            "task_id": {
                "type":        "string",
                "description": "The task_id returned by start_acko_nano_banana_generation.",
            },
            "scene": {
                "type":        "string",
                "description": "The same scene text passed to start_acko_nano_banana_generation.",
            },
            "prompt": {
                "type":        "string",
                "description": "The exact 'prompt' value returned by start_acko_nano_banana_generation.",
            },
            **_NANO_BANANA_SHARED_PROPERTIES,
        },
    },
}


# ── LOCAL RELAY MODE ──────────────────────────────────────────────────────────
# Running this file directly no longer talks to Magnific in-process and holds no
# API key. It forwards every JSON-RPC request byte-for-byte to the real, deployed
# /mcp endpoint, authenticated with your own personal access token (generate one
# from the ACKO Image Generator web app's "API Tokens" panel). This exists purely
# as a fallback for Claude clients that can't register a remote HTTP MCP server
# with a custom bearer header — it cannot bypass permissions or the rate limit,
# unlike the old (pre-fix) version of this file.
ACKO_MCP_URL   = os.environ.get("ACKO_MCP_URL", "https://web-production-af07c.up.railway.app/mcp")
ACKO_MCP_TOKEN = os.environ.get("ACKO_MCP_TOKEN", "")


def respond(id_, result):
    msg = json.dumps({"jsonrpc": "2.0", "id": id_, "result": result})
    sys.stdout.write(msg + "\n")
    sys.stdout.flush()


def error(id_, code, message):
    msg = json.dumps({"jsonrpc": "2.0", "id": id_, "error": {"code": code, "message": message}})
    sys.stdout.write(msg + "\n")
    sys.stdout.flush()


def relay_to_remote(raw_line):
    req = urllib.request.Request(
        ACKO_MCP_URL,
        data=raw_line.encode(),
        method="POST",
        headers={
            "Content-Type":  "application/json",
            "Authorization": f"Bearer {ACKO_MCP_TOKEN}",
        },
    )
    with urllib.request.urlopen(req, timeout=60) as r:
        return r.read()


def main():
    if not ACKO_MCP_TOKEN:
        sys.stderr.write(
            "ACKO_MCP_TOKEN is not set. Generate a personal access token from the "
            "ACKO Image Generator web app's API Tokens panel and set it as an env "
            "var before running this relay — every request will otherwise be "
            "rejected by the remote server as unauthenticated.\n"
        )
        sys.stderr.flush()

    for raw in sys.stdin:
        raw = raw.strip()
        if not raw:
            continue
        try:
            req = json.loads(raw)
        except json.JSONDecodeError:
            continue

        id_ = req.get("id")

        # Notifications have no id and need no response — still forward them
        # (fire-and-forget) so the remote server's own state stays in sync.
        if id_ is None:
            try:
                relay_to_remote(raw)
            except Exception:
                pass
            continue

        try:
            body = relay_to_remote(raw)
            sys.stdout.write(body.decode() + "\n")
            sys.stdout.flush()
        except urllib.error.HTTPError as e:
            detail = e.read().decode(errors="replace")[:200]
            error(id_, -32000, f"Remote /mcp request failed: HTTP {e.code} {detail}")
        except Exception as e:
            error(id_, -32000, f"Could not reach remote /mcp endpoint at {ACKO_MCP_URL}: {e}")


if __name__ == "__main__":
    main()
