"""
One-time starter access list.

On the first start against a database, anyone listed here who is NOT already a
user gets "Imagen access" (they can use the image generator). People who are
already in the tool are left exactly as they are, and once this has run, an
Admin's later changes (including removing someone) are never undone by it.

To add another batch in future: add a new batch name + list below. A batch only
ever runs once per database.
"""
import user_store

BATCHES = [
    {
        "name": "image-access-2026-12",
        "permission": "Imagen access",
        "emails": [
            "adithya.meroju@acko.tech",
            "akshati.chauhan@acko.tech",
            "appu.ajith@acko.tech",
            "archana.kumari@acko.tech",
            "atul.ramdhyani@acko.tech",
            "bharath.kumar@acko.tech",
            "bhavya.sinha@acko.tech",
            "chirag.badhal@acko.tech",
            "hyden.lopez@acko.tech",
            "kanika.oberoi@acko.tech",
            "mohammed.fahiz@acko.tech",
            "mona.das@acko.tech",
            "mudit.sharma@acko.tech",
            "nikhil.thakkar@acko.tech",
            "rahul.pramod@acko.tech",
            "rahul.suresh@acko.tech",
            "rakesh@acko.tech",
            "ramnan.arumugam@acko.tech",
            "santam.joardar@acko.tech",
            "sharath.hv@acko.tech",
            "simarpreet.kaur@acko.tech",
            "sk.ali@acko.tech",
            "sreekanth.karthikeyan@acko.tech",
            "tanmay.vatsa@acko.tech",
        ],
    },
]


def apply():
    """Runs every batch that hasn't run on this database yet. Safe to call on every start."""
    for batch in BATCHES:
        added, skipped = user_store.seed_users(batch["emails"], batch["permission"], batch["name"])
        if added or skipped:
            print(f"  [seed_users] {batch['name']}: {added} added, {skipped} already in the tool (left as they are)")
